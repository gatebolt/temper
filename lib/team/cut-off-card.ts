import type { Card } from '../board.ts';
import type { Ctx, CycleOptions, Memo } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import type { Build } from './build.ts';
import { buildOfStopped } from './card-build.ts';
import { savedStory } from './card-ticket.ts';
import type { CardNames, CardWorktree, Restored } from './card-types.ts';
import { close, leaveWorktree, needsWhenCutOff } from './closing.ts';
import { planPath } from './core/card-files.ts';
import type { Progress } from './core/decisions/history.ts';
import { nextStepIfKnown } from './core/decisions/next-step.ts';
import { atLineStart, workerInWords } from './core/parties.ts';
import { readAcceptedPlan, type Plan, type PlanTask } from './core/plan.ts';
import type { Now } from './core/ticket/progress.ts';
import { storyOfRole, whereRoleWorks } from './core/ticket/split-story.ts';
import { missingSteps, roleEnded, temperStopped, type RoleEnd } from './core/ticket/story-changes.ts';
import { newStory, type CardStory, type Link } from './core/ticket/story.ts';
import { withTestRuns, type SessionTestRuns } from './core/ticket/test-runs.ts';
import type { TaskRef } from './core/types.ts';
import { keepLog } from './local-files.ts';
import type { OnBase } from './on-base.ts';
import { readRepoSettings } from './repo-settings.ts';
import { workerOf } from './round.ts';
import { sessionFiles } from './session-files.ts';
import { redactedAll } from './session-result.ts';
import { sessionTestRuns, tasksOfRole } from './session-test-runs.ts';

// What tells its test runs from its other commands.
type KnownOfRole = { worktree: string; gates: readonly string[]; tasks: readonly PlanTask[] };
type RoleAtWork = Extract<Now, { kind: 'role' }>;

const CUT_OFF = 'was cut off, as temper stopped';

// Through the closing of every other stop. What fails in it is done again at the next poll, from the card.
export async function blockCutOffCard(
  o: CycleOptions,
  m: Memo,
  ctx: Ctx,
  card: Card,
  { stopped, wasAt, whyFilesNotCommitted, refusedByKaneo }: Extract<Restored, { stopped: unknown }>,
): Promise<void> {
  const { worktree, wasOnGithub, answersBefore } = stopped;
  const build = buildOfStopped(o, m, ctx, card, stopped);
  build.phase = { kind: 'closing' };
  build.backup = build.startBackup(worktree, wasOnGithub);
  build.answersBefore = answersBefore;
  build.unsaved = refusedByKaneo;
  build.atStop = { ...leaveWorktree(build), whyNotSaved: whyFilesNotCommitted };
  build.ending = { kind: 'block', needs: needsWhenCutOff(build, ctx, whoWasAtWork(build, wasAt), null) };
  await close(build, ctx);
  card.column = COLUMN.blocked;
}

function whoWasAtWork({ progress }: Pick<Build, 'progress'>, wasAt: Now): string | null {
  if (wasAt.kind === 'role') return workerAtWork(wasAt);
  return wasAt.kind === 'stopped' ? workerOfLastStop(progress) : null;
}

const workerAtWork = ({ worker, soFar }: RoleAtWork): string =>
  workerOf({ step: worker, failedTries: soFar.failedTries });

// PROGRESS said that the role had stopped, and temper ended before NEEDS YOU did.
function workerOfLastStop(progress: Progress): string | null {
  const last = progress.events.at(-1);
  if (last?.kind !== 'stopped' || last.soFar === null) return null;
  const step = nextStepIfKnown(progress);
  return step?.kind === 'run' ? workerInWords(step) : null;
}

// What can't be read is left out: it stops the card later, when temper goes on from it.
export function knownOfRole(
  on: OnBase,
  { slug }: CardNames,
  worktree: CardWorktree | null,
  task: TaskRef,
): KnownOfRole {
  const plan = worktree === null ? null : unlessUnread(() => planOnBranch(worktree, slug));
  const settings = unlessUnread(() => readRepoSettings(on.host, on.base, { needsQa: false }));
  return {
    worktree: worktree?.path ?? on.clone,
    gates: settings === null || 'refused' in settings ? [] : settings.gates,
    tasks: tasksOfRole(plan, task),
  };
}

function planOnBranch(worktree: CardWorktree, slug: string): Plan | null {
  const text = worktree.lastText(planPath(slug), 'HEAD');
  const plan = text === null ? null : readAcceptedPlan(text);
  return plan === null || 'refused' in plan ? null : plan;
}

function unlessUnread<T>(read: () => T): T | null {
  try {
    return read();
  } catch {
    return null;
  }
}

// Gives what the card is told of it: nothing when it has the log already, or when this machine knows nothing of the session.
export async function attachLogOfCutOffRole(
  o: CycleOptions,
  ctx: Ctx,
  card: Card,
  now: RoleAtWork,
  known: KnownOfRole,
): Promise<Partial<CardStory>> {
  const sessionId = now.soFar.sessions.at(-1);
  const story = savedStory(o, card.ticket) ?? newStory(o.now());
  const { reports } = storyOfRole(story);
  if (sessionId === undefined || hasLogOf(reports, sessionId)) return {};
  const session = { ticket: card.ticket, sessionId };
  // The test runs of a role that ended came with its report. Kaneo did not answer then, so its log is missing.
  const isReported = reports.some((report) => report.sessionId === sessionId);
  const worker = workerAtWork(now);
  const at = o.now();
  const readTestRuns = () => sessionTestRuns(o, { sessionId, from: worker, at, report: null, ...known });
  if (keepLog(o, session) === null) return isReported ? {} : withUnreadTestRuns(story, readTestRuns());
  const { links, missing } = redactedAll(await sessionFiles(o, ctx.board, card).attachLog(session), o);
  const stops = temperStopped('and the card waits for you');
  if (isReported) {
    const withLog = whereRoleWorks(story, (before) => ({
      ...withLinks(before, sessionId, links),
      steps: [...before.steps, ...missingSteps(o.now(), missing)],
    }));
    return { ...withLog, ...stops };
  }
  const roleEnd: RoleEnd = {
    at,
    worker,
    sessionId,
    end: `${atLineStart(worker)}: ${CUT_OFF}`,
    cost: 'unknown',
    report: null,
    ending: [CUT_OFF],
    links,
    missing,
    testRuns: readTestRuns(),
    next: null,
  };
  return { ...whereRoleWorks(story, (before) => roleEnded(before, roleEnd)), ...stops };
}

// Nothing when this machine has no trace of a command of the session.
function withUnreadTestRuns(story: CardStory, unread: SessionTestRuns): Partial<CardStory> {
  if (unread.problem === null) return {};
  return whereRoleWorks(story, ({ testRuns }) => ({ testRuns: withTestRuns(testRuns, unread) }));
}

function withLinks({ reports }: CardStory, sessionId: string, links: readonly Link[]): Pick<CardStory, 'reports'> {
  return {
    reports: reports.map((report) =>
      report.sessionId === sessionId ? { ...report, links: [...report.links, ...links] } : report,
    ),
  };
}

function hasLogOf(reports: CardStory['reports'], sessionId: string): boolean {
  return reports.some(({ links }) => links.some(({ name }) => name.startsWith(`${sessionId}.`)));
}
