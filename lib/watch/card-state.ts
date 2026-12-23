import { existsSync } from 'node:fs';
import path from 'node:path';
import type { Card } from '../board.ts';
import { prStore } from '../prs.ts';
import { COLUMN } from '../workflow.ts';
import type { BoardState, CardState, Ctx, Options } from './types.ts';
import { readJson, writeJson } from './json-file.ts';

export const cardFile = (o: Options, ticket: string) => path.join(o.paths.cards, `${ticket}.json`);
const boardFile = (o: Options, ctx: Ctx) => path.join(o.paths.state, 'boards', `${ctx.projectId}.json`);
export const loadBoardState = (o: Options, ctx: Ctx) => readJson<BoardState>(o, boardFile(o, ctx), {});
export const saveBoardState = (o: Options, ctx: Ctx, state: BoardState) => writeJson(boardFile(o, ctx), state);

function ordinal(n: number) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th')}`;
}

const dollars = (n: number) => `$${n.toFixed(2)}`;

export const costOver = (o: Options, state: CardState) =>
  o.limits.cardCostLimitUsd !== null && (state.costUsd ?? 0) >= o.limits.cardCostLimitUsd
    ? `cost ${dollars(state.costUsd ?? 0)} of ${dollars(o.limits.cardCostLimitUsd)}`
    : null;

// A card back in Ready starts its budget afresh, but keeps the list of every session it has had.
export function loadCardState(o: Options, card: Card): CardState {
  const fresh: CardState = {
    fixRounds: 0,
    startedAt: new Date(o.now()).toISOString(),
    elapsedMs: 0,
    tokens: { input: 0, output: 0 },
    costUsd: 0,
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
      // Its PR, if it has one, is being worked on again; the next land puts it back on CI. A draft stays as it is.
      const pr = prs.get(card.id);
      if (pr && pr.phase !== 'building') prs.update(card.id, { phase: 'fixing', noneSeen: 0 });
      o.post(`${card.ticket} watch: budget reset — moved out of Blocked to ${card.column}`);
    }
  }
}

export function addFixRound(o: Options, card: Card, state: CardState) {
  state.fixRounds += 1;
  writeJson(cardFile(o, card.ticket), state);
  return state.fixRounds > o.limits.fixRounds ? `${ordinal(state.fixRounds)} fix round` : null;
}
