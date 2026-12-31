import type { Card } from '../board.ts';
import { removeCardComposeProject } from '../docker-cleanup.ts';
import { sessionEntry } from '../time-cost.ts';
import { readGithubTokens } from '../watch/github-tokens.ts';
import { logTime } from '../watch/time-entries.ts';
import type { Ctx, CycleOptions, Memo } from '../watch/types.ts';
import type { CardTicket } from './card-ticket.ts';
import type { Attached, CardOnTeam, CardWorktree, MissingFile, SessionFiles } from './card-types.ts';
import { designPath, handoffPathFor } from './core/card-files.ts';
import { troubleWith, type Trouble } from './core/decisions/claude-trouble.ts';
import type { AcceptedRound, MemoryFull, Progress } from './core/decisions/history.ts';
import { memoryFullAgain, stopped, withDetails } from './core/decisions/stops.ts';
import { noteFileText } from './core/note.ts';
import { atLineStart } from './core/parties.ts';
import type { Plan } from './core/plan.ts';
import { screenshotsIn } from './core/roles/qa.ts';
import { researchNotesIn } from './core/roles/researcher.ts';
import { notAcceptedLine, sessionEnding } from './core/ticket/comments.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { roleWorksOn, subTicketOfRole, whereRoleWorks } from './core/ticket/split-story.ts';
import {
  missingInWords,
  missingSteps,
  resultInWords,
  roleEnded,
  roleStarts,
  roundEndInWords,
  type RoleEnd,
} from './core/ticket/story-changes.ts';
import type { CardStory } from './core/ticket/story.ts';
import type { SessionTestRuns } from './core/ticket/test-runs.ts';
import type { QuestionHandoff, SessionResult, TryAgain } from './core/types.ts';
import { verdictOn, type Verdict } from './failed-tries.ts';
import { nextAfter, wasStoppedAsFull, type FullSession } from './full-memory.ts';
import { keepLog } from './local-files.ts';
import { estimatesFor, memoryAtEnd, nearlyFull } from './memory-on-card.ts';
import { roleStartMessage } from './role-command.ts';
import type { SessionEnded } from './role-session.ts';
import { resultOfRound } from './round-result.ts';
import { soFarOf, workerOf, type Round } from './round.ts';
import { accountFor } from './session-accounts.ts';
import { isUnaccepted, reasonOf, redacted, redactedAll, whyTryAgain } from './session-result.ts';
import { sessionTestRuns, tasksOfRole } from './session-test-runs.ts';
import { saveUnfinishedWork } from './unfinished-work.ts';

export type RoleWork = {
  o: CycleOptions;
  m: Memo;
  card: Card;
  branch: string;
  ticket: CardTicket;
  files: SessionFiles;
};
export type EndedRole = {
  round: Round;
  ended: SessionEnded;
  result: SessionResult;
  log: string | null;
  report: string | null;
  testRuns: SessionTestRuns;
  accepted: AcceptedRound | null;
  asked: { handoff: QuestionHandoff; endCommit: string } | null;
  problem: NeedsYou | null;
  tryAgain: TryAgain | null;
  wasStuck: boolean;
  full: FullSession | null; // null: its memory was not full, or temper let it go on after that
  filled: MemoryFull | null; // for the card's events
  savedAt: string | null; // the commit with the unfinished work; null when the session left none
  isWorkSaved: boolean; // temper made a commit of that work
  estimates: string | null; // of the tasks in its new plan
  trouble: Trouble | null; // with Claude, and not with what the role did
  designFiles?: string[];
  plan?: Plan;
};
// `place` is empty when PROGRESS stays as it is.
export type StepOnCard = { next: string | null; place: Partial<Pick<CardStory, 'progress' | 'pieces'>> };
export type OnTeam = {
  card: CardOnTeam;
  progress: Progress;
  worktree: CardWorktree;
  repo: string;
  waitsInARow: number;
  stuckBecause: string | null; // redacted
  full: FullSession | null;
  compactionsSeen: number;
};
type EndOfRole = Pick<EndedRole, 'result' | 'full'> & { errorText: string; stuckBecause: string | null };

export async function announceRole(
  work: RoleWork,
  round: Round,
  { next, place, subTicket }: StepOnCard & { next: string; subTicket: string | null },
): Promise<NeedsYou | null> {
  const { o, ticket, files } = work;
  const { step, order } = round;
  const { sessionId, note, retryNotes } = order.invocation;
  const startMessage = roleStartMessage(order.invocation);
  const { links, missing } = redactedAll(await files.attachStartMessage({ sessionId, startMessage }), o);
  const refused = refusedFiles(missing, work.branch);
  if (refused !== null) {
    await ticket.write({ steps: [...ticket.story().steps, ...missingSteps(o.now(), missing)] });
    return refused;
  }
  const on = roleWorksOn(ticket.story(), subTicket);
  const story = { ...ticket.story(), ...on };
  await ticket.showRole(step.role, subTicketOfRole(story));
  const start = { at: o.now(), worker: workerOf(round), step, note: noteFileText(note, retryNotes) };
  const started = whereRoleWorks(story, (before) => roleStarts(before, { ...start, links, missing, next }));
  await ticket.write({ ...on, ...started, ...place });
  return null;
}

