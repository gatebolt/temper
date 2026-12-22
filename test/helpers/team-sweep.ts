import { decide } from '../../lib/team/core/decisions/decide.ts';
import { DOCS_ONLY } from '../../lib/team/core/decisions/pipeline.ts';
import {
  NEW_CARD,
  type Action,
  type CardFacts,
  type Counters,
  type Decision,
  type Event,
  type Session,
} from '../../lib/team/core/decisions/types.ts';
import { card } from './team-cards.ts';
import { answered, CLAIMED, CLOSED, MOVED_TO_READY, PARKED, UNKNOWN_EVENT } from './team-decision.ts';
import { endingsOf, type EndingKind, type SessionEnding } from './team-endings.ts';
import { endOf, handoffsAfter, labelsAfter, ONE_TASK, SETTINGS } from './team-walk.ts';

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

const COST_USD = 5;
const FIRST_ANSWER_AT = Date.UTC(2026, 0, 1);
const MOST_STEPS = 60;
const TWO_TASKS = 'a Story of two tasks';
const CARDS: Record<string, Partial<CardFacts>> = {
  [TWO_TASKS]: { type: 'story' },
  'an Improvement': { type: 'improvement' },
  'a Bug': { type: 'bug' },
  'a Chore': { type: 'chore' },
  'a docs-only Chore': { type: 'chore', labels: [DOCS_ONLY] },
  'a Spike': { type: 'spike' },
  'a piece of a split card': { type: 'story', isSplitPiece: true },
};

export const MOST_PROBLEMS_SHOWN = 5;

export const LANDING_TROUBLE: readonly Happening[] = [
  { name: 'conflicts with main', event: { kind: 'conflict', files: ['lib/csv.ts'] } },
  { name: 'fails to land', event: { kind: 'land-failed', detail: 'the lint gate is red' } },
  { name: 'fails CI', event: { kind: 'ci-failed', log: 'not ok 1' } },
];
export const GETS_QUIET: Happening = {
  name: 'its session gets quiet',
  event: { kind: 'quiet', minutes: SETTINGS.quietMinutes, runningNow: null, log: 'a.jsonl' },
};
const IS_CLAIMED: Happening = { name: 'is claimed', event: CLAIMED };
const HAS_BASE_MERGED: Happening = { name: 'has its base merged', event: { kind: 'base-merged' } };
const NEVER_STARTED: Session = {
  role: 'engineer',
  task: 1,
  round: 1,
  model: 'Haiku',
  reason: '',
  note: null,
  restarts: [],
  reviewRange: null,
  sessionId: 'never-started',
};
const ON_ANY_CARD: readonly Happening[] = [
  IS_CLAIMED,
  { name: 'is claimed at its cost limit', event: CLAIMED, facts: { costLimitUsd: COST_USD } },
  { name: 'is claimed with no QA file', event: CLAIMED, facts: { qaFile: 'missing' } },
  { name: 'is moved to Ready', event: MOVED_TO_READY },
  { name: 'is moved to Backlog', event: PARKED },
  { name: 'is moved to Done', event: CLOSED },
  HAS_BASE_MERGED,
  ...LANDING_TROUBLE,
  {
    name: 'gets a change request',
    event: { kind: 'changes-requested', requests: [{ id: 'r1', text: 'rename the button' }] },
  },
  GETS_QUIET,
  { name: 'hears of a session it never had', event: endOf(NEVER_STARTED, null) },
  { name: 'meets an unknown event', event: UNKNOWN_EVENT },
];

export function sweep(): Stop[] {
  const stops = new Map<string, Stop>();
  const add = (stop: Stop): void => {
    const { card: name, facts, actions, counters } = stop;
    const key = withoutNumbering([name, facts, actions, counters]);
    if (!stops.has(key)) stops.set(key, stop);
  };
  for (const name of Object.keys(CARDS)) {
    const usual = toItsEnd(newCard(name));
    usual.forEach(add);
    for (const stop of usual)
      for (const happening of happeningsAt(stop)) toItsEnd(after(reactionTo(stop, happening))).forEach(add);
  }
  return [...stops.values()];
}

function newCard(name: string): Stop {
  const facts = card({ plan: null, costUsd: COST_USD, ...CARDS[name] });
  return { card: name, steps: [], facts, actions: [], counters: NEW_CARD };
}

function toItsEnd(first: Stop): Stop[] {
  const stops = [first];
  let stop = first;
  let next = usuallyNext(stop);
  while (next !== null) {
    stop = after(reactionTo(stop, next));
    stops.push(stop);
    if (stops.length > MOST_STEPS) throw new Error(`${pathOf(stop)} never comes to an end`);
    next = usuallyNext(stop);
  }
  return stops;
}

