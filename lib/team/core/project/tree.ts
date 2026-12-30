// What the tree of a project lacks before temper can build and test it.
import type { Card } from '../../../board.ts';
import { COLUMN, holdsCards, LABEL, ON_HOLD, STARTED, TO_BE_BUILT, topOf, treeOf } from '../../../workflow.ts';
import { journeysOf, mayHaveJourneys } from './journeys.ts';

export type Mistake =
  | { kind: 'no-qa-card'; epicId: string }
  | { kind: 'no-last-qa-card' }
  | { kind: 'several-qa-cards'; parentId: string; cardIds: string[] }
  | { kind: 'wrong-tests'; why: string }
  | { kind: 'not-linked'; cardIds: string[] }
  | { kind: 'names-from-elsewhere'; names: string[] }
  | { kind: 'empty-epic' | 'epic-in-epic' | 'epic-without-initiative' };
// `cardId`: where the user is asked. `holdsId`: that card and all below it wait.
export type TreeProblem = { cardId: string; holdsId: string; mistakes: [Mistake, ...Mistake[]] };
type Tested = { mustWaitFor: Card[]; mayName: Card[]; hasStarted: boolean };

// No condition here may depend on a column that temper's own question changes, or the question comes again and again.
export function treeProblems(cards: Card[]): TreeProblem[] {
  const projects = cards.filter(
    (card) => card.type === 'initiative' && isInGo(card) && (hasWork(card, cards) || canNeverEnd(card, cards)),
  );
  const epics = cards.filter((card) => card.type === 'epic' && hasWork(card, cards));
  return [
    ...projects.flatMap((initiative) => projectProblems(initiative, cards)),
    ...epics.flatMap((epic) => problemsOn(epic, epic, misplaced(epic, cards))),
  ];
}

export function qaCardOf(parent: Card, cards: Card[]): Card | null {
  const [qaCard, ...others] = qaCardsOf(parent, cards);
  return qaCard === undefined || others.length > 0 ? null : qaCard;
}

// Once temper may open its pull request into main.
export function isProjectOver(initiative: Card, cards: Card[]): boolean {
  return qaCardOf(initiative, cards) !== null && !cardsBelow(initiative, cards).some(isNotDone);
}

export function lacksQaCard(epic: Card, cards: Card[]): boolean {
  const isInProject = parentOf(epic, cards)?.type === 'initiative';
  return isInProject && childrenOf(epic, cards).filter(isTicket).length > 1 && qaCardsOf(epic, cards).length === 0;
}

export function ticketsBelow(card: Card, cards: Card[]): Card[] {
  return cardsBelow(card, cards).filter(isTicket);
}

function projectProblems(initiative: Card, cards: Card[]): TreeProblem[] {
  const epics = childrenOf(initiative, cards).filter((card) => card.type === 'epic' && isNotDone(card));
  const onInitiative = [...epics.flatMap((epic) => qaCardMistakes(epic, cards)), ...qaCardMistakes(initiative, cards)];
  return [
    ...problemsOn(initiative, initiative, onInitiative),
    ...epics.flatMap((epic) => epicProblems(epic, cards)),
    ...lastQaCardProblems(initiative, cards),
  ];
}

function qaCardMistakes(parent: Card, cards: Card[]): Mistake[] {
  const qaCards = qaCardsOf(parent, cards);
  if (qaCards.length > 1) return [{ kind: 'several-qa-cards', parentId: parent.id, cardIds: idsOf(qaCards) }];
  if (parent.type === 'initiative') return qaCards.length === 0 ? [{ kind: 'no-last-qa-card' }] : [];
  return lacksQaCard(parent, cards) ? [{ kind: 'no-qa-card', epicId: parent.id }] : [];
}

function epicProblems(epic: Card, cards: Card[]): TreeProblem[] {
  if (cardsBelow(epic, cards).length === 0) return problemsOn(epic, epic, [{ kind: 'empty-epic' }]);
  const qaCard = qaCardOf(epic, cards);
  if (qaCard === null || !isNotDone(qaCard)) return [];
  const tickets = childrenOf(epic, cards).filter(isTicket);
  const tested = { mustWaitFor: tickets, mayName: tickets, hasStarted: hasStarted(epic, cards) };
  return problemsOn(qaCard, epic, mistakesOnQaCard(qaCard, tested));
}

