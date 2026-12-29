import { designFilesIn } from '../design.ts';
import { readAcceptedReport } from '../handoff.ts';
import { roleAtWork } from '../parties.ts';
import { readAcceptedPlan } from '../plan.ts';
import { endsAsAnswer } from '../roles/answer.ts';
import { strayCommitProblem } from '../roles/field-checks.ts';
import type { Recorded, RecordedPlace } from '../ticket/read-progress.ts';
import type { DoneHandoff, HandoffName, PrComment, QuestionHandoff, Refusal, Role } from '../types.ts';
import {
  changedNothing,
  type CardEvent,
  type CommitRange,
  type LandingFailure,
  type MemoryFull,
  type PieceDropped,
  type Progress,
  type Worker,
} from './history.ts';
import { nextStep, type RoleStep, type Step } from './next-step.ts';
import { plansPiece } from './pieces.ts';
import { rolesThatWait, withoutOpenLook, wordOfUser } from './questions.ts';

export type BranchReports = {
  base: string; // the newest main commit in the branch
  tip: string;
  fullCommit(short: string): string | null; // null: not in the branch
  // These three give the text as it was when it was last in the branch, up to that commit.
  report(name: HandoffName, at: string): string | null;
  plan(at: string): string | null;
  design(at: string): string | null;
  all(): { name: HandoffName; commit: string }[]; // each once, where it was first added, oldest first
  filesSince(commit: string): string[]; // changed on the card since then, without main's and .scratch/
};
export type Elsewhere = { answers: ReadonlyMap<string, string>; prComments: ReadonlyMap<string, PrComment> };
export type Walk = {
  progress: Progress;
  designFiles: string[] | null;
  provenUpTo: string; // a round without a start of its own starts here
  checked: string[]; // for the card: one line for each step
  // The newest proven texts. Null when no step has given one.
  planText: string | null;
  designText: string | null;
  unclear: string | null; // temper's own words, on one line
};

type Events = readonly CardEvent[];
type Commented = Extract<CardEvent, { kind: 'commented' }>;
type Proven = { events: Events; provenUpTo: string; unclear: string | null; commentedLater: readonly Commented[] };
type FoundReport = { handoff: DoneHandoff | QuestionHandoff; startCommit: string; endCommit: string };
type RecordedRound = Extract<Recorded, { kind: 'round' | 'answered' | 'gate-in-doubt' }>;
type RecordedQuestion = Extract<Recorded, { kind: 'asked' }>;
type RecordedStop = Extract<Recorded, { kind: 'stopped' }>;
type RecordedFailure = Extract<Recorded, { kind: 'landing-failed' }>['failure'];
// Tries of one role in one round, whose last report counts.
type WrittenStep = { name: HandoffName; firstCommit: string; commit: string };

const NO_PROGRESS = 'PROGRESS was not there';
const STEPS_NOT_PROVEN = 'the branch does not prove the steps that PROGRESS names';
const NOT_ACCEPTED = 'nothing shows that its report was accepted';
const NO_CI_LOG = 'temper no longer has the log, so run the failed checks yourself';
const DELETED_COMMENT = { author: 'unknown', text: 'this comment was deleted', place: null };

// Refused: the branch has code, and no step proves any of it.
export function walkTheChain(
  recorded: RecordedPlace | null,
  reports: BranchReports,
  elsewhere: Elsewhere,
): Walk | Refusal {
  const walked =
    recorded === null ? walkReports(reports, NO_PROGRESS) : walkEvents(recorded.events, reports, elsewhere);
  return walkFrom(walked, reports);
}

// For a finished card when no code can be proven with PROGRESS, as people rebase a pull request: the reports are still in
// the branch. The comments of people are only in PROGRESS, so all of them are read once more.
export function walkOfRebased({ events }: RecordedPlace, reports: BranchReports, elsewhere: Elsewhere): Walk | Refusal {
  const commentedLater = commentedIn(events, elsewhere);
  return walkFrom({ ...walkReports(reports, STEPS_NOT_PROVEN), commentedLater }, reports);
}

