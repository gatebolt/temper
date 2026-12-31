import type { Card } from './board.ts';
import { ticketsBelow, treeProblems } from './team/core/project/tree.ts';
import { cardsAbove, COLUMN, COLUMNS, doneIds, holdsCards, isPaused, LABEL, ON_HOLD, TO_BE_BUILT, treeOf } from './workflow.ts';

// Its own run designs the project, before the first ticket below it.
export function awaitsDesign(initiative: Card, cards: Card[]): boolean {
  const { type, column, labels } = initiative;
  if (type !== 'initiative' || !TO_BE_BUILT.has(column) || labels.includes(LABEL.designed)) return false;
  return cardsAbove(initiative, cards).length === 0
    && ticketsBelow(initiative, cards).some((ticket) => ticket.column === COLUMN.ready);
}

// Whether anything but its blockers holds a card up.
function holdsUp(cards: Card[], awaiting: ReadonlySet<string>): (card: Card) => boolean {
  const heldByMistake = new Set(treeProblems(cards).map(({ holdsId }) => holdsId));
  return (card) => {
    const above = cardsAbove(card, cards);
    const withAbove = [card, ...above];
    if (withAbove.some(isPaused) || above.some(stopsAllBelow)) return true;
    if (card.type === 'qa' && unfinishedBeside(card, cards).length > 0) return true;
    if (card.column !== COLUMN.ready) return false;
    return withAbove.some(({ id }) => heldByMistake.has(id)) || above.some(({ id }) => awaiting.has(id));
  };
}

const stopsAllBelow = ({ type, column }: Card): boolean =>
  column === COLUMN.blocked || (type === 'initiative' && ON_HOLD.has(column));

// What a QA card waits for. Linked or not, as a ticket can be added after the QA card, also to an Epic that is Done.
export function unfinishedBeside({ parentId }: Card, cards: Card[]): Card[] {
  const parent = cards.find(({ id }) => id === parentId);
  if (parent === undefined) return [];
  const [, ...below] = treeOf(parent, cards);
  return below.filter(({ type, column }) => type !== 'qa' && column !== COLUMN.done);
}

// The cards that may be built, per tier, each in column order: lowest position (the top of the column), then number.
// Tiers: In Progress (resume), then Ready.
function tiersOf(cards: Card[]) {
  const done = doneIds(cards);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const awaiting = new Set(cards.filter((c) => awaitsDesign(c, cards)).map(({ id }) => id));
  const isHeld = holdsUp(cards, awaiting);
  const isBuilt = (c: Card) => !holdsCards(c) || awaiting.has(c.id);
  const unblocked = (c: Card) => c.blockedBy.every((id) => done.has(id));
  // Epic blockers are inherited by children.
  const epicFree = (c: Card) => { const parent = byId.get(c.parentId as string); return parent?.type !== 'epic' || unblocked(parent); };
  // A card with no type label is never built, as a linked project may have cards of its own. A card in a column
  // temper doesn't know (QA, say) matches no tier below.
  const ours = (c: Card) => c.type !== null && (COLUMNS as string[]).includes(c.column);
  const order = (a: Card, b: Card) => (a.position ?? Infinity) - (b.position ?? Infinity) || a.number - b.number;
  const eligible = cards.filter((c) => ours(c) && isBuilt(c) && !c.labels.includes(LABEL.readyToLand)
    && unblocked(c) && epicFree(c) && !isHeld(c)).sort(order);
  return [
    eligible.filter((c) => c.column === COLUMN.inProgress),
    eligible.filter((c) => c.column === COLUMN.ready),
  ];
}

// Every card that may be built, in the order one board would build them.
export const buildQueue = (cards: Card[]) => tiersOf(cards).flat();
export const nextCard = (cards: Card[]) => buildQueue(cards)[0] ?? null;

// The next card across several boards: In Progress anywhere first, then Ready round-robin, starting with the board
// after the last pick (`after`, a projectId) and wrapping.
export function pickAcross(boards: { projectId: string; cards: Card[] }[], after?: string) {
  const tiers = boards.map((b) => tiersOf(b.cards));
  const at = boards.findIndex((b) => b.projectId === after);
  const start = at < 0 ? 0 : (at + 1) % boards.length;
  for (const [tier, roundRobin] of [[0, false], [1, true]] as [number, boolean][]) {
    for (let i = 0; i < boards.length; i++) {
      const board = (roundRobin ? start + i : i) % boards.length;
      const card = tiers[board][tier][0];
      if (card) return { projectId: boards[board].projectId, card };
    }
  }
  return null;
}
