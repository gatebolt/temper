// The board's workflow rules, on plain card arrays; board.ts only talks to Kaneo.
import type { Card } from './board.ts';
import { isTextOfSubTicket } from './team/core/ticket/sub-ticket.ts';

export const COLUMN = Object.freeze({
  grilling: 'Grilling', backlog: 'Backlog', ready: 'Ready', inProgress: 'In Progress', testing: 'Testing',
  inReview: 'In Review', done: 'Done', blocked: 'Blocked',
});
type ColumnName = (typeof COLUMN)[keyof typeof COLUMN];
// In the board's order.
export const COLUMNS = Object.values(COLUMN);
export const LABEL = Object.freeze({
  readyToLand: 'ready-to-land', wrapped: 'wrapped', paused: 'Paused', subTicket: 'sub-ticket',
  docsOnly: 'docs-only',
});
export const ROLE_LABEL = 'role:';
// The labels a linked project gets up front.
export const LABELS = ['type:initiative', 'type:epic', 'type:story', 'type:bug', 'type:spike', 'type:chore',
  'type:improvement', 'type:qa', LABEL.paused, LABEL.docsOnly];

// Testing is the epic's: its stories are Done and the epic's own flow is proved there. In Review means a PR is open,
// waiting on the human; only temper moves a card there.
export const LANDABLE = new Set<string>([COLUMN.inProgress, COLUMN.testing]);
// A finished card's pull request is followed in these.
export const FOLLOWED_IN = new Set<string>([COLUMN.inProgress, COLUMN.inReview]);
// A finished card stays in these, as only the user puts it there while its pull request is open.
export const KEPT_BY_USER = new Set<string>([COLUMN.backlog, COLUMN.done]);
// A sub-ticket in one of these is to be built with its parent.
export const TO_BE_BUILT = new Set<string>([COLUMN.ready, COLUMN.inProgress]);
// A child in one of these has started, so its epic rolls up to In Progress.
export const STARTED = new Set<string>([COLUMN.inProgress, COLUMN.inReview, COLUMN.testing, COLUMN.blocked, COLUMN.done]);
const EPIC_OPEN = new Set<string>([COLUMN.backlog, COLUMN.ready, COLUMN.inProgress]);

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

export type PlaceInTree = 'alone' | 'in-project' | 'epic-without-initiative' | 'epic-in-epic' | 'under-another-card';

// Cards go under one of these, and it is never built itself.
export const holdsCards = ({ type }: Pick<Card, 'type'>): boolean => type === 'epic' || type === 'initiative';

// Of a card that is no Epic or Initiative itself. One that temper split has only sub-tickets under it, and may be built.
export function placeInTree(card: Card, cards: Card[], subTickets: Card[]): PlaceInTree {
  const above = cardsAbove(card, [...cards, ...subTickets]);
  const hasChild = cards.some(({ parentId }) => parentId === card.id);
  if (hasChild || above.some((parent) => !holdsCards(parent))) return 'under-another-card';
  const epics = above.filter(({ type }) => type === 'epic').length;
  if (epics > 1) return 'epic-in-epic';
  if (above.at(-1)?.type === 'initiative') return 'in-project';
  return epics === 1 ? 'epic-without-initiative' : 'alone';
}

export function treeOf(top: Card, cards: Card[]) {
  const tree = [top];
  for (const card of tree) tree.push(...cards.filter((c) => c.parentId === card.id && !tree.includes(c)));
  return tree;
}

export function epicRollUp(epic: Card | undefined, children: Card[]) {
  if (epic?.type !== 'epic' || !EPIC_OPEN.has(epic.column)) return null;
  // An epic of fewer than 2 children has no flow of its own to prove: it goes straight to Done.
  if (children.length && children.every((c) => c.column === COLUMN.done)) {
    return children.length < 2 ? COLUMN.done : COLUMN.testing;
  }
  if (epic.column !== COLUMN.inProgress && children.some((c) => STARTED.has(c.column))) return COLUMN.inProgress;
  return null;
}
export const firstStarted = (children: Card[]) => children.find((c) => STARTED.has(c.column));

// Moves that pause and free an Initiative around a Blocked card in its tree. A Blocked Initiative whose tree holds
// no Blocked card is freed only when `blockedByRule` (initiative ids the watcher paused with a note starting
// `Paused: #<n> is Blocked`) names it, so one the user Blocked stays Blocked.
export function projectBlockMove(cards: Card[], blockedByRule = new Set<string>()) {
  const moves: { id: string; to: ColumnName; note: string }[] = [];
  for (const init of cards.filter((c) => c.type === 'initiative' && c.column !== COLUMN.done)) {
    const blocked = treeOf(init, cards).find((c) => c !== init && c.column === COLUMN.blocked);
    if (blocked && init.column !== COLUMN.blocked) {
      moves.push({ id: init.id, to: COLUMN.blocked, note: `Paused: #${blocked.number} is Blocked` });
    } else if (!blocked && init.column === COLUMN.blocked && blockedByRule.has(init.id)) {
      moves.push({ id: init.id, to: COLUMN.inProgress, note: 'Resumed: no card in the project is Blocked' });
    }
  }
  return moves;
}

const BEFORE_GO = new Set<string>([COLUMN.grilling, COLUMN.backlog, COLUMN.ready]);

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
