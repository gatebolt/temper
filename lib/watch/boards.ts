import { createBoard, listSeen } from '../board.ts';
import type { Card, LinkedBoard } from '../board.ts';
import { redact } from '../events.ts';
import { withoutKnownType } from '../team/core/decisions/stops.ts';
import { letGoOfUnwatchedCards } from '../team/stopped-cards.ts';
import { resolveWatchList } from '../watch-list.ts';
import { COLUMN } from '../workflow.ts';
import { block } from './block.ts';
import { WatchRefused } from './refusals.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';
import { rightsProblem } from './bot-rights.ts';
import { forbidden, isForbidden, onCard, skip } from './forbidden.ts';
import { openClone } from './clone.ts';
import type { Cloned } from './clone.ts';

export async function blockUntyped(o: CycleOptions, ctx: Ctx): Promise<void> {
  for (const card of ctx.cards.filter(({ type, column }) => type === null && column === COLUMN.ready)) {
    const isBlocked = await onCard(o, card.ticket, () => block(o, ctx, card, withoutKnownType(null)));
    if (isBlocked) card.column = COLUMN.blocked;
  }
}

// A board skipped for the bot's rights, or whose clone isn't ready, is said once and left out of this cycle.
export async function openBoards(o: CycleOptions, m: Memo) {
  const boards = await listedBoards(o, m);
  const ctxs: Ctx[] = [];
  for (const project of boards) {
    const ctx = await openBoard(o, m, project);
    if (ctx) ctxs.push(ctx);
  }
  forgetUnlisted(m, new Set(boards.map((project) => project.id)));
  return ctxs;
}

async function listedBoards(o: CycleOptions, m: Memo) {
  const { boards, problems } = resolveWatchList(o.watch, await listSeen(o.client));
  // A card being built is finished first.
  if (m.build !== null) return boards;
  for (const problem of problems) o.post(`watch: bad entry — ${problem}`);
  if (problems.length) {
    const n = problems.length;
    throw new WatchRefused(
      `the watch list in ~/.config/temper/watch.json has ${n} bad ${n === 1 ? 'entry' : 'entries'}; ` +
        'fix it with temper boards',
    );
  }
  // Not before the list is known to be right: a bad entry leaves its board out.
  letGoOfUnwatchedCards(m, boards);
  if (!boards.some(({ id }) => id === m.claudeHold?.projectId)) m.claudeHold = null;
  return boards;
}

// The board with its clone and cards, or null when it sits this cycle out.
async function openBoard(o: CycleOptions, m: Memo, project: LinkedBoard): Promise<Ctx | null> {
  const name = `${project.name} (${project.github})`;
  const why = await rightsProblem(o, m, project.workspaceId);
  if (why) {
    skip(o, m, project.id, name, why);
    return null;
  }
  const cloned = cloneOrWait(o, m, project, name);
  if (!cloned) return null;
  const board = createBoard({
    client: o.client,
    projectId: project.id,
    workspaceId: project.workspaceId,
    events: o.post,
    fetch: o.fetch,
  });
  let cards: Card[];
  try {
    cards = await board.listCards();
  } catch (err) {
    if (!isForbidden(err)) throw err;
    forbidden(o, m, { projectId: project.id, workspaceId: project.workspaceId, name });
    return null;
  }
  m.skipped.delete(project.id);
  return { projectId: project.id, workspaceId: project.workspaceId, name, board, ...cloned, cards };
}

function cloneOrWait(o: CycleOptions, m: Memo, project: LinkedBoard, name: string): Cloned | null {
  const opened = openClone(o, project);
  if (opened.problem) {
    if (m.waiting.get(project.id) !== opened.problem) o.post(`watch: waiting — ${name}: ${opened.problem}`);
    m.waiting.set(project.id, opened.problem);
    m.skipped.set(project.id, {
      name,
      reason: redact(opened.problem, o.secrets()),
      passes: opened.passes ?? false,
      fix: opened.fix ?? null,
    });
    return null;
  }
  m.waiting.delete(project.id);
  return opened as Cloned;
}

function forgetUnlisted(m: Memo, listed: Set<string>) {
  for (const id of m.waiting.keys()) if (!listed.has(id)) m.waiting.delete(id);
  for (const id of m.skipped.keys()) if (!listed.has(id)) m.skipped.delete(id);
}

export async function refresh(ctx: Ctx) {
  ctx.cards = await ctx.board.listCards();
}