export function usuallyNext(stop: Stop): Happening | null {
  const { actions, counters } = stop;
  const { running, looking, stopping } = counters;
  if (isOver(stop) || actions.some(({ kind }) => kind === 'ready-to-land')) return null;
  if (looking !== null) return endingsAt(stop, looking)[0];
  if (running !== null) return stopping === null ? endingsAt(stop, running)[0] : endsAsStopped(running);
  if (counters.onHold) return isAnswered(stop);
  return actions.some(({ kind }) => kind === 'merge-base') ? HAS_BASE_MERGED : { ...IS_CLAIMED, facts: putRight(stop) };
}

export function isOver({ counters }: Pick<Stop, 'counters'>): boolean {
  return counters.closed || counters.split;
}

export function isAnswered(stop: Stop): Happening {
  const createdAt = new Date(FIRST_ANSWER_AT + stop.steps.length * 1000).toISOString();
  return { name: 'is answered', event: answered('do it this way', createdAt), facts: putRight(stop) };
}

export function isMovedToReady(stop: Stop): Happening {
  return { name: 'is moved to Ready', event: MOVED_TO_READY, facts: putRight(stop) };
}

export function endingsAt(stop: Stop, session: Session): [SessionEnding, ...SessionEnding[]] {
  try {
    return endingsOf(session, stop.facts.type);
  } catch (error) {
    throw new Error(`${pathOf(stop)}: no ${session.role} could end like this`, { cause: error });
  }
}

function endsAsStopped(session: Session): Happening {
  return { name: 'its session stops', event: { ...endOf(session, null), end: { kind: 'stopped' } } };
}

// What only the user can mend: money, files and other cards.
function putRight({ card: name, facts }: Stop): Partial<CardFacts> {
  const isPlanned = facts.handoffs.some(({ fields }) => fields.plan !== undefined);
  return {
    costLimitUsd: null,
    dependsOnBlocked: false,
    qaFile: 'present',
    plan: isPlanned ? planOf(name) : null,
  };
}

export function happeningsAt(stop: Stop): Happening[] {
  const { counters } = stop;
  const atWork = [counters.running, counters.looking].filter((session) => session !== null);
  return [
    ...ON_ANY_CARD,
    isAnswered(stop),
    ...atWork.flatMap((session): Happening[] => {
      const endings = endingsAt(stop, session);
      const [works] = endings;
      return [
        ...endings,
        { ...works, name: 'works, at the cost limit', facts: { costLimitUsd: COST_USD } },
        ...(session.role === 'tech-lead' ? [{ ...works, name: 'plans, but not readably', facts: { plan: null } }] : []),
      ];
    }),
  ];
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

export function everyReaction(stops: readonly Stop[], change: Partial<CardFacts> = {}): Reaction[] {
  return stops.flatMap((stop) =>
    happeningsAt(stop).map((happening) => reactionTo(stop, { ...happening, facts: { ...happening.facts, ...change } })),
  );
}

// A card fails a check with its name, the steps that led there and the event.
export function problemsIn(
  reactions: readonly Reaction[],
  problemOf: (reaction: Reaction) => string | false | null,
): string[] {
  const problems = reactions.flatMap((reaction) => {
    const problem = problemOf(reaction);
    return problem ? [`${whatHappened(reaction)}: ${problem}`] : [];
  });
  return problems.slice(0, MOST_PROBLEMS_SHOWN);
}

function deepFrozen<T>(value: T): T {
  if (Object.isFrozen(value)) return value;
  Object.values(Object(value)).forEach(deepFrozen);
  return Object.freeze(value);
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

export function pathOf({ card: name, steps }: Stop): string {
  return `${name}: ${steps.join(' > ')}`;
}

export function whatHappened({ before, happening }: Reaction): string {
  return `${pathOf(before)} >> ${happening.name}`;
}

function planAfter({ card: name, facts }: Stop, event: Event): CardFacts['plan'] {
  const result = event.kind === 'session-ended' ? event.result : null;
  const isPlanned = result !== null && 'fields' in result && result.fields.plan !== undefined;
  return isPlanned ? planOf(name) : facts.plan;
}

export function planOf(name: string): CardFacts['plan'] {
  return name === TWO_TASKS ? card().plan : ONE_TASK;
}

// Two ways to the same place differ only in how many sessions and commits it took.
export function withoutNumbering(value: unknown): string {
  return JSON.stringify(value)
    .replace(/"s\d+"/g, '"s"')
    .replace(/\bhead\d+/g, 'head')
    .replace(/"\d{4}-\d\d-\d\dT[^"]*"/g, '"then"');
}