// What is done here is done once, however often the ticket has to be written again.
export function settleEndedRole(work: RoleWork, team: OnTeam, round: Round, ended: SessionEnded): EndedRole {
  const role = roleAtItsEnd(work, team, round, ended);
  const { sessionId, gates } = round.order.invocation;
  const testRuns = sessionTestRuns(work.o, {
    sessionId,
    worktree: round.order.worktree,
    from: workerOf(round),
    at: ended.endedAt,
    gates,
    tasks: tasksOfRole(team.progress.plan, round.step.task),
    report: role.report,
  });
  return { ...role, testRuns };
}

function roleAtItsEnd(work: RoleWork, team: OnTeam, round: Round, ended: SessionEnded): Omit<EndedRole, 'testRuns'> {
  const { o, m, card, branch } = work;
  const { order, startCommit } = round;
  // A token rotated while the role ran must be known before its log is redacted.
  readGithubTokens(o, m);
  const log = keepLog(o, order.invocation);
  removeCardComposeProject(card.ticket, o.env);
  const { result, ...planning } = resultOfRound(o, team.card, round, ended, team.progress, team.worktree);
  accountFor(o, card, {
    sessionId: order.invocation.sessionId,
    repo: team.repo,
    temper: m.version,
    outcome: `${workerOf(round)}: ${ended.stoppedByWatcher ? 'stopped by temper' : resultInWords(result)}`,
    ended,
  });
  const errorText = redacted(ended.errorText, o);
  // A role that ended by itself first has done what it reports.
  const stuckBecause = ended.stoppedByWatcher ? team.stuckBecause : null;
  const full = fullAtEnd(team, ended);
  const verdict = verdictAfter(work, team, round, { result, full, errorText, stuckBecause });
  const wasStuck = stuckBecause !== null;
  const notReported = { report: null, accepted: null, asked: null, estimates: null };
  const notSaved = { filled: null, savedAt: null, isWorkSaved: false };
  const role = { round, ended, result, log, wasStuck, full, ...notReported, ...notSaved, ...planning, ...verdict };
  try {
    const question = questionIn(result);
    const wasFull = wasStoppedAsFull(full);
    const saved = question !== null || wasFull ? saveUnfinishedWork(round, team.card.slug, team.worktree) : null;
    const report = team.worktree.read(handoffPathFor(order.invocation));
    if (wasFull) {
      return { ...role, report, isWorkSaved: saved !== null, ...leftByFull(round, full, team.worktree.head()) };
    }
    if (question !== null) {
      return { ...role, report, savedAt: saved, asked: { handoff: question, endCommit: team.worktree.head() } };
    }
    if (role.problem !== null || result.kind !== 'accepted' || result.handoff.kind !== 'done') {
      return { ...role, report };
    }
    const accepted = { handoff: result.handoff, startCommit, endCommit: team.worktree.head() };
    return { ...role, report, accepted, estimates: estimatesFor(work, team, planning.plan) };
  } catch (err) {
    const unread = stopped(withDetails('temper could not use the worktree', [reasonOf(err, o)]), branch);
    return { ...role, problem: role.problem ?? unread, tryAgain: null };
  }
}

function fullAtEnd({ full, compactionsSeen }: OnTeam, ended: SessionEnded): FullSession | null {
  if (full !== null) return ended.stoppedByWatcher ? full : { ...full, did: 'role-had-ended' };
  const { compactions } = ended.context;
  const newest = compactions.at(-1);
  if (newest === undefined || compactions.length <= compactionsSeen) return null;
  return { at: ended.endedAt, tokens: newest.tokensBefore, did: 'role-had-ended' };
}

function verdictAfter(
  { o, branch }: RoleWork,
  { waitsInARow }: OnTeam,
  round: Round,
  { result, full, errorText, stuckBecause }: EndOfRole,
): Pick<EndedRole, 'problem' | 'tryAgain' | 'trouble'> {
  if (wasStoppedAsFull(full)) {
    const problem = full.did === 'ask-user' ? memoryFullAgain(round.step, full.tokens, branch) : null;
    return { problem, tryAgain: null, trouble: null };
  }
  if (result.kind === 'unavailable') {
    return withoutClaude(troubleWith(result.why, { now: o.now(), triesSoFar: waitsInARow, errorText, branch }));
  }
  return { ...verdictOn(round, result, { errorText, stuckBecause }, branch), trouble: null };
}

