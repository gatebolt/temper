import { endsAsAnswer } from '../roles/answer.ts';
import type { HandoffName, Refusal } from '../types.ts';
import { aboutStep, progressOf, reportAt, type BranchReports, type FoundReport } from './branch-texts.ts';
import type { BuiltAsEvent, CardEvent, Worker } from './history.ts';
import { nextStep, type Step } from './next-step.ts';
import type { RoleStep } from './role-step.ts';

type Events = readonly CardEvent[];
export type Commented = Extract<CardEvent, { kind: 'commented' }>;
export type Proven = {
  events: Events;
  provenUpTo: string;
  unclear: string | null;
  commentedLater: readonly Commented[];
};
// Tries of one role in one round, whose last report counts.
type WrittenStep = { name: HandoffName; firstCommit: string; commit: string };

const NOT_ACCEPTED = 'nothing shows that its report was accepted';

// `start` is what stood before the first report.
export function walkReports(reports: BranchReports, whyByReports: string, start: readonly BuiltAsEvent[]): Proven {
  const written = stepsIn(reports.all());
  const events: CardEvent[] = [...start];
  const commentedLater: Commented[] = []; // the branch doesn't show them
  let provenUpTo = reports.base;
  for (const [index, step] of written.entries()) {
    const found = foundStep(step, written[index + 1], { events, provenUpTo }, reports);
    if ('refused' in found) {
      return { events, provenUpTo, unclear: `${whyByReports}. ${aboutStep(step.name, found).refused}`, commentedLater };
    }
    events.push(...found);
    provenUpTo = step.commit;
  }
  return { events, provenUpTo, unclear: `${whyByReports}, and the branch has no report`, commentedLater };
}

function stepsIn(all: ReturnType<BranchReports['all']>): WrittenStep[] {
  const steps: WrittenStep[] = [];
  for (const { name, commit } of all) {
    const last = steps.at(-1);
    if (last !== undefined && isSameRound(last.name, name)) steps[steps.length - 1] = { ...last, name, commit };
    else steps.push({ name, firstCommit: commit, commit });
  }
  return steps;
}

function isSameRound(one: Worker, other: HandoffName): boolean {
  return one.role === other.role && one.task === other.task && one.round === other.round;
}

// temper starts the next step only after it accepted a report, so only a later step shows that it did.
function foundStep(
  { name }: WrittenStep,
  later: WrittenStep | undefined,
  { events, provenUpTo }: Pick<Proven, 'events' | 'provenUpTo'>,
  reports: BranchReports,
): CardEvent[] | Refusal {
  if (later === undefined) return { refused: NOT_ACCEPTED };
  const { ownSteps, step } = afterOwnSteps(events, reports);
  if (step.kind !== 'run' || !isSameRound(step, name)) {
    return { refused: 'its report is not the one that comes next' };
  }
  const endCommit = later.firstCommit;
  const handoff = reportAt(name, endCommit, reports);
  if ('refused' in handoff) return handoff;
  const startCommit = step.soFar?.startCommit ?? provenUpTo;
  const found = [...ownSteps, foundEvent(step, { handoff, startCommit, endCommit })];
  return isLook(later.name, [...events, ...found], reports) ? { refused: NOT_ACCEPTED } : found;
}

function foundEvent(step: RoleStep, { handoff, startCommit, endCommit }: FoundReport): CardEvent {
  const { soFar, model, reason, note } = step;
  if (handoff.kind === 'question') {
    const sessions = [...(soFar?.sessions ?? []), handoff.sessionId];
    return { kind: 'asked', handoff, soFar: { startCommit, sessions, failedTries: [], model, reason }, endCommit };
  }
  const kind = endsAsAnswer(note) ? 'answered' : 'round';
  return { kind, handoff, startCommit, endCommit };
}

// temper had not accepted the report before a look, so the look is not the step that comes next.
function isLook(name: HandoffName, before: Events, reports: BranchReports): boolean {
  if (name.role !== 'architect' || name.task !== 'card') return false;
  const { step } = afterOwnSteps(before, reports);
  return step.kind !== 'run' || !isSameRound(step, name);
}

function afterOwnSteps(events: Events, reports: BranchReports): { ownSteps: CardEvent[]; step: Step } {
  const ownSteps: CardEvent[] = [];
  for (;;) {
    const step = nextStep(progressOf([...events, ...ownSteps], reports));
    if (step.kind === 'merge-base') ownSteps.push({ kind: 'base-merged' });
    else if (step.kind === 'clear-scratch') ownSteps.push({ kind: 'scratch-cleared' });
    else return { ownSteps, step };
  }
}