function walkFrom(walked: Proven, reports: BranchReports): Walk | Refusal {
  const proven = walked.unclear === null ? walked : withAllCodeReviewed(walked, reports);
  if ('refused' in proven) return proven;
  const { events, provenUpTo, unclear } = proven;
  // The branch still has the plan and the design of a step that is done again.
  const { plan } = progressOf(walked.events, reports);
  const designedAt = newestGiver(walked.events, givesDesign);
  const plannedAt = newestGiver(walked.events, givesPlan);
  return {
    progress: { plan, events },
    designFiles: readGiven(designedAt, (at) => designAt(at, reports)),
    provenUpTo,
    checked: events.flatMap(checkedStep),
    planText: plannedAt === null ? null : reports.plan(plannedAt),
    designText: designedAt === null ? null : reports.design(designedAt),
    unclear,
  };
}

function walkEvents(recorded: readonly Recorded[], reports: BranchReports, elsewhere: Elsewhere): Proven {
  const events: CardEvent[] = [];
  for (const one of recorded) {
    const event = provenEvent(one, events, reports, elsewhere);
    if ('refused' in event) {
      const kept = withoutOpenLook(events);
      const commentedLater = commentedIn(recorded.slice(kept.length), elsewhere);
      return { events: kept, provenUpTo: newestCommit(kept, reports), unclear: event.refused, commentedLater };
    }
    events.push(event);
  }
  return { events, provenUpTo: newestCommit(events, reports), unclear: null, commentedLater: [] };
}

function provenEvent(
  recorded: Recorded,
  before: Events,
  reports: BranchReports,
  elsewhere: Elsewhere,
): CardEvent | Refusal {
  switch (recorded.kind) {
    case 'round':
    case 'answered':
    case 'gate-in-doubt':
      return provenRound(recorded, reports);
    case 'asked':
      return provenQuestion(recorded, reports);
    case 'stopped':
      return provenStop(recorded, before, reports);
    case 'user-answered':
      return wordOfUser(
        recorded.comments.flatMap((id) => {
          const text = elsewhere.answers.get(id);
          return text === undefined ? [] : [{ id, text }];
        }),
      );
    case 'commented':
      return commentedWith(recorded.comments, elsewhere);
    case 'memory-full':
      return provenMemoryFull(recorded, reports);
    case 'piece-dropped':
      return provenDrop(recorded, reports);
    case 'others-committed':
      return commitsByOthers(recorded, before, reports);
    case 'landing-failed':
      return { kind: 'landing-failed', failure: failureOf(recorded.failure, reports) };
    default:
      return recorded;
  }
}

function commentedIn(recorded: readonly Recorded[], elsewhere: Elsewhere): Commented[] {
  return recorded.flatMap((one) => (one.kind === 'commented' ? [commentedWith(one.comments, elsewhere)] : []));
}

function commentedWith(ids: readonly string[], { prComments }: Elsewhere): Commented {
  const [first, ...others] = ids.map((id) => prComments.get(id) ?? { id, ...DELETED_COMMENT });
  return { kind: 'commented', comments: [first, ...others] };
}

function provenRound(
  { kind, name, startCommit, endCommit }: RecordedRound,
  reports: BranchReports,
): CardEvent | Refusal {
  const found = reportBetween(startCommit, endCommit, name, reports);
  if ('refused' in found) return found;
  const { handoff, ...commits } = found;
  if (handoff.kind === 'done') return { kind, handoff, ...commits };
  return aboutStep(name, { refused: 'its report asks a question, so it had not finished' });
}

function provenQuestion({ name, soFar, endCommit }: RecordedQuestion, reports: BranchReports): CardEvent | Refusal {
  const found = reportBetween(soFar.startCommit, endCommit, name, reports);
  if ('refused' in found) return found;
  const { handoff, startCommit } = found;
  if (handoff.kind === 'done') return aboutStep(name, { refused: 'its report asks no question' });
  return { kind: 'asked', handoff, soFar: { ...soFar, startCommit }, endCommit: found.endCommit };
}

