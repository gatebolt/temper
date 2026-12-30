import { COLUMN, LABEL } from '../../../workflow.ts';
import type { NeedsYou } from '../ticket/needs-you.ts';
import { builtAs } from './built-as.ts';
import {
  BUILD_IT_YOURSELF,
  buildFromReady,
  clashChoices,
  SPIKE_CHOICES,
  waitUntilDone,
  type ClashingType,
} from './choices.ts';
import { WAY_ON } from './ways-on.ts';

type BoardCard = { type: string | null; labels: readonly string[]; isAlone: boolean; column: string };
type LabelledCard = Pick<BoardCard, 'type' | 'labels'>;

const TREE_TYPES = new Map([
  ['epic', 'an Epic'],
  ['initiative', 'an Initiative'],
]);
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

export function whyNotBuildable(card: BoardCard): NeedsYou | null {
  const isPartOfTree = !card.isAlone && !TREE_TYPES.has(card.type ?? '');
  const problem = isPartOfTree ? notYet('part of an Epic or an Initiative', 'TEMPER-110') : typeProblem(card);
  return problem ?? clashProblem(card) ?? columnProblem(card.column);
}

export function typeProblem(card: LabelledCard): NeedsYou | null {
  const treeType = TREE_TYPES.get(card.type ?? '');
  if (treeType !== undefined) return notYet(treeType, 'TEMPER-110');
  if (card.type === 'spike') return SPIKE;
  return builtAs(card) === null ? withoutKnownType(card) : null;
}

// Null too for a card that typeProblem stops.
export function clashProblem(card: LabelledCard): NeedsYou | null {
  const type = builtAs(card)?.type;
  if (type === undefined || type === 'chore' || !hasDocsOnly(card)) return null;
  return {
    happened: `This card has two labels that don't go together. ${MEANS[type]} docs-only means only text may change.`,
    wayOn: WAY_ON.notBuildable,
    choices: clashChoices(type),
  };
}

export function withoutKnownType(card: LabelledCard): NeedsYou {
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

const hasDocsOnly = ({ labels }: LabelledCard): boolean => labels.includes(LABEL.docsOnly);

function columnProblem(column: string): NeedsYou | null {
  if (column === COLUMN.ready) return null;
  return {
    happened: `This card is in ${column}, and temper builds only cards in ${COLUMN.ready}.`,
    wayOn: WAY_ON.notBuildable,
    choices: [buildFromReady([]), BUILD_IT_YOURSELF],
  };
}

function onTempersBoard(ticket: string): string {
  return `${ticket} is done (a card on temper's own board)`;
}

function notYet(what: string, ticket: string): NeedsYou {
  return {
    happened: `This card is ${what}, and temper cannot build that until ${onTempersBoard(ticket)}.`,
    wayOn: WAY_ON.notBuildable,
    choices: [BUILD_IT_YOURSELF, waitUntilDone(ticket)],
  };
}
