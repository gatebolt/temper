import { DOCS_ONLY } from '../../lib/team/core/decisions/pipeline.ts';
import type { CardFacts, ChangeRequest, EventOf, Session } from '../../lib/team/core/decisions/types.ts';
import { TASK_3 } from './team-cards.ts';
import { answered, CLAIMED, CLOSED, ENGINEER, MOVED_TO_READY, PARKED, UNKNOWN_EVENT } from './team-decision.ts';
import { endingsOf, type SessionEnding } from './team-endings.ts';
import { COST_USD, did, isOver, pathOf, planOf, type Happening, type Stop } from './team-stops.ts';
import { endOf, SETTINGS } from './team-walk.ts';

const FIRST_ANSWER_AT = Date.UTC(2026, 0, 1);
const RENAME: ChangeRequest = { id: 'r1', text: 'rename the button' };
const SORT: ChangeRequest = { id: 'r2', text: 'sort the columns' };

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
const ON_ANY_CARD: readonly Happening[] = [
  IS_CLAIMED,
  { name: 'is claimed at its cost limit', event: CLAIMED, facts: { costLimitUsd: COST_USD } },
  { name: 'is claimed with no QA file', event: CLAIMED, facts: { qaFile: 'missing' } },
  {
    name: 'is claimed while another card creates the QA file',
    event: CLAIMED,
    facts: { qaFile: { comesFrom: 'KAN-9' } },
  },
  { name: 'is moved to Ready', event: MOVED_TO_READY },
  { name: 'is moved to Backlog', event: PARKED },
  { name: 'is moved to Done', event: CLOSED },
  HAS_BASE_MERGED,
  ...LANDING_TROUBLE,
  { name: 'gets a change request', event: { kind: 'changes-requested', requests: [RENAME] } },
  {
    name: 'gets two change requests, one twice',
    event: { kind: 'changes-requested', requests: [RENAME, SORT, RENAME] },
  },
  GETS_QUIET,
  { name: 'hears of a session it never had', event: endOf(ENGINEER, null) },
  { name: 'meets an unknown event', event: UNKNOWN_EVENT },
];

export function happeningsAt(stop: Stop): Happening[] {
  const { running, looking } = stop.counters;
  const atWork = [running, looking].filter((session) => session !== null);
  return [
    ...ON_ANY_CARD,
    isAnswered(stop),
    ...changesByTheUser(stop),
    ...atWork.flatMap((session) => endsAt(stop, session)),
  ];
}

function changesByTheUser(stop: Stop): Happening[] {
  const { labels, plan } = stop.facts;
  const withoutLabel = { labels: labels.filter((label) => label !== DOCS_ONLY) };
  const plannedMore = { plan: withTask3(plan ?? []) };
  return [
    ...(labels.includes(DOCS_ONLY)
      ? [
          { ...isMovedToReady(stop), name: 'loses its docs-only label and is moved to Ready', facts: withoutLabel },
          { ...isAnswered(stop), name: 'loses its docs-only label and is answered', facts: withoutLabel },
        ]
      : []),
    ...(plan === null ? [] : [{ name: 'gets one more task and is claimed', event: CLAIMED, facts: plannedMore }]),
  ];
}

function endsAt(stop: Stop, session: Session): Happening[] {
  const endings = endingsAt(stop, session);
  const [works] = endings;
  const plan = stop.facts.plan ?? planOf(stop);
  return [
    ...endings,
    { ...works, name: 'works, at the cost limit', facts: { costLimitUsd: COST_USD } },
    ...(session.role === 'tech-lead'
      ? [
          { ...works, name: 'plans, but not readably', facts: { plan: null } },
          { ...works, name: 'plans one more task', facts: { plan: withTask3(plan) } },
        ]
      : []),
  ];
}

function withTask3(plan: NonNullable<CardFacts['plan']>): CardFacts['plan'] {
  return [...plan.filter(({ n }) => n !== TASK_3.n), TASK_3];
}

export function endingsAt(stop: Stop, session: Session): [SessionEnding, ...SessionEnding[]] {
  try {
    return endingsOf(session, stop.facts.type);
  } catch (error) {
    throw new Error(`${pathOf(stop)}: no ${session.role} could end like this`, { cause: error });
  }
}

export function usuallyNext(stop: Stop): Happening | null {
  const { running, looking, stopping, onHold } = stop.counters;
  if (isOver(stop) || did(stop, 'ready-to-land')) return null;
  if (looking !== null) return endingsAt(stop, looking)[0];
  if (running !== null) return stopping === null ? endingsAt(stop, running)[0] : endsAsStopped(running);
  if (onHold) return isAnswered(stop);
  return did(stop, 'merge-base') ? HAS_BASE_MERGED : isClaimed(stop);
}

function endsAsStopped(session: Session): Happening {
  return { name: 'its session stops', event: { ...endOf(session, null), end: { kind: 'stopped' } } };
}

export function isClaimed(stop: Stop): Happening {
  return { ...IS_CLAIMED, facts: putRight(stop) };
}

export function isMovedToReady(stop: Stop): Happening {
  return { name: 'is moved to Ready', event: MOVED_TO_READY, facts: putRight(stop) };
}

// Each answer has words of its own, so that it can be followed.
export function isAnswered(stop: Stop): { name: string; event: EventOf<'answered'>; facts: Partial<CardFacts> } {
  const at = stop.steps.length;
  const createdAt = new Date(FIRST_ANSWER_AT + at * 1000).toISOString();
  return { name: 'is answered', event: answered(`do it like answer ${at}`, createdAt), facts: putRight(stop) };
}

// What only the user can mend: money, files and other cards.
function putRight(stop: Stop): Partial<CardFacts> {
  const { handoffs, plan, qaFile } = stop.facts;
  const isPlanned = handoffs.some(({ fields }) => fields.plan !== undefined);
  return {
    costLimitUsd: null,
    dependsOnBlocked: false,
    qaFile: qaFile === 'missing' ? 'present' : qaFile,
    plan: isPlanned ? (plan ?? planOf(stop)) : null,
  };
}
