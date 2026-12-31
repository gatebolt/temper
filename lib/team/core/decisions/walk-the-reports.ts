import { endsAsAnswer } from '../roles/answer.ts';
import type { PlanWithoutProof } from '../proof-line.ts';
import type { HandoffName, Refusal } from '../types.ts';
import { aboutStep, givesDesign, progressOf, reportAt, type BranchReports, type FoundReport } from './branch-texts.ts';
import { LEFT_DOCS_ONLY, routeIn } from './built-as.ts';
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
type StepWithOwn = { ownSteps: CardEvent[]; step: RoleStep };

const NOT_ACCEPTED = 'nothing shows that its report was accepted';

export function walkReports(
  reports: BranchReports,
  whyByReports: string,
  start: readonly BuiltAsEvent[],
): Proven | PlanWithoutProof {
  const written = stepsIn(reports.all());
  const events: CardEvent[] = [...start];
  const commentedLater: Commented[] = []; // the branch doesn't show them
  let provenUpTo = reports.base;
  for (const [index, step] of written.entries()) {
    const found = foundStep(step, written[index + 1], { events, provenUpTo }, reports);
    if ('tasksWithoutProof' in found) return found;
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
): CardEvent[] | PlanWithoutProof | Refusal {
  if (later === undefined) return { refused: NOT_ACCEPTED };
  const next = stepsUpTo(name, events, reports);
  if (next === null) return { refused: 'its report is not the one that comes next' };
  const { ownSteps, step } = next;
  const endCommit = later.firstCommit;
  const handoff = reportAt(name, endCommit, reports);
  // Only the plan tells what comes next, so here any report of the Architect counts as that of a look.
  if ('tasksWithoutProof' in handoff && isOfArchitectOnCard(later.name)) return { refused: NOT_ACCEPTED };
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
  return isOfArchitectOnCard(name) && stepsUpTo(name, before, reports) === null;
}

const isOfArchitectOnCard = ({ role, task }: HandoffName): boolean => role === 'architect' && task === 'card';

// temper's own steps up to the one of this report, and that one. Null: it is not the report that comes next.
function stepsUpTo(name: HandoffName, events: Events, reports: BranchReports): StepWithOwn | null {
  const next = afterOwnSteps(events, reports);
  if (isStepOf(name, next)) return next;
  // Only the design shows that the user took the label off: a look at a lost place has none.
  if (routeIn(events) !== 'docs-only' || !hasDesign(name, reports)) return null;
  const { ownSteps, step } = afterOwnSteps([...events, LEFT_DOCS_ONLY], reports);
  const left = { ownSteps: [LEFT_DOCS_ONLY, ...ownSteps], step };
  return isStepOf(name, left) ? left : null;
}

function isStepOf(name: HandoffName, next: { ownSteps: CardEvent[]; step: Step }): next is StepWithOwn {
  return next.step.kind === 'run' && isSameRound(next.step, name);
}

function hasDesign(name: HandoffName, reports: BranchReports): boolean {
  const report = reportAt(name, reports.tip, reports);
  return !('refused' in report) && report.kind === 'done' && givesDesign(report);
}

function afterOwnSteps(events: Events, reports: BranchReports): { ownSteps: CardEvent[]; step: Step } {
  const ownSteps: CardEvent[] = [];
  for (;;) {
    const step = nextStep(progressOf([...events, ...ownSteps], reports));
    if (step.kind === 'merge-base') ownSteps.push({ kind: 'base-merged' });
    else if (step.kind === 'clear-scratch') ownSteps.push({ kind: 'scratch-cleared' });
    // A later report shows that the user has spoken, though the branch doesn't have what they said.
    else if (step.kind === 'ask-user' && routeIn(events) === 'docs-only') ownSteps.push({ kind: 'retried' });
    else return { ownSteps, step };
  }
}
