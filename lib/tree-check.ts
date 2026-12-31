import type { Card } from './board.ts';
import { buildQueue } from './build-queue.ts';
import { criteriaOf } from './team/core/criteria.ts';
import { clashProblem } from './team/core/decisions/type-stops.ts';
import { awaitsUnderstanding } from './team/core/project/comment-ticket.ts';
import { WHAT_YOU_GET, whatYouGetIn } from './team/core/project/last-pull-request.ts';
import { epicRollUp } from './team/core/project/roll-up.ts';
import { questionAbout } from './team/core/project/tree-questions.ts';
import { ticketsBelow, treeProblems } from './team/core/project/tree.ts';
import { COLUMN, goMoves, holdsCards, LABEL, treeOf } from './workflow.ts';

type Wrong = { card: string; happened: string; putRight: readonly string[] };
export type TreeCheck = { problems: Wrong[]; order: string[]; neverStart: string[] };

// Looks at a project as it will be after the go, with the code that will build it.
export function checkTree(all: Card[], initiative: Card): TreeCheck {
  const cards = afterGo(all, initiative);
  const problems = [
    ...lacksWhatYouGet(initiative),
    ...mistakesInTree(cards),
    ...ticketsNotReadable(initiative, cards),
  ];
  return { problems, ...buildOrder(cards) };
}

function afterGo(all: Card[], initiative: Card): Card[] {
  const { ready } = goMoves(all, initiative);
  const own = [...new Set([...treeOf(initiative, all), ...ready])];
  const ids = new Set(own.map(({ id }) => id));
  return own.map((card) => ({
    ...card,
    column: columnAfterGo(card, initiative, ready),
    labels: card.id === initiative.id ? [...card.labels, LABEL.designed] : card.labels,
    blockedBy: card.blockedBy.filter((id) => ids.has(id)),
  }));
}

function columnAfterGo(card: Card, initiative: Card, ready: readonly Card[]): string {
  if (card.id === initiative.id) return COLUMN.inProgress;
  return ready.includes(card) ? COLUMN.ready : card.column;
}

function lacksWhatYouGet(initiative: Card): Wrong[] {
  if (whatYouGetIn(initiative.description) !== null) return [];
  return [{
    card: nameOf(initiative),
    happened: `The Initiative has no "${WHAT_YOU_GET}" section.`,
    putRight: ['Add it, with one line for each thing that the user gets'],
  }];
}

function mistakesInTree(cards: Card[]): Wrong[] {
  return treeProblems(cards).map((problem) => {
    const { happened, choices } = questionAbout(problem, cards, nameOf);
    const asked = cards.find(({ id }) => id === problem.cardId) as Card;
    return { card: nameOf(asked), happened, putRight: choices[0].steps };
  });
}

function ticketsNotReadable(initiative: Card, cards: Card[]): Wrong[] {
  return ticketsBelow(initiative, cards)
    .filter(({ type, column }) => type !== 'spike' && column === COLUMN.ready)
    .filter((card) => !awaitsUnderstanding(card))
    .flatMap((card) => {
      const criteria = criteriaOf(card.description);
      const happened = clashProblem(card)?.happened ?? ('refused' in criteria ? criteria.refused : null);
      return happened === null ? [] : [{ card: nameOf(card), happened, putRight: ['Put that right on the card'] }];
    });
}

// Takes each card as Done once its turn has come, a Spike and a QA card too, as the user then answers it.
function buildOrder(cards: Card[]): Pick<TreeCheck, 'order' | 'neverStart'> {
  const order: string[] = [];
  let now = cards;
  for (let [next] = buildQueue(now); next !== undefined; [next] = buildQueue(now)) {
    order.push(nameOf(next));
    now = withEpicsRolledUp(moved(now, next, COLUMN.done));
  }
  const waiting = now.filter((card) => !holdsCards(card) && card.type !== null && card.column !== COLUMN.done);
  return { order, neverStart: waiting.map(nameOf) };
}

function withEpicsRolledUp(cards: Card[]): Card[] {
  const epics = cards.filter(({ type }) => type === 'epic');
  return epics.reduce((now, epic) => moved(now, epic, epicRollUp(epic, now) ?? epic.column), cards);
}

const moved = (cards: Card[], { id }: Card, column: string): Card[] =>
  cards.map((card) => (card.id === id ? { ...card, column } : card));
const nameOf = ({ ticket, title }: Card): string => `${ticket}: ${title}`;
