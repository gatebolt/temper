import { decide } from '../../lib/team/core/decisions/decide.ts';
import { DOCS_ONLY } from '../../lib/team/core/decisions/pipeline.ts';
import {
  NEW_CARD,
  type Action,
  type CardFacts,
  type Counters,
  type Decision,
  type Event,
} from '../../lib/team/core/decisions/types.ts';
import type { PlanTask } from '../../lib/team/core/plan.ts';
import { BIG_CARD_CRITERIA, card } from './team-cards.ts';
import type { EndingKind } from './team-endings.ts';
import { handoffsAfter, labelsAfter, ONE_TASK, SETTINGS } from './team-walk.ts';

export type Happening = { name: string; event: Event; kind?: EndingKind; facts?: Partial<CardFacts> };
// Where a card is, what happened to it on the way and what was decided last.
export type Stop = {
  card: string;
  steps: readonly string[];
  facts: CardFacts;
  actions: readonly Action[];
  counters: Counters;
};
export type Reaction = { before: Stop; happening: Happening; facts: CardFacts; decision: Decision };

export const COST_USD = 5;
const TWO_TASKS = 'a Story of two tasks';
// The splits in this sweep share out two criteria, so none of them fits the card with four.
const CARDS: Record<string, Partial<CardFacts>> = {
  [TWO_TASKS]: { type: 'story' },
  'an Improvement with four criteria': { type: 'improvement', criteria: BIG_CARD_CRITERIA },
  'a Bug': { type: 'bug' },
  'a Chore': { type: 'chore' },
  'a docs-only Chore': { type: 'chore', labels: [DOCS_ONLY] },
  'a Spike': { type: 'spike' },
  'a piece of a split card': { type: 'story', isSplitPiece: true },
};

export function newCards(): Stop[] {
  return Object.entries(CARDS).map(([name, changes]) => {
    const facts = card({ plan: null, costUsd: COST_USD, ...changes });
    return { card: name, steps: [], facts, actions: [], counters: NEW_CARD };
  });
}

export function reactionTo(before: Stop, happening: Happening): Reaction {
  const { event } = happening;
  const step = before.steps.length + 1;
  const facts: CardFacts = {
    ...before.facts,
    plan: planAfter(before, event),
    ...happening.facts,
    freshSessionId: `s${step}`,
    headCommit: `head${step}`,
  };
  try {
    const decision = decide(deepFrozen(facts), deepFrozen(before.counters), deepFrozen(event), SETTINGS);
    return { before, happening, facts, decision };
  } catch (error) {
    throw new Error(`${pathOf(before)} >> ${happening.name}: decide throws`, { cause: error });
  }
}

export function after({ before, happening, facts, decision }: Reaction): Stop {
  return {
    card: before.card,
    steps: [...before.steps, happening.name],
    facts: {
      ...facts,
      labels: labelsAfter(facts.labels, decision.actions),
      handoffs: handoffsAfter(facts, happening.event),
    },
    actions: decision.actions,
    // The watcher keeps them in a file between two events.
    counters: JSON.parse(JSON.stringify(decision.counters)),
  };
}

export function isOver({ counters }: Pick<Stop, 'counters'>): boolean {
  return counters.closed || counters.split;
}

export function did({ actions }: Pick<Stop, 'actions'>, ...kinds: readonly Action['kind'][]): boolean {
  return actions.some(({ kind }) => kinds.includes(kind));
}

export function pathOf({ card: name, steps }: Stop): string {
  return `${name}: ${steps.join(' > ')}`;
}

export function whatHappened({ before, happening }: Reaction): string {
  return `${pathOf(before)} >> ${happening.name}`;
}

export function planOf({ card: name }: Stop): readonly PlanTask[] {
  return name === TWO_TASKS ? (card().plan ?? []) : ONE_TASK;
}

function planAfter(stop: Stop, event: Event): CardFacts['plan'] {
  const result = event.kind === 'session-ended' ? event.result : null;
  const isPlanned = result !== null && 'fields' in result && result.fields.plan !== undefined;
  return isPlanned ? (stop.facts.plan ?? planOf(stop)) : stop.facts.plan;
}

function deepFrozen<T>(value: T): T {
  if (Object.isFrozen(value)) return value;
  Object.values(Object(value)).forEach(deepFrozen);
  return Object.freeze(value);
}
