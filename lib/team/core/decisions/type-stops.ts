import { COLUMN, LABEL } from '../../../workflow.ts';
import type { NeedsYou } from '../ticket/needs-you.ts';
import { builtAs, isOneRoleCard, type Labelled } from './built-as.ts';
import {
  BUILD_IT_YOURSELF,
  buildFromReady,
  clashChoices,
  QA_CHOICES,
  SPIKE_CHOICES,
  type ClashingType,
} from './choices.ts';
import type { BuiltAs } from './history.ts';
import { WAY_ON } from './ways-on.ts';

type BoardCard = Labelled & { isUnderAnotherCard: boolean; column: string };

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

const QA_CARD: NeedsYou = {
  happened:
    "This is a QA card, and temper can't run a QA card yet. That comes with the second part of TEMPER-110, " +
    "testing a project, on temper's own board.",
  wayOn: WAY_ON.notBuildable,
  choices: QA_CHOICES,
};
const UNDER_ANOTHER_CARD: NeedsYou = {
  happened:
    'This card is above or below another card that is no Epic or Initiative, ' +
    "and temper can't tell which of them to build.",
  wayOn: WAY_ON.notBuildable,
  choices: [buildFromReady(['Take away the link between this card and the card above or below it']), BUILD_IT_YOURSELF],
};

export function whyNotBuildable(card: BoardCard): NeedsYou | null {
  if (card.isUnderAnotherCard) return UNDER_ANOTHER_CARD;
  return typeProblem(card) ?? clashProblem(card) ?? columnProblem(card);
}

export function typeProblem(card: Labelled): NeedsYou | null {
  if (card.type === 'spike') return SPIKE;
  if (card.type === 'qa') return QA_CARD;
  return builtAs(card) === null ? withoutKnownType(card) : null;
}

// Null too for a card that typeProblem stops, and for one whose labels change nothing.
export function clashProblem(card: Labelled): NeedsYou | null {
  const type = builtAs(card)?.type;
  if (type === undefined || !isClashingType(type) || !hasDocsOnly(card)) return null;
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

function isClashingType(type: BuiltAs['type']): type is ClashingType {
  return Object.hasOwn(MEANS, type);
}

const hasDocsOnly = ({ labels }: Labelled): boolean => labels.includes(LABEL.docsOnly);

function columnProblem({ type, column }: BoardCard): NeedsYou | null {
  if (column === COLUMN.ready || (column === COLUMN.inProgress && isOneRoleCard({ type }))) return null;
  return {
    happened: `This card is in ${column}, and temper builds only cards in ${COLUMN.ready}.`,
    wayOn: WAY_ON.notBuildable,
    choices: [buildFromReady([]), BUILD_IT_YOURSELF],
  };
}