function provenStop({ kind, soFar }: RecordedStop, before: Events, reports: BranchReports): CardEvent | Refusal {
  if (soFar === null) return { kind, soFar };
  const startCommit = reports.fullCommit(soFar.startCommit);
  if (startCommit !== null) return { kind, soFar: { ...soFar, startCommit } };
  const step = nextStep(progressOf(before, reports));
  const who = step.kind === 'run' ? roleAtWork(step) : 'The round that stopped';
  return { refused: `${who}: ${goneCommit(soFar.startCommit)}` };
}

function provenMemoryFull(recorded: MemoryFull, { fullCommit }: BranchReports): CardEvent | Refusal {
  const { worker, soFar } = recorded;
  const [startCommit, tip] = [fullCommit(soFar.startCommit), fullCommit(recorded.tip)];
  if (startCommit === null) return aboutStep(worker, { refused: goneCommit(soFar.startCommit) });
  if (tip === null) return aboutStep(worker, { refused: goneCommit(recorded.tip) });
  return { ...recorded, soFar: { ...soFar, startCommit }, tip };
}

function provenDrop(recorded: PieceDropped, { fullCommit }: BranchReports): CardEvent | Refusal {
  const { ticket, undone } = recorded;
  if (undone === null) return recorded;
  const [from, to] = [fullCommit(undone.from), fullCommit(undone.to)];
  if (from !== null && to !== null) return { ...recorded, undone: { from, to } };
  return { refused: `What was taken out of ${ticket}: ${goneCommit(from === null ? undone.from : undone.to)}` };
}

function commitsByOthers(recorded: CommitRange, before: Events, reports: BranchReports): CardEvent {
  const from = reports.fullCommit(recorded.from) ?? newestCommit(before, reports);
  return { kind: 'others-committed', from, to: reports.fullCommit(recorded.to) ?? from };
}

function failureOf(failure: RecordedFailure, reports: BranchReports): LandingFailure {
  if (failure.reason !== 'ci-failed') return failure;
  return { ...failure, commit: reports.fullCommit(failure.commit) ?? failure.commit, log: NO_CI_LOG };
}

function reportBetween(start: string, end: string, name: HandoffName, reports: BranchReports): FoundReport | Refusal {
  const [startCommit, endCommit] = [reports.fullCommit(start), reports.fullCommit(end)];
  if (startCommit === null) return aboutStep(name, { refused: goneCommit(start) });
  if (endCommit === null) return aboutStep(name, { refused: goneCommit(end) });
  const handoff = reportAt(name, endCommit, reports);
  return 'refused' in handoff ? aboutStep(name, handoff) : { handoff, startCommit, endCommit };
}

function goneCommit(short: string): string {
  return `its commit ${short} is not in the branch`;
}

function aboutStep(step: Worker, { refused }: Refusal): Refusal {
  return { refused: `${roleAtWork(step)}: ${refused}` };
}

function reportAt(name: HandoffName, at: string, reports: BranchReports): DoneHandoff | QuestionHandoff | Refusal {
  const handoff = readFrom(reports.report(name, at), 'report', (text) => readAcceptedReport(name, text));
  if ('refused' in handoff || handoff.kind === 'question') return handoff;
  const plan = givesPlan(handoff) ? planAt(at, reports) : [];
  if ('refused' in plan) return plan;
  const design = givesDesign(handoff) ? designAt(at, reports) : [];
  return 'refused' in design ? design : handoff;
}

// Never says what the text held, as that is a role's.
function readFrom<T extends object>(
  text: string | null,
  what: string,
  read: (text: string) => T | Refusal,
): T | Refusal {
  if (text === null) return { refused: `its ${what} is not in the branch` };
  const parsed = read(text);
  return 'refused' in parsed ? { refused: `its ${what} can't be read` } : parsed;
}

const planAt = (at: string, reports: BranchReports) => readFrom(reports.plan(at), 'plan', readAcceptedPlan);
const designAt = (at: string, reports: BranchReports) => readFrom(reports.design(at), 'design', designFilesIn);

export function givesPlan({ role, fields }: DoneHandoff): boolean {
  return role === 'tech-lead' && fields.plan !== undefined;
}

export function givesDesign({ role, fields }: DoneHandoff): boolean {
  return role === 'architect' && fields.design !== undefined;
}

function progressOf(events: Events, reports: BranchReports): Progress {
  return { plan: readGiven(newestGiver(events, givesPlan), (at) => planAt(at, reports)), events };
}

