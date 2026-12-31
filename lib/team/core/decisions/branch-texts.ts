import { designFilesIn } from '../design.ts';
import { readAcceptedReport } from '../handoff.ts';
import { roleAtWork } from '../parties.ts';
import { readAcceptedPlan, type Plan } from '../plan.ts';
import type { PlanWithoutProof } from '../proof-line.ts';
import type { DoneHandoff, HandoffName, QuestionHandoff, Refusal } from '../types.ts';
import type { CardEvent, CommitRange, LandingFailure, Progress, Worker } from './history.ts';

export type BranchReports = {
  base: string; // the newest commit of the base in the branch
  tip: string;
  fullCommit(short: string): string | null; // null: not in the branch
  // These three give the text as it was when it was last in the branch, up to that commit.
  report(name: HandoffName, at: string): string | null;
  plan(at: string): string | null;
  design(at: string): string | null;
  all(): { name: HandoffName; commit: string }[]; // each once, where it was first added, oldest first
  filesSince(commit: string): string[]; // changed on the card since then, without the base's and .scratch/
};
export type FoundReport = { handoff: DoneHandoff | QuestionHandoff; startCommit: string; endCommit: string };
type Events = readonly CardEvent[];

export function aboutStep(step: Worker, { refused }: Refusal): Refusal {
  return { refused: `${roleAtWork(step)}: ${refused}` };
}

export function reportAt(
  name: HandoffName,
  at: string,
  reports: BranchReports,
): DoneHandoff | QuestionHandoff | PlanWithoutProof | Refusal {
  const handoff = readFrom(reports.report(name, at), 'report', (text) => readAcceptedReport(name, text));
  if ('refused' in handoff || handoff.kind === 'question') return handoff;
  const plan = givesPlan(handoff) ? planAt(at, reports) : [];
  if ('refused' in plan) return plan;
  const design = givesDesign(handoff) ? designAt(at, reports) : [];
  return 'refused' in design ? design : handoff;
}

const notInBranch = (what: string): Refusal => ({ refused: `its ${what} is not in the branch` });
// Never says what the text held, as that is a role's.
const unreadable = (what: string): Refusal => ({ refused: `its ${what} can't be read` });

function readFrom<T extends object>(
  text: string | null,
  what: string,
  read: (text: string) => T | Refusal,
): T | Refusal {
  if (text === null) return notInBranch(what);
  const parsed = read(text);
  return 'refused' in parsed ? unreadable(what) : parsed;
}

function planAt(at: string, reports: BranchReports): Plan | PlanWithoutProof | Refusal {
  const text = reports.plan(at);
  if (text === null) return notInBranch('plan');
  const plan = readAcceptedPlan(text);
  return 'refused' in plan && !('tasksWithoutProof' in plan) ? unreadable('plan') : plan;
}

export const designAt = (at: string, reports: BranchReports) => readFrom(reports.design(at), 'design', designFilesIn);

export function givesPlan({ role, fields }: DoneHandoff): boolean {
  return role === 'tech-lead' && fields.plan !== undefined;
}

export function givesDesign({ role, fields }: DoneHandoff): boolean {
  return role === 'architect' && fields.design !== undefined;
}

export function progressOf(events: Events, reports: BranchReports): Progress {
  return { plan: readGiven<Plan>(newestGiver(events, givesPlan), (at) => planAt(at, reports)), events };
}

export function newestGiver(events: Events, isGiver: (handoff: DoneHandoff) => boolean): string | null {
  const givers = events.flatMap((event) =>
    (event.kind === 'round' || event.kind === 'answered') && isGiver(event.handoff) ? [event.endCommit] : [],
  );
  return givers.at(-1) ?? null;
}

export function readGiven<T extends object>(commit: string | null, readAt: (commit: string) => T | Refusal): T | null {
  if (commit === null) return null;
  const given = readAt(commit);
  return 'refused' in given ? null : given;
}

// A round can name its start again after its end, so a commit counts where it was first named.
export function newestCommit(events: Events, { base, fullCommit }: BranchReports): string {
  const inBranch = events.flatMap(commitsOf).filter((commit) => fullCommit(commit) !== null);
  return [...new Set([base, ...inBranch])].at(-1) ?? base;
}

function endsOf(range: CommitRange | null | undefined): string[] {
  return range == null ? [] : [range.from, range.to];
}

const failedAt = (failure: LandingFailure) => (failure.reason === 'ci-failed' ? [failure.commit] : []);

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
    case 'base-merged':
      return endsOf(event.intoRound);
    case 'others-committed':
      return [event.from, event.to];
    case 'landing-failed':
      return failedAt(event.failure);
    default:
      return [];
  }
}
