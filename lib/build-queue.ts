// Which cards may be built, and in what order.
import type { Card } from './board.ts';
import { COLUMN, COLUMNS, LABEL, doneIds, topOf, treeOf } from './workflow.ts';

// Tops whose tree holds a Blocked card, or that carry Paused: nothing under them is picked.
function stalledTops(cards: Card[]) {
  const stalled = new Set();
  for (const top of cards.filter((c) => !c.parentId)) {
    const tree = treeOf(top, cards);
    if (top.labels.includes(LABEL.paused) || tree.some((c) => c.column === COLUMN.blocked)) stalled.add(top.id);
  }
  return stalled;
}

// The cards that may be built, per tier, each in column order: lowest position (the top of the column), then number.
// Tiers: In Progress (resume), Ready, then an epic in Testing.
function tiersOf(cards: Card[]) {
  const done = doneIds(cards);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const stalled = stalledTops(cards);
  // An epic is built only after its stories roll it up to Testing; one In Progress with unfinished children
  // is only rolled up.
  const childrenDone = (c: Card) => cards.filter((x) => x.parentId === c.id).every((x) => x.column === COLUMN.done);
  const buildable = (c: Card) => c.type !== 'initiative'
    && !(c.type === 'epic' && (c.column === COLUMN.ready || (c.column === COLUMN.inProgress && !childrenDone(c))));
  const unblocked = (c: Card) => c.blockedBy.every((id) => done.has(id));
  // Epic blockers are inherited by children.
  const epicFree = (c: Card) => { const parent = byId.get(c.parentId as string); return parent?.type !== 'epic' || unblocked(parent); };
  // A card with no type label is never built, as a linked project may have cards of its own. A card in a column
  // temper doesn't know (QA, say) matches no tier below.
  const ours = (c: Card) => c.type !== null && (COLUMNS as string[]).includes(c.column);
  const order = (a: Card, b: Card) => (a.position ?? Infinity) - (b.position ?? Infinity) || a.number - b.number;
  const eligible = cards.filter((c) => ours(c) && buildable(c) && !c.labels.includes(LABEL.readyToLand)
    && unblocked(c) && epicFree(c) && !stalled.has(topOf(c, cards).id)).sort(order);
  return [
    eligible.filter((c) => c.column === COLUMN.inProgress),
    eligible.filter((c) => c.column === COLUMN.ready),
    eligible.filter((c) => c.column === COLUMN.testing && c.type === 'epic'),
  ];
}

// Every card that may be built, in the order one board would build them.
export const buildQueue = (cards: Card[]) => tiersOf(cards).flat();
export const nextCard = (cards: Card[]) => buildQueue(cards)[0] ?? null;

// The next card across several boards: In Progress anywhere first, then Ready and epics in Testing round-robin,
// starting with the board after the last pick (`after`, a projectId) and wrapping.
export function pickAcross(boards: { projectId: string; cards: Card[] }[], after?: string) {
  const tiers = boards.map((b) => tiersOf(b.cards));
  const at = boards.findIndex((b) => b.projectId === after);
  const start = at < 0 ? 0 : (at + 1) % boards.length;
  for (const [tier, roundRobin] of [[0, false], [1, true], [2, true]] as [number, boolean][]) {
    for (let i = 0; i < boards.length; i++) {
      const board = (roundRobin ? start + i : i) % boards.length;
      const card = tiers[board][tier][0];
      if (card) return { projectId: boards[board].projectId, card };
    }
  }
  return null;
}
