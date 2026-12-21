import { existsSync } from 'node:fs';
import path from 'node:path';
import { sameColumn, whoSaidGo, workspaceOwner } from '../board.ts';
import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import { KaneoError } from '../kaneo.ts';
import type { Client } from '../kaneo.ts';
import { prStore } from '../prs.ts';
import { timeAndCostTable, withTimeAndCost } from '../time-cost.ts';
import { COLUMN, topOf, treeOf } from '../workflow.ts';
import { type Options, type Ctx, type Memo, firstLine, readJson, writeJson } from './options.ts';

export type CardState = {
  fixRounds: number; startedAt: string; elapsedMs: number; tokens: { input: number; output: number };
  costUsd?: number; blocked?: boolean; sessions: string[];
};
// counters: the Flow lead's counters per ticket, unchecked until lib/team/counters-store.ts reads them.
type BoardState = {
  blockedByRule?: string[]; handledComments?: string[]; doneCards?: string[]; scanCursor?: number;
  counters?: Record<string, unknown>;
  // started: per ticket, the role sessions the Flow lead started, unchecked until counters-store.ts reads them.
  started?: Record<string, unknown>;
};

export const cardFile = (o: Options, ticket: string) => path.join(o.paths.cards, `${ticket}.json`);
const boardFile = (o: Options, ctx: Ctx) => path.join(o.paths.state, 'boards', `${ctx.projectId}.json`);
export const loadBoardState = (o: Options, ctx: Ctx) => readJson<BoardState>(o, boardFile(o, ctx), {});
export const saveBoardState = (o: Options, ctx: Ctx, state: BoardState) => writeJson(boardFile(o, ctx), state);

function ordinal(n: number) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th')}`;
}

// A time entry is a courtesy to the board: a refusal is a note, never a block, and is not retried.
export async function logTime(o: Options, m: Memo, ctx: Ctx, card: Card, start: number, end: number, description: string) {
  m.timeEntries.delete(card.id);
  try {
    await ctx.board.timeEntry(card.id, { start, end, description: redact(description, o.secrets(), '[redacted]') });
  } catch (err) {
    o.post(`watch: note — time entry for ${card.ticket} failed: ${firstLine(err)}`);
  }
}

// Keeps the `## Time and cost` section of the Initiative over `card`, if it has one. A courtesy too: a failure is a
// note. Entries already read are kept in memory, as every read counts towards Kaneo's rate limit.
export async function refreshTimeAndCost(o: Options, m: Memo, ctx: Ctx, card: { id: string }) {
  const known = ctx.cards.find((c) => c.id === card.id);
  const top = known && topOf(known, ctx.cards);
  if (top?.type !== 'initiative') return;
  try {
    const cards = await ctx.board.listCards();
    const initiative = cards.find((c) => c.id === top.id);
    if (!initiative) return;
    for (const { id } of treeOf(initiative, cards)) {
      if (!m.timeEntries.has(id)) m.timeEntries.set(id, await ctx.board.timeEntries(id));
    }
    const table = timeAndCostTable(initiative, cards, m.timeEntries);
    await ctx.board.rewriteDescription(initiative, (text) => withTimeAndCost(text, table));
  } catch (err) {
    o.post(`watch: note — time and cost of ${top.ticket} failed: ${firstLine(err)}`);
  }
}

// A card back in Ready starts its budget afresh, but keeps the list of every session it has had.
export function loadCardState(o: Options, card: Card): CardState {
  const fresh: CardState = {
    fixRounds: 0, startedAt: new Date(o.now()).toISOString(), elapsedMs: 0, tokens: { input: 0, output: 0 }, costUsd: 0,
    sessions: [],
  };
  const saved = readJson(o, cardFile(o, card.ticket), fresh);
  if (card.column === COLUMN.ready) return { ...fresh, sessions: saved.sessions ?? [] };
  return { ...fresh, ...saved };
}

export const sessionsOf = (o: Options, ctx: Ctx, cardId: string) => {
  const card = ctx.cards.find((c) => c.id === cardId);
  return card ? loadCardState(o, card).sessions : [];
};

export async function block(o: Options, ctx: Ctx, card: Card, reason: string, gotTo: string | false | null,
  warning: string | null = null) {
  const note = gotTo === false
    ? `Needs you: ${reason}`
    : `Needs you: ${reason}. Got to: ${gotTo ?? 'no progress line yet'}`;
  await ctx.board.moveCard(card.id, COLUMN.blocked, redact(warning ? `${note}\n${warning}` : note, o.secrets()));
  markBlocked(o, card);
  await handBack(o, ctx, card);
  o.post(`${card.ticket} watch: blocked — ${reason}`);
}

