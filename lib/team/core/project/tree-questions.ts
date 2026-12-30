import type { Card } from '../../../board.ts';
import { COLUMN, topOf } from '../../../workflow.ts';
import { withDetails } from '../decisions/stops.ts';
import { WAY_ON } from '../decisions/ways-on.ts';
import { fencedText } from '../markdown.ts';
import type { Choice, NeedsYou } from '../ticket/needs-you.ts';
import { JOURNEYS_EXAMPLE, JOURNEYS_HEADING } from './journeys.ts';
import { ticketsBelow, type Mistake, type TreeProblem } from './tree.ts';

type InWords = { happened: string; step: string };
type Wording = { linkById: (id: string) => string; tested: 'Epic' | 'project' };

export const PROJECT_GOES_ON = 'temper goes on with this project by itself.';
const EXAMPLE = `A test looks like this:\n${fencedText(JOURNEYS_EXAMPLE)}`;
const MOST_MISTAKES = 10;
const SHOWS_EXAMPLE = new Set<Mistake['kind']>(['no-qa-card', 'no-last-qa-card', 'wrong-tests']);

const LEAVE_PROJECT: Choice = {
  want: 'Leave the project for later',
  steps: [`Move this card to ${COLUMN.backlog}`],
  then: `temper builds nothing in this project until you move this card to ${COLUMN.ready}.`,
};
const WITHOUT_THIS_EPIC: Choice = {
  want: 'Go on without this Epic',
  steps: [`Move this card to ${COLUMN.done}`],
  then: 'temper goes on with the rest of the project.',
};
const CARDS_ONE_BY_ONE: Choice = {
  want: 'Build its cards one by one',
  steps: ['Take the cards out of this Epic'],
  then: 'temper builds each card on its own, with its own pull request.',
};
const OTHER_CHOICE: Partial<Record<Mistake['kind'], Choice>> = {
  'no-qa-card': LEAVE_PROJECT,
  'no-last-qa-card': LEAVE_PROJECT,
  'several-qa-cards': LEAVE_PROJECT,
  'empty-epic': WITHOUT_THIS_EPIC,
  'epic-without-initiative': CARDS_ONE_BY_ONE,
};

export function questionAbout(
  { cardId, holdsId, mistakes }: TreeProblem,
  cards: Card[],
  linkTo: (card: Card) => string,
): NeedsYou {
  const cardById = (id: string) => cards.find((card) => card.id === id) as Card;
  const wording: Wording = {
    linkById: (id) => linkTo(cardById(id)),
    tested: cardById(holdsId).type === 'epic' ? 'Epic' : 'project',
  };
  const [first, ...others] = mistakes.slice(0, MOST_MISTAKES);
  const more = mistakes.length - MOST_MISTAKES;
  const { happened, step } = inWords(first, wording);
  const othersInWords = others.map((mistake) => inWords(mistake, wording));
  const putRight: Choice = {
    want: 'Put it right',
    steps: [
      step,
      ...othersInWords.map((other) => other.step),
      ...(more > 0 ? [`Then come ${more} more, which temper names once these are right`] : []),
    ],
    then: PROJECT_GOES_ON,
  };
  const otherChoice = OTHER_CHOICE[first.kind];
  return {
    happened: [
      happened,
      ...othersInWords.map((other) => other.happened),
      ...(more > 0 ? [`And ${more} more.`] : []),
    ].join('\n\n'),
    wayOn: WAY_ON.wrongTree,
    also: mistakes.some(({ kind }) => SHOWS_EXAMPLE.has(kind)) ? [EXAMPLE] : [],
    built: doneSoFar(cardById(cardId), cards),
    choices: otherChoice === undefined ? [putRight] : [putRight, otherChoice],
  };
}

function inWords(mistake: Mistake, { linkById, tested }: Wording): InWords {
  switch (mistake.kind) {
    case 'no-qa-card': {
      const epic = linkById(mistake.epicId);
      return {
        happened: `The Epic ${epic} has more than one ticket and no QA card, and temper builds a project only when its Epics are tested.`,
        step: `Make a card in ${COLUMN.ready} with the label \`type:qa\` under ${epic}, with its tests under \`${JOURNEYS_HEADING}\`, and link each ticket of the Epic to it as a blocker`,
      };
    }
    case 'no-last-qa-card':
      return {
        happened: 'This project has no last QA card, which tests the whole app once all Epics are Done.',
        step:
          `Make a card in ${COLUMN.ready} with the label \`type:qa\` directly under this Initiative, and link each Epic, and each ticket ` +
          'directly under the Initiative, to it as a blocker. It needs tests of its own only when no Epic has a QA card',
      };
    case 'several-qa-cards': {
      const qaCards = mistake.cardIds.map(linkById).join(', ');
      return {
        happened: `${linkById(mistake.parentId)} has more than one QA card: ${qaCards}. It can have only one.`,
        step: `Put the tests of these cards on one of them, and delete the others: ${qaCards}`,
      };
    }
    case 'wrong-tests':
      return {
        happened: withDetails('temper cannot read the tests on this QA card', [mistake.why]),
        step: 'On this card, put right what the lines above name',
      };
    case 'not-linked':
      return {
        happened: "This QA card doesn't wait for all the cards that it tests.",
        step: `Link these cards to this one as blockers: ${mistake.cardIds.map(linkById).join(', ')}`,
      };
    case 'names-from-elsewhere': {
      const names = mistake.names.join(', ');
      return {
        happened: `A test on this card names cards that are not tickets of this ${tested}: ${names}.`,
        step: `Put the right tickets in the \`Cards:\` lines, in place of ${names}`,
      };
    }
    case 'empty-epic':
      return {
        happened: 'This Epic has no cards, so there is nothing to build in it, and it can never be Done by itself.',
        step: 'Put a ticket under this Epic',
      };
    case 'epic-in-epic':
      return {
        happened: 'This Epic is inside another Epic, and temper builds an Epic only directly under an Initiative.',
        step: 'Move this Epic out of the other Epic, to directly under the Initiative',
      };
    case 'epic-without-initiative':
      return {
        happened: 'This Epic is in no Initiative, and temper builds an Epic only as part of one.',
        step: 'Put this Epic under an Initiative',
      };
  }
}

export function doneSoFar(card: Card, cards: Card[]): string {
  const top = topOf(card, cards);
  const isProject = top.type === 'initiative';
  const tickets = ticketsBelow(isProject ? top : card, cards);
  const done = tickets.filter(({ column }) => column === COLUMN.done);
  return `${done.length} of ${tickets.length} tickets of this ${isProject ? 'project' : 'Epic'} are Done.`;
}