function leftByFull(round: Round, full: FullSession, tip: string): Pick<EndedRole, 'savedAt' | 'filled'> {
  return { savedAt: tip === round.sessionStart ? null : tip, filled: fullMemoryOf(round, full, tip) };
}

// Null when the user is asked: the round then stays open.
function fullMemoryOf(round: Round, full: FullSession, tip: string): MemoryFull | null {
  const next = nextAfter(full);
  if (next === null) return null;
  const { role, task, round: number } = round.step;
  const worker = { role, task, round: number };
  return { kind: 'memory-full', worker, soFar: soFarOf(round), tip, tokens: full.tokens, next };
}

function withoutClaude(trouble: Trouble): Verdict & { trouble: Trouble } {
  return { problem: trouble.kind === 'ask-user' ? trouble.needs : null, tryAgain: null, trouble };
}

function questionIn(result: SessionResult): QuestionHandoff | null {
  return result.kind === 'accepted' && result.handoff.kind === 'question' ? result.handoff : null;
}

export async function saveRole(
  work: RoleWork,
  ctx: Ctx,
  role: EndedRole,
  { next, place, isLastChance }: StepOnCard & { isLastChance: boolean },
): Promise<NeedsYou | null> {
  const { o, m, card, branch, ticket } = work;
  const { round, ended, result, report, testRuns } = role;
  const worker = workerOf(round);
  const { sessionId } = round.order.invocation;
  const { endedAt: at, context } = ended;
  const { isWhole, links, missing } = redactedAll(await attachHistory(work, role, isLastChance), o);
  const inSession = { at, worker, sessionId, context, limit: o.limits.contextTokens };
  const roleEnd: RoleEnd = {
    at,
    worker,
    sessionId,
    end: ended.stoppedByWatcher
      ? `${atLineStart(worker)}: was stopped by temper${whyItWasStopped(role)}`
      : roundEndInWords(worker, round.step.note, redactedAll(result, o)),
    cost: ended.usage?.cost_usd ?? 'unknown',
    report,
    ending: [
      ...(isUnaccepted(result) ? [notAcceptedLine(whyTryAgain(result))] : []),
      ...sessionEnding({ ...ended, temperVersion: m.version }),
    ],
    links,
    missing,
    testRuns,
    next,
  };
  const saved = whereRoleWorks(ticket.story(), (before) => {
    const warned = { ...before, ...nearlyFull(before, inSession) };
    const withEnd = roleEnded(warned, roleEnd);
    return { ...withEnd, ...memoryAtEnd(o, role, { ...warned, ...withEnd }) };
  });
  await ticket.write({ ...saved, ...place });
  await logTime(o, m, ctx, card, ended.startedAt, ended.endedAt, sessionEntry(ended.usage));
  // Until the round is over, a later session of it may prove its work with what this one ran.
  if (isWhole && role.accepted !== null) deleteLocalCopies(work, round);
  return refusedFiles(missing, branch);
}

function whyItWasStopped({ full, wasStuck }: EndedRole): string {
  if (wasStoppedAsFull(full)) return ', as its memory was full';
  return wasStuck ? ', as it was stuck' : '';
}

async function attachHistory(
  { o, files }: RoleWork,
  { round, result, log, designFiles }: EndedRole,
  isLastChance: boolean,
): Promise<Attached & { isWhole: boolean }> {
  try {
    const { cardType, slug } = round.order.invocation;
    const projectDesign = cardType === 'project' && designFiles !== undefined ? [designPath(slug)] : [];
    const named = [...screenshotsIn(result), ...researchNotesIn(result), ...projectDesign];
    return { ...(await files.attachHistory(round.order, named)), isWhole: true };
  } catch (err) {
    if (!isLastChance) throw err;
    const name = `the history of ${workerOf(round)}`;
    const missing = [{ name, reason: reasonOf(err, o), keptAt: log, refused: false }];
    return { links: [], missing, isWhole: false };
  }
}

function deleteLocalCopies({ o, card, files }: RoleWork, { order, earlierSessions }: Round): void {
  for (const sessionId of [...earlierSessions, order.invocation.sessionId]) {
    try {
      files.deleteLocalCopies(sessionId);
    } catch (err) {
      o.post(`${card.ticket} watch: note — the files of session ${sessionId} are still on the VM: ${reasonOf(err, o)}`);
    }
  }
}

function refusedFiles(missing: readonly MissingFile[], branch: string): NeedsYou | null {
  const refused = missing.filter((file) => file.refused);
  if (refused.length === 0) return null;
  return stopped(withDetails('Kaneo refused to keep a file of the card', refused.map(missingInWords)), branch);
}