// The person a card waits on: whoever said go on it, else on its Initiative, else its creator, else the workspace's
// owner. A project's cards all go back to whoever said go on the project, whoever made them.
async function personFor(o: Options, ctx: Ctx, card: Card) {
  const readySlug = (await ctx.board.columns()).find((c) => sameColumn(c.name, COLUMN.ready))?.slug;
  const said = { readySlug, botId: o.keys?.botUser()?.id };
  const own = await ctx.board.history(card.id);
  const moved = whoSaidGo(own.filter((e) => e.type === 'status_changed'), said);
  if (moved) return moved;
  const top = topOf(card, ctx.cards);
  if (top.id !== card.id && top.type === 'initiative') {
    const onProject = whoSaidGo(await ctx.board.history(top.id), said);
    if (onProject) return onProject;
  }
  return whoSaidGo(own, said) ?? workspaceOwner(o.client as Client, ctx.workspaceId);
}

// Who a card is assigned to only shows who it waits on: a failure is noted and the work goes on. A 403 still skips
// the board.
async function assignTo(o: Options, ctx: Ctx, card: Card, who: () => Promise<string | null | undefined>) {
  try {
    const userId = await who();
    if (userId) await ctx.board.assign(card.id, userId);
  } catch (err) {
    if (isForbidden(err)) throw err;
    o.post(`${card.ticket} watch: note — could not assign the card: ${firstLine(err)}`);
  }
}

export const handBack = (o: Options, ctx: Ctx, card: Card) => assignTo(o, ctx, card, () => personFor(o, ctx, card));

// Whatever moved it (a land, a session, a roll-up, a merged PR), a card that waits on a person or is Done is never
// left with the bot. One already handed back is left alone.
const WITH_A_PERSON = new Set<string>([COLUMN.done, COLUMN.inReview, COLUMN.blocked]);
export async function handBackLeftovers(o: Options, ctx: Ctx) {
  const botId = o.keys?.botUser()?.id;
  if (!botId) return;
  for (const card of ctx.cards.filter((c) => c.assigneeId === botId && WITH_A_PERSON.has(c.column))) {
    await handBack(o, ctx, card);
  }
}
export const assignBot = (o: Options, ctx: Ctx, card: Card) => assignTo(o, ctx, card, async () => o.keys?.botUser()?.id);

// Moving a card out of Blocked answers it, so its budgets start again; state records that it was Blocked.
export function markBlocked(o: Options, card: Card) {
  const file = cardFile(o, card.ticket);
  if (!existsSync(file)) return;
  const state = readJson<CardState | null>(o, file, null);
  if (state && !state.blocked) writeJson(file, { ...state, blocked: true });
}

export function resetAnswered(o: Options, cards: Card[]) {
  const prs = prStore(o.paths.prs);
  for (const card of cards) {
    if (!card.ticket) continue;
    const file = cardFile(o, card.ticket);
    if (!existsSync(file)) continue;
    const state = readJson<CardState | null>(o, file, null);
    if (!state) continue;
    if (card.column === COLUMN.blocked) {
      if (!state.blocked) writeJson(file, { ...state, blocked: true });
    } else if (state.blocked) {
      writeJson(file, loadCardState(o, { ...card, column: COLUMN.ready }));
      // Its PR, if it has one, is being worked on again; the next land puts it back on CI.
      if (prs.get(card.id)) prs.update(card.id, { phase: 'fixing', noneSeen: 0 });
      o.post(`${card.ticket} watch: budget reset — moved out of Blocked to ${card.column}`);
    }
  }
}

export function addFixRound(o: Options, card: Card, state: CardState) {
  state.fixRounds += 1;
  writeJson(cardFile(o, card.ticket), state);
  return state.fixRounds > o.limits.fixRounds ? `${ordinal(state.fixRounds)} fix round` : null;
}

// A move back to In Progress the watcher made (a failed land, red CI, a conflict with main) is a fix round. Returns
// whether the budget Blocked the card instead.
export async function watcherFixRound(o: Options, ctx: Ctx, card: Card, gotTo: string) {
  const state = loadCardState(o, { ...card, column: COLUMN.inProgress });
  const over = addFixRound(o, card, state);
  if (over) await block(o, ctx, card, `budget exceeded — ${over}`, gotTo);
  return over !== null;
}

export const isForbidden = (err: unknown) => err instanceof KaneoError && err.status === 403;
