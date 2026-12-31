import { roleAtWork } from '../parties.ts';
import type { PlanWithoutProof } from '../proof-line.ts';
import { strayCommitProblem } from '../roles/field-checks.ts';
import type { Recorded, RecordedPlace } from '../ticket/read-progress.ts';
import type { HandoffName, PrComment, Refusal, Role } from '../types.ts';
import {
  aboutStep,
  designAt,
  givesDesign,
  givesPlan,
  newestCommit,
  newestGiver,
  progressOf,
  readGiven,
  reportAt,
  type BranchReports,
  type FoundReport,
} from './branch-texts.ts';
import { builderIn, STARTED_DOCS_ONLY } from './built-as.ts';
import {
  changedNothing,
  type CardEvent,
  type CommitRange,
  type LandingFailure,
  type MemoryFull,
  type PieceDropped,
  type Progress,
} from './history.ts';
import { nextStep } from './next-step.ts';
import { plansPiece } from './pieces.ts';
import { rolesThatWait, withoutOpenLook, wordOfUser } from './questions.ts';
import { walkReports, type Commented, type Proven } from './walk-the-reports.ts';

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
type RecordedRound = Extract<Recorded, { kind: 'round' | 'answered' | 'gate-in-doubt' }>;
type RecordedQuestion = Extract<Recorded, { kind: 'asked' }>;
type MergeOfBase = Extract<CardEvent, { kind: 'base-merged' }>;
type RecordedStop = Extract<Recorded, { kind: 'stopped' }>;
type RecordedFailure = Extract<Recorded, { kind: 'landing-failed' }>['failure'];

const NO_PROGRESS = 'PROGRESS was not there';
const STEPS_NOT_PROVEN = 'the branch does not prove the steps that PROGRESS names';
const NO_CI_LOG = 'temper no longer has the log, so run the failed checks yourself';
const DELETED_COMMENT = { author: 'unknown', text: 'this comment was deleted', place: null };

// Refused: the branch has code, and no step proves any of it, or a task of an accepted plan has no proof line.
export function walkTheChain(
  { events }: RecordedPlace,
  reports: BranchReports,
  elsewhere: Elsewhere,
): Walk | PlanWithoutProof | Refusal {
  return walkFrom(walkEvents(events, reports, elsewhere), reports);
}

export function walkWithoutProgress(reports: BranchReports, start: Events): Walk | Refusal {
  // No other route begins with the Tech writer, and the user can have taken the label off since.
  const wasDocsOnly = reports.all().at(0)?.name.role === 'tech-writer';
  const startedAs = wasDocsOnly ? [STARTED_DOCS_ONLY] : start;
  return walkFrom(walkReports(reports, NO_PROGRESS, startedAs), reports);
}

// For a finished card when no code can be proven with PROGRESS, as people rebase a pull request: the reports are still in
// the branch. The comments of people are only in PROGRESS, so all of them are read once more.
export function walkOfRebased({ events }: RecordedPlace, reports: BranchReports, elsewhere: Elsewhere): Walk | Refusal {
  const commentedLater = commentedIn(events, elsewhere);
  // Only the first: the reports show whether the user took `docs-only` off later.
  const builtAs = events.filter((event) => event.kind === 'built-as').slice(0, 1);
  const start = [...builtAs, ...events.filter((event) => event.kind === 'fix-did-not-help')];
  const walked = walkReports(reports, STEPS_NOT_PROVEN, start);
  return 'refused' in walked ? walked : walkFrom({ ...walked, commentedLater }, reports);
}

