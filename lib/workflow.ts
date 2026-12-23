// The board's workflow rules, on plain card arrays; board.ts only talks to Kaneo.
import type { Card } from './board.ts';

export const COLUMN = Object.freeze({
  grilling: 'Grilling', backlog: 'Backlog', ready: 'Ready', inProgress: 'In Progress', testing: 'Testing',
  inReview: 'In Review', done: 'Done', blocked: 'Blocked',
});
export type ColumnName = (typeof COLUMN)[keyof typeof COLUMN];
// In the board's order.
export const COLUMNS = Object.values(COLUMN);
export const LABEL = Object.freeze({ readyToLand: 'ready-to-land', wrapped: 'wrapped', paused: 'Paused' });
// The role at work on a card, as in role:architect.
export const ROLE_LABEL = 'role:';
export type LabelName = (typeof LABEL)[keyof typeof LABEL];
// The labels a linked project gets up front.
export const LABELS = ['type:initiative', 'type:epic', 'type:story', 'type:bug', 'type:spike', 'type:chore',
  'type:improvement', LABEL.paused];

// Testing is the epic's: its stories are Done and the epic's own flow is proved there. In Review means a PR is open,
// waiting on the human; no card session leaves a card there.
export const LANDABLE = new Set<string>([COLUMN.inProgress, COLUMN.testing]);
// A child in one of these has started, so its epic rolls up to In Progress.
const STARTED = new Set<string>([COLUMN.inProgress, COLUMN.inReview, COLUMN.testing, COLUMN.blocked, COLUMN.done]);
const EPIC_OPEN = new Set<string>([COLUMN.backlog, COLUMN.ready, COLUMN.inProgress]);

const doneIds = (cards: Card[]) => new Set(cards.filter((c) => c.column === COLUMN.done).map((c) => c.id));

export function topOf(card: Card, cards: Card[]) {
  const byId = new Map(cards.map((c) => [c.id, c]));
  let top = card;
  for (const seen = new Set([top.id]); byId.has(top.parentId as string) && !seen.has(top.parentId as string);) {
    top = byId.get(top.parentId as string) as Card;
    seen.add(top.id);
  }
  return top;
}

export const isTicket = (card: Card) => !card.parentId && card.type !== 'initiative';

export function treeOf(top: Card, cards: Card[]) {
  const tree = [top];
  for (const card of tree) tree.push(...cards.filter((c) => c.parentId === card.id && !tree.includes(c)));
  return tree;
}

// Tops whose tree holds a Blocked card, or that carry Paused: nothing under them is picked.
export function stalledTops(cards: Card[]) {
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
  // Only temper's cards are built: a card with no type label, as in a project linked with cards of its
  // own, is the user's. A card in a column temper doesn't know (QA, say) matches no tier below.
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

// Where a card session may leave its card: ready to land, Done or Blocked, or waiting on a blocker, as an epic
// waits on its Bug cards.
export function hasEnded(card: Card, cards: Card[]) {
  const done = doneIds(cards);
  return card.labels.includes(LABEL.readyToLand) || ([COLUMN.done, COLUMN.blocked] as string[]).includes(card.column)
    || card.blockedBy.some((id) => !done.has(id));
}

// The Initiative's wrap-up runs once every epic of its tree is Done and none of temper's cards there is under way.
// The user's own cards never hold it up.
export function wrapUpDue(cards: Card[], initiative: Card | undefined) {
  if (initiative?.column !== COLUMN.inProgress) return false;
  const tree = treeOf(initiative, cards);
  const epicsDone = tree.filter((c) => c.type === 'epic').every((c) => c.column === COLUMN.done);
  const busy = tree.some((c) => c.type !== null && c.type !== 'initiative' && (COLUMNS as string[]).includes(c.column)
    && !([COLUMN.backlog, COLUMN.done] as string[]).includes(c.column));
  return epicsDone && !busy;
}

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
