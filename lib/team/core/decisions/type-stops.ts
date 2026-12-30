import { COLUMN, LABEL, type PlaceInTree } from '../../../workflow.ts';
import type { NeedsYou } from '../ticket/needs-you.ts';
import { builtAs, type Labelled } from './built-as.ts';
import {
  BUILD_IT_YOURSELF,
  buildFromReady,
  clashChoices,
  SPIKE_CHOICES,
  waitUntil,
  type ClashingType,
} from './choices.ts';
import { WAY_ON } from './ways-on.ts';

type BoardCard = Labelled & { place: PlaceInTree; column: string };

const TREE_TYPES = new Map([
  ['epic', 'an Epic'],
  ['initiative', 'an Initiative'],
]);
const TREES_ARE_BUILT = 'TEMPER-110, building Epics and Initiatives, is done';
const TYPES_TO_CHOOSE = '`type:story`, `type:improvement`, `type:bug` or `type:chore`';
const MEANS: Record<ClashingType, string> = {
  bug: 'type:bug means the code must be fixed.',
  story: 'type:story means that something new is built.',
  improvement: 'type:improvement means that the product changes.',
};
const SPIKE: NeedsYou = {
  happened:
    "This card is a Spike: it asks a question, and there is nothing to build. temper can't research one yet. " +
    "That comes with TEMPER-154, research cards, on temper's own board.",
  wayOn: WAY_ON.notBuildable,
  choices: SPIKE_CHOICES,
};

const WRONG_PLACES: Record<Exclude<PlaceInTree, 'alone' | 'in-project'>, { happened: string; step: string }> = {
  'epic-without-initiative': {
    happened: 'The Epic of this card is in no Initiative, and temper builds an Epic only as part of one.',
    step: 'Put its Epic under an Initiative',
  },
  'epic-in-epic': {
    happened:
      'The Epic of this card is inside another Epic, and temper builds an Epic only directly under an Initiative.',
    step: 'Move its Epic out of the other Epic, to directly under the Initiative',
  },
  'under-another-card': {
    happened:
      'This card is above or below another card that is no Epic or Initiative, ' +
      "and temper can't tell which of them to build.",
    step: 'Take away the link between this card and the card above or below it',
  },
};

export function whyNotBuildable(card: BoardCard): NeedsYou | null {
  const isTree = TREE_TYPES.has(card.type ?? '');
  const wrongPlace = isTree ? null : placeProblem(card.place);
  return wrongPlace ?? typeProblem(card) ?? clashProblem(card) ?? columnProblem(card.column);
}

function placeProblem(place: PlaceInTree): NeedsYou | null {
  if (place === 'alone' || place === 'in-project') return null;
  const { happened, step } = WRONG_PLACES[place];
  return { happened, wayOn: WAY_ON.notBuildable, choices: [buildFromReady([step]), BUILD_IT_YOURSELF] };
}

export function typeProblem(card: Labelled): NeedsYou | null {
  const treeType = TREE_TYPES.get(card.type ?? '');
  if (treeType !== undefined) return notYet(treeType);
  if (card.type === 'spike') return SPIKE;
  return builtAs(card) === null ? withoutKnownType(card) : null;
}

// Null too for a card that typeProblem stops.
export function clashProblem(card: Labelled): NeedsYou | null {
  const type = builtAs(card)?.type;
  if (type === undefined || type === 'chore' || !hasDocsOnly(card)) return null;
  return {
    happened: `This card has two labels that don't go together. ${MEANS[type]} docs-only means only text may change.`,
    wayOn: WAY_ON.notBuildable,
    choices: clashChoices(type),
  };
}

export function withoutKnownType(card: Labelled): NeedsYou {
  const { type } = card;
  const problem = type === null ? 'This card has no type label.' : `temper does not know the type label type:${type}.`;
  const alsoDocsOnly = hasDocsOnly(card) ? ' It also has the label docs-only, which goes only with type:chore.' : '';
  const step =
    type === null
      ? `Give the card the label that fits: ${TYPES_TO_CHOOSE}`
      : `Replace the label \`type:${type}\` with the one that fits: ${TYPES_TO_CHOOSE}`;
  return {
    happened: `${problem}${alsoDocsOnly}`,
    wayOn: WAY_ON.notBuildable,
    choices: [buildFromReady([step]), BUILD_IT_YOURSELF],
  };
}

const hasDocsOnly = ({ labels }: Labelled): boolean => labels.includes(LABEL.docsOnly);

function columnProblem(column: string): NeedsYou | null {
  if (column === COLUMN.ready) return null;
  return {
    happened: `This card is in ${column}, and temper builds only cards in ${COLUMN.ready}.`,
    wayOn: WAY_ON.notBuildable,
    choices: [buildFromReady([]), BUILD_IT_YOURSELF],
  };
}

function notYet(what: string): NeedsYou {
  return {
    happened: `This card is ${what}, and temper cannot build that until ${TREES_ARE_BUILT} (a card on temper's own board).`,
    wayOn: WAY_ON.notBuildable,
    choices: [BUILD_IT_YOURSELF, waitUntil(TREES_ARE_BUILT)],
  };
}