function walkFrom(walked: Proven | PlanWithoutProof, reports: BranchReports): Walk | PlanWithoutProof | Refusal {
  if ('refused' in walked) return walked;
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

function walkEvents(
  recorded: readonly Recorded[],
  reports: BranchReports,
  elsewhere: Elsewhere,
): Proven | PlanWithoutProof {
  const events: CardEvent[] = [];
  for (const one of recorded) {
    const event = provenEvent(one, events, reports, elsewhere);
    if ('tasksWithoutProof' in event) return event;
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
): CardEvent | PlanWithoutProof | Refusal {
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
    case 'others-committed':
      return commitsByOthers(recorded, before, reports);
    default:
      return provenOwnEvent(recorded, reports);
  }
}

type OwnEvent = Exclude<
  Recorded,
  {
    kind:
      'round' | 'answered' | 'gate-in-doubt' | 'asked' | 'stopped' | 'user-answered' | 'commented' | 'others-committed';
  }
>;

function provenOwnEvent(recorded: OwnEvent, reports: BranchReports): CardEvent | Refusal {
  switch (recorded.kind) {
    case 'memory-full':
      return provenMemoryFull(recorded, reports);
    case 'piece-dropped':
      return provenDrop(recorded, reports);
    case 'base-merged':
      return provenMerge(recorded, reports);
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
): CardEvent | PlanWithoutProof | Refusal {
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

function provenMerge({ intoRound }: MergeOfBase, { fullCommit }: BranchReports): MergeOfBase {
  const from = intoRound === undefined ? null : fullCommit(intoRound.from);
  const to = intoRound === undefined ? null : fullCommit(intoRound.to);
  return from === null || to === null ? { kind: 'base-merged' } : { kind: 'base-merged', intoRound: { from, to } };
}

function commitsByOthers(recorded: CommitRange, before: Events, reports: BranchReports): CardEvent {
  const from = reports.fullCommit(recorded.from) ?? newestCommit(before, reports);
  return { kind: 'others-committed', from, to: reports.fullCommit(recorded.to) ?? from };
}

function failureOf(failure: RecordedFailure, reports: BranchReports): LandingFailure {
  if (failure.reason !== 'ci-failed') return failure;
  return { ...failure, commit: reports.fullCommit(failure.commit) ?? failure.commit, log: NO_CI_LOG };
}

function reportBetween(
  start: string,
  end: string,
  name: HandoffName,
  reports: BranchReports,
): FoundReport | PlanWithoutProof | Refusal {
  const [startCommit, endCommit] = [reports.fullCommit(start), reports.fullCommit(end)];
  if (startCommit === null) return aboutStep(name, { refused: goneCommit(start) });
  if (endCommit === null) return aboutStep(name, { refused: goneCommit(end) });
  const handoff = reportAt(name, endCommit, reports);
  if ('tasksWithoutProof' in handoff) return handoff;
  return 'refused' in handoff ? aboutStep(name, handoff) : { handoff, startCommit, endCommit };
}

function goneCommit(short: string): string {
  return `its commit ${short} is not in the branch`;
}

function checkedStep(event: CardEvent): string[] {
  if (!('handoff' in event)) return [];
  return [`${roleAtWork(event.handoff)}: its report and its commits are in the branch`];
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
function withNewestCodeReviewed(proven: Proven, { tip, filesSince }: BranchReports): Proven | Refusal {
  const { events, commentedLater } = proven;
  const builtAt = events.findLastIndex(
    (event, at) =>
      event.kind === 'round' && event.handoff.role === builderIn(events.slice(0, at)) && !changedNothing(event),
  );
  const built = events[builtAt];
  if (built?.kind !== 'round' || strayCommitProblem(built.handoff.role, filesSince(built.endCommit)) !== null) {
    return { refused: 'the branch has code, but no step that built any of it can be proven' };
  }
  const later = events.slice(builtAt + 1);
  const leftDocsOnly = later.filter((event) => event.kind === 'built-as');
  const commented = later.filter((event) => event.kind === 'commented');
  const plans = later.flatMap(planForPieces);
  const stretched = { ...built, endCommit: tip };
  const kept = [...events.slice(0, builtAt), stretched, ...leftDocsOnly, ...plans, ...commented, ...commentedLater];
  return { ...proven, events: kept, provenUpTo: tip };
}

// The branch keeps the plan, so the card must stay split as that plan has it. A round, as the question before an answer
// is gone.
function planForPieces(event: CardEvent): CardEvent[] {
  return (event.kind === 'round' || event.kind === 'answered') && plansPiece(event.handoff)
    ? [{ ...event, kind: 'round' }]
    : [];
}
