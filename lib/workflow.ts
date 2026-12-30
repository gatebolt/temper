// The board's workflow rules, on plain card arrays; board.ts only talks to Kaneo.
import type { Card } from './board.ts';
import { isTextOfSubTicket } from './team/core/ticket/sub-ticket.ts';

export const COLUMN = Object.freeze({
  grilling: 'Grilling', backlog: 'Backlog', ready: 'Ready', inProgress: 'In Progress', testing: 'Testing',
  inReview: 'In Review', done: 'Done', blocked: 'Blocked',
});
// In the board's order.
export const COLUMNS = Object.values(COLUMN);
export const LABEL = Object.freeze({
  readyToLand: 'ready-to-land', paused: 'Paused', subTicket: 'sub-ticket',
  docsOnly: 'docs-only', designed: 'designed',
});
export const ROLE_LABEL = 'role:';
// The labels a linked project gets up front.
export const LABELS = ['type:initiative', 'type:epic', 'type:story', 'type:bug', 'type:spike', 'type:chore',
  'type:improvement', 'type:qa', LABEL.paused, LABEL.docsOnly];

// temper moves no card to Testing, but lands one that is there. In Review means a PR is open, waiting on the human;
// only temper moves a card there.
export const LANDABLE = new Set<string>([COLUMN.inProgress, COLUMN.testing]);
// A finished card's pull request is followed in these.
export const FOLLOWED_IN = new Set<string>([COLUMN.inProgress, COLUMN.inReview]);
// A finished card stays in these, as only the user puts it there while its pull request is open.
export const KEPT_BY_USER = new Set<string>([COLUMN.backlog, COLUMN.done]);
// A sub-ticket in one of these is to be built with its parent.
export const TO_BE_BUILT = new Set<string>([COLUMN.ready, COLUMN.inProgress]);
// An Initiative in one of these is not to be built: the user has not said go, or has taken that back.
export const ON_HOLD = new Set<string>([COLUMN.grilling, COLUMN.backlog]);
// A child in one of these has started, so its Epic rolls up to In Progress.
export const STARTED = new Set<string>([COLUMN.inProgress, COLUMN.inReview, COLUMN.testing, COLUMN.blocked, COLUMN.done]);

export const doneIds = (cards: Card[]) => new Set(cards.filter((c) => c.column === COLUMN.done).map((c) => c.id));

// A sub-ticket is its parent's to build, so no rule below may see one. A card that waits for one is free once that is
// Done.
export function separateSubTickets(all: Card[]): { cards: Card[]; subTickets: Card[] } {
  const subTickets = all.filter(isSubTicket);
  const done = doneIds(subTickets);
  const cards = all
    .filter((card) => !isSubTicket(card))
    .map((card) => ({ ...card, blockedBy: card.blockedBy.filter((id) => !done.has(id)) }));
  return { cards, subTickets };
}

// Without a type, temper has made it and not labelled it yet.
const isSubTicket = ({ labels, type, description }: Card) =>
  labels.includes(LABEL.subTicket) || (type === null && isTextOfSubTicket(description));

// From its parent up. Ends too when the parents form a circle.
export function cardsAbove(card: Card, cards: Card[]): Card[] {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const above: Card[] = [];
  const parentOf = ({ parentId }: Card) => (parentId === null ? undefined : byId.get(parentId));
  for (let parent = parentOf(card); parent && parent.id !== card.id && !above.includes(parent); parent = parentOf(parent)) {
    above.push(parent);
  }
  return above;
}

export const topOf = (card: Card, cards: Card[]): Card => cardsAbove(card, cards).at(-1) ?? card;

export const isProjectBranch = (branch: string) => /^project\/./.test(branch);
// Of a run without a pull request. Never pushed.
export const isRunBranch = (branch: string) => /^run\/./.test(branch);

// Cards go under one of these, and it is never built itself.
export const holdsCards = ({ type }: Pick<Card, 'type'>): boolean => type === 'epic' || type === 'initiative';

// Asked of a card that is no Epic or Initiative. One that temper split has only sub-tickets under it, which `cards`
// leaves out, so it may be built.
export function isUnderAnotherCard(card: Card, cards: Card[], subTickets: Card[]): boolean {
  const hasChild = cards.some(({ parentId }) => parentId === card.id);
  return hasChild || cardsAbove(card, [...cards, ...subTickets]).some((parent) => !holdsCards(parent));
}

export const isPaused = ({ labels }: Card): boolean => labels.includes(LABEL.paused);

// Whether an Epic or an Initiative is Paused, the card itself included.
export const isInPausedTree = (card: Card, cards: Card[]): boolean =>
  [card, ...cardsAbove(card, cards)].some((one) => holdsCards(one) && isPaused(one));

export function treeOf(top: Card, cards: Card[]) {
  const tree = [top];
  for (const card of tree) tree.push(...cards.filter((c) => c.parentId === card.id && !tree.includes(c)));
  return tree;
}

const BEFORE_GO = new Set<string>([...ON_HOLD, COLUMN.ready]);

// The Initiative's tree, and every card of temper's that blocks one in it: a Chore made without a parent (an
// attached repo's gates Story, say) left in Backlog would hold up the tree for ever.
export function goMoves(cards: Card[], initiative: Card) {
  const tree: Card[] = [];
  const byId = new Map(cards.map((c) => [c.id, c]));
  const children = (id: string) => cards.filter((c) => c.parentId === id);
  const blockers = (card: Card) => card.blockedBy.map((id) => byId.get(id))
    .filter((c): c is Card => !!c && c.type !== null && c.type !== 'initiative');
  for (let todo = children(initiative.id); todo.length;) {
    const card = todo.shift() as Card;
    if (tree.includes(card)) continue;
    tree.push(card);
    todo.push(...children(card.id), ...blockers(card));
  }
  return {
    ready: tree.filter((c) => c.column === COLUMN.backlog).sort((a, b) => a.number - b.number),
    start: BEFORE_GO.has(initiative.column),
  };
}