// It runs the tests of every Epic again, so it needs tests of its own only when no Epic has any.
function lastQaCardProblems(initiative: Card, cards: Card[]): TreeProblem[] {
  const qaCard = qaCardOf(initiative, cards);
  if (qaCard === null || !isNotDone(qaCard)) return [];
  const children = childrenOf(initiative, cards);
  const epicsAreTested = children.some((card) => card.type === 'epic' && qaCardsOf(card, cards).length > 0);
  const tested = {
    mustWaitFor: children.filter((card) => card.type === 'epic' || isTicket(card)),
    mayName: ticketsBelow(initiative, cards),
    hasStarted: hasStarted(initiative, cards),
  };
  const needsNoTests = epicsAreTested && !mayHaveJourneys(qaCard.description);
  const mistakes = needsNoTests ? linkMistakes(qaCard, tested) : mistakesOnQaCard(qaCard, tested);
  return problemsOn(qaCard, qaCard, mistakes);
}

function mistakesOnQaCard(qaCard: Card, tested: Tested): Mistake[] {
  const journeys = journeysOf(qaCard.description);
  if ('refused' in journeys) return [{ kind: 'wrong-tests', why: journeys.refused }, ...linkMistakes(qaCard, tested)];
  const known = new Set(tested.mayName.map(({ ticket }) => ticket.toUpperCase()));
  const names = [...new Set(journeys.flatMap((journey) => journey.cards))].filter((name) => !known.has(name));
  const fromElsewhere: Mistake[] =
    tested.hasStarted || names.length === 0 ? [] : [{ kind: 'names-from-elsewhere', names }];
  return [...linkMistakes(qaCard, tested), ...fromElsewhere];
}

function linkMistakes({ blockedBy }: Card, { mustWaitFor, hasStarted }: Tested): Mistake[] {
  const notLinked = mustWaitFor.filter((card) => isNotDone(card) && !blockedBy.includes(card.id));
  return hasStarted || notLinked.length === 0 ? [] : [{ kind: 'not-linked', cardIds: idsOf(notLinked) }];
}

function misplaced(epic: Card, cards: Card[]): Mistake[] {
  const top = topOf(epic, cards);
  if (top.type === 'initiative' && ON_HOLD.has(top.column)) return [];
  const parent = parentOf(epic, cards);
  if (parent?.type === 'initiative') return [];
  return [{ kind: parent?.type === 'epic' ? 'epic-in-epic' : 'epic-without-initiative' }];
}

function problemsOn(card: Card, held: Card, [first, ...others]: Mistake[]): TreeProblem[] {
  return first === undefined ? [] : [{ cardId: card.id, holdsId: held.id, mistakes: [first, ...others] }];
}

function hasWork(top: Card, cards: Card[]): boolean {
  return cardsBelow(top, cards).some((card) =>
    isQaCard(card) ? isNotDone(card) : isTicket(card) && TO_BE_BUILT.has(card.column),
  );
}

// Without a question, nobody would hear of it once all of its work is done.
function canNeverEnd(initiative: Card, cards: Card[]): boolean {
  const isDesigned = initiative.labels.includes(LABEL.designed);
  if (!isDesigned || ticketsBelow(initiative, cards).length === 0) return false;
  const epics = childrenOf(initiative, cards).filter((card) => card.type === 'epic' && isNotDone(card));
  const isNeverDone = (epic: Card) => cardsBelow(epic, cards).length === 0 || lacksQaCard(epic, cards);
  return qaCardOf(initiative, cards) === null || epics.some(isNeverDone);
}

const hasStarted = (top: Card, cards: Card[]): boolean =>
  ticketsBelow(top, cards).some(({ column }) => STARTED.has(column));
const isInGo = (card: Card): boolean => !ON_HOLD.has(card.column) && isNotDone(card);
const isNotDone = ({ column }: Card): boolean => column !== COLUMN.done;
const isQaCard = ({ type }: Card): boolean => type === 'qa';
const isTicket = (card: Card): boolean => card.type !== null && !isQaCard(card) && !holdsCards(card);
const idsOf = (cards: Card[]): string[] => cards.map(({ id }) => id);
const parentOf = ({ parentId }: Card, cards: Card[]) => cards.find(({ id }) => id === parentId);
const childrenOf = (parent: Card, cards: Card[]) => cards.filter(({ parentId }) => parentId === parent.id);
const cardsBelow = (top: Card, cards: Card[]) => treeOf(top, cards).slice(1);
const qaCardsOf = (parent: Card, cards: Card[]) => childrenOf(parent, cards).filter(isQaCard);
