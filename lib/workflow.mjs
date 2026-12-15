// The board's workflow rules, on plain card arrays: which card runs next, which can land, where an epic rolls up
// to and where a session may leave its card. board.mjs only talks to Kaneo.
export const COLUMN = Object.freeze({
  backlog: 'Backlog', ready: 'Ready', inProgress: 'In Progress', inReview: 'In Review', testing: 'Testing', done: 'Done', blocked: 'Blocked', grilling: 'Grilling',
});
// In the board's order.
export const COLUMNS = Object.values(COLUMN);
// The labels the loop reads or writes besides the type: ones.
export const LABEL = Object.freeze({ readyToLand: 'ready-to-land', wrapped: 'wrapped', paused: 'Paused' });
// The labels a linked project gets up front.
export const LABELS = ['type:initiative', 'type:epic', 'type:story', 'type:bug', 'type:spike', 'type:chore', 'type:improvement', LABEL.paused];

// A session stopped in one of these before it labelled its card ready-to-land; a move back to In Progress from one
// is a fix round.
export const FIX_FROM = new Set([COLUMN.inReview, COLUMN.testing]);
// In Progress too: a resumed session can label its card ready-to-land without moving it on, and the label
// is what says the work is ready.
export const LANDABLE = new Set([COLUMN.inProgress, COLUMN.inReview, COLUMN.testing]);
// A child in one of these has started, so its epic is In Progress from then on.
const STARTED = new Set([COLUMN.inProgress, COLUMN.inReview, COLUMN.testing, COLUMN.blocked, COLUMN.done]);
// An epic rolls up only from these.
const EPIC_OPEN = new Set([COLUMN.backlog, COLUMN.ready, COLUMN.inProgress]);

export const isFixRound = (from, to) => FIX_FROM.has(from) && to === COLUMN.inProgress;

// The newest Initiative not yet Done: its Paused label is the one that stops the loop.
export const activeInitiative = (cards) => cards.filter((c) => c.type === 'initiative' && c.column !== COLUMN.done).at(-1);

const doneIds = (cards) => new Set(cards.filter((c) => c.column === COLUMN.done).map((c) => c.id));

// `exclude` holds the ids of cards already claimed.
export function nextCard(cards, exclude = new Set()) {
  if (activeInitiative(cards)?.labels.includes(LABEL.paused)) return null;
  const done = doneIds(cards);
  const byId = new Map(cards.map((c) => [c.id, c]));
  // An epic is built only after its stories roll it up to Testing; one In Progress with unfinished children
  // is only rolled up.
  const childrenDone = (c) => cards.filter((x) => x.parentId === c.id).every((x) => x.column === COLUMN.done);
  const buildable = (c) => c.type !== 'initiative' && !(c.type === 'epic' && (c.column === COLUMN.ready || (c.column === COLUMN.inProgress && !childrenDone(c))));
  const unblocked = (c) => c.blockedBy.every((id) => done.has(id));
  // Epic blockers are inherited by children.
  const epicFree = (c) => { const parent = byId.get(c.parentId); return parent?.type !== 'epic' || unblocked(parent); };
  // Only temper's cards are built: a card with no type label, as in a project linked with cards of its
  // own, is the user's. A card in a column temper doesn't know (QA, say) matches no tier below.
  const ours = (c) => c.type !== null && COLUMNS.includes(c.column);
  const eligible = cards.filter((c) => !exclude.has(c.id) && ours(c) && buildable(c) && !c.labels.includes(LABEL.readyToLand) && unblocked(c) && epicFree(c));
  const tiers = [
    // Interrupted work first: a session stopped In Progress, or In Review or Testing before it labelled
    // its card ready-to-land (an epic in Testing is its own tier, below).
    (c) => c.column === COLUMN.inProgress || (FIX_FROM.has(c.column) && c.type !== 'epic'),
    (c) => c.column === COLUMN.ready,
    (c) => c.column === COLUMN.testing && c.type === 'epic',
  ];
  for (const tier of tiers) {
    const hit = eligible.find(tier);
    if (hit) return hit;
  }
  return null;
}

// Where an epic moves given its children: Testing once every child is Done, In Progress once one has started,
// or null to stay.
export function epicRollUp(epic, children) {
  if (epic?.type !== 'epic' || !EPIC_OPEN.has(epic.column)) return null;
  if (children.length && children.every((c) => c.column === COLUMN.done)) return COLUMN.testing;
  if (epic.column !== COLUMN.inProgress && children.some((c) => STARTED.has(c.column))) return COLUMN.inProgress;
  return null;
}
export const firstStarted = (children) => children.find((c) => STARTED.has(c.column));

// Where a card session may leave its card: ready to land, Done or Blocked, or waiting on a blocker, as an epic
// waits on its Bug cards.
export function hasEnded(card, cards) {
  const done = doneIds(cards);
  return card.labels.includes(LABEL.readyToLand) || [COLUMN.done, COLUMN.blocked].includes(card.column)
    || card.blockedBy.some((id) => !done.has(id));
}

// The Initiative's wrap-up runs once every epic is Done and none of temper's cards is under way. The user's own
// cards never hold it up.
export function wrapUpDue(cards, initiative) {
  if (initiative?.column !== COLUMN.inProgress) return false;
  const epicsDone = cards.filter((c) => c.type === 'epic').every((c) => c.column === COLUMN.done);
  const busy = cards.some((c) => c.type !== null && c.type !== 'initiative' && COLUMNS.includes(c.column) && ![COLUMN.backlog, COLUMN.done].includes(c.column));
  return epicsDone && !busy;
}

// An Initiative still in one of these hasn't been started by a "go".
const BEFORE_GO = new Set([COLUMN.grilling, COLUMN.backlog, COLUMN.ready]);

// The "go" for an Initiative: the Backlog cards of its tree, by number, and whether the Initiative itself still
// has to move to In Progress. Run again after a go cut short, it gives only what is left.
export function goMoves(cards, initiative) {
  const tree = [];
  const children = (id) => cards.filter((c) => c.parentId === id);
  for (let todo = children(initiative.id); todo.length;) {
    const card = todo.shift();
    if (tree.includes(card)) continue;
    tree.push(card);
    todo.push(...children(card.id));
  }
  return {
    ready: tree.filter((c) => c.column === COLUMN.backlog).sort((a, b) => a.number - b.number),
    start: BEFORE_GO.has(initiative.column),
  };
}