export function newestGiver(events: Events, isGiver: (handoff: DoneHandoff) => boolean): string | null {
  const givers = events.flatMap((event) =>
    (event.kind === 'round' || event.kind === 'answered') && isGiver(event.handoff) ? [event.endCommit] : [],
  );
  return givers.at(-1) ?? null;
}

function readGiven<T extends object>(commit: string | null, readAt: (commit: string) => T | Refusal): T | null {
  if (commit === null) return null;
  const given = readAt(commit);
  return 'refused' in given ? null : given;
}

// A round can name its start again after its end, so a commit counts where it was first named.
function newestCommit(events: Events, { base, fullCommit }: BranchReports): string {
  const inBranch = events.flatMap(commitsOf).filter((commit) => fullCommit(commit) !== null);
  return [...new Set([base, ...inBranch])].at(-1) ?? base;
}

function endsOf(range: CommitRange | null): string[] {
  return range === null ? [] : [range.from, range.to];
}

function commitsOf(event: CardEvent): string[] {
  switch (event.kind) {
    case 'round':
    case 'answered':
    case 'gate-in-doubt':
      return [event.startCommit, event.endCommit];
    case 'asked':
      return [event.soFar.startCommit, event.endCommit];
    case 'stopped':
      return event.soFar === null ? [] : [event.soFar.startCommit];
    case 'memory-full':
      return [event.soFar.startCommit, event.tip];
    case 'piece-dropped':
      return endsOf(event.undone);
    case 'others-committed':
      return [event.from, event.to];
    case 'landing-failed':
      return event.failure.reason === 'ci-failed' ? [event.failure.commit] : [];
    default:
      return [];
  }
}

function checkedStep(event: CardEvent): string[] {
  if (!('handoff' in event)) return [];
  return [`${roleAtWork(event.handoff)}: its report and its commits are in the branch`];
}

function walkReports(reports: BranchReports, whyByReports: string): Proven {
  const written = stepsIn(reports.all());
  const events: CardEvent[] = [];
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

// Code since the last proven step that the role at work can't have written would reach the pull request unseen.
function withAllCodeReviewed(proven: Proven, reports: BranchReports): Proven | Refusal {
  const { events, provenUpTo, commentedLater } = proven;
  // People comment only on a finished card, which has more code than the steps up to here show.
  if (commentedLater.length > 0) return withNewestCodeReviewed(proven, reports);
  const files = reports.filesSince(provenUpTo);
  const mayBeOf = (role: Role) => strayCommitProblem(role, files) === null;
  const next = nextStep(progressOf(events, reports));
  if (files.length === 0 || (next.kind === 'run' && mayBeOf(next.role))) return proven;
  // It goes on from its own start, and the role that is next must not answer for its code.
  if (rolesThatWait(events).some(mayBeOf)) return { ...proven, provenUpTo: reports.tip };
  return withNewestCodeReviewed(proven, reports);
}

// The steps after it are done again, but what people asked for on the pull request is kept.
function withNewestCodeReviewed(proven: Proven, { tip }: BranchReports): Proven | Refusal {
  const { events, commentedLater } = proven;
  const builtAt = events.findLastIndex(
    (event) => event.kind === 'round' && event.handoff.role === 'engineer' && !changedNothing(event),
  );
  const built = events[builtAt];
  if (built?.kind !== 'round') {
    return { refused: 'the branch has code, but no step that built any of it can be proven' };
  }
  const commented = events.slice(builtAt + 1).filter((event) => event.kind === 'commented');
  const plans = events.slice(builtAt + 1).flatMap(planForPieces);
  const kept = [...events.slice(0, builtAt), { ...built, endCommit: tip }, ...plans, ...commented, ...commentedLater];
  return { ...proven, events: kept, provenUpTo: tip };
}

// The branch keeps the plan, so the card must stay split as that plan has it. A round, as the question before an answer
// is gone.
function planForPieces(event: CardEvent): CardEvent[] {
  return (event.kind === 'round' || event.kind === 'answered') && plansPiece(event.handoff)
    ? [{ ...event, kind: 'round' }]
    : [];
}
