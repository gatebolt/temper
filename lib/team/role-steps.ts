import type { Card } from '../board.ts';
import { removeCardComposeProject } from '../docker-cleanup.ts';
import { sessionEntry } from '../time-cost.ts';
import { readGithubTokens } from '../watch/github-tokens.ts';
import { logTime } from '../watch/time-entries.ts';
import type { Ctx, CycleOptions, Memo } from '../watch/types.ts';
import type { CardTicket } from './card-ticket.ts';
import type { CardWorktree } from './card-worktree.ts';
import { handoffPathFor } from './core/card-files.ts';
import { ONLY_ROUND, type AcceptedRound } from './core/decisions/next-step.ts';
import { refusedTwice, stopAfter, stopped, withDetails } from './core/decisions/stops.ts';
import { noteFileText } from './core/note.ts';
import { roleAtWork } from './core/parties.ts';
import type { PlanTask } from './core/plan.ts';
import { screenshotsIn } from './core/roles/qa.ts';
import { notAcceptedLine, sessionEnding } from './core/ticket/comments.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { missingInWords, missingSteps, resultInWords, roleEnded, roleStarts } from './core/ticket/story-changes.ts';
import type { SessionResult } from './core/types.ts';
import { keepLog } from './local-files.ts';
import { roleStartMessage } from './role-command.ts';
import type { SessionEnded } from './role-session.ts';
import { resultOfRound, workerOf, type CardOnTeam, type Round } from './round.ts';
import { accountFor } from './session-accounts.ts';
import type { Attached, MissingFile, SessionFiles } from './session-files.ts';
import { reasonOf, whyTryAgain } from './session-result.ts';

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
  accepted: AcceptedRound | null;
  problem: NeedsYou | null;
  // Why the role gets a second try.
  tryAgain: string | null;
  designFiles?: string[];
  plan?: PlanTask[];
};
type OnTeam = { card: CardOnTeam; plan: readonly PlanTask[] | null; worktree: CardWorktree; repo: string };

export async function announceRole(work: RoleWork, round: Round, next: string): Promise<NeedsYou | null> {
  const { o, ticket, files } = work;
  const { step, order } = round;
  const { sessionId, note, retryNotes } = order.invocation;
  const startMessage = roleStartMessage(order.invocation);
  const { links, missing } = await files.attachStartMessage({ sessionId, startMessage });
  const refused = refusedFiles(missing, work.branch);
  if (refused !== null) {
    await ticket.write({ steps: [...ticket.story().steps, ...missingSteps(o.now(), missing)] });
    return refused;
  }
  await ticket.showRole(step.role);
  const start = { at: o.now(), worker: workerOf(round), step, note: noteFileText(note, retryNotes) };
  await ticket.write(roleStarts(ticket.story(), { ...start, links, missing, next }));
  return null;
}

// What is done here is done once, however often the ticket has to be written again.
export function settleEndedRole(work: RoleWork, team: OnTeam, round: Round, ended: SessionEnded): EndedRole {
  const { o, m, card, branch } = work;
  const { order, startCommit } = round;
  // A token rotated while the role ran must be known before its log is redacted.
  readGithubTokens(o, m);
  const log = keepLog(o, order.invocation);
  removeCardComposeProject(card.ticket, o.env);
  const { result, ...planning } = resultOfRound(o, team.card, round, ended, team.plan, team.worktree);
  accountFor(o, card, {
    sessionId: order.invocation.sessionId,
    repo: team.repo,
    temper: m.version,
    outcome: `${workerOf(round)}: ${ended.stoppedByWatcher ? 'stopped by temper' : resultInWords(result)}`,
    ended,
  });
  const role = { round, ended, result, log, ...planning, ...verdictOn(round, result, ended.errorText, branch) };
  try {
    const report = team.worktree.read(handoffPathFor(order.invocation));
    if (role.problem !== null || result.kind !== 'accepted' || result.handoff.kind !== 'done') {
      return { ...role, report, accepted: null };
    }
    return { ...role, report, accepted: { handoff: result.handoff, startCommit, endCommit: team.worktree.head() } };
  } catch (err) {
    const unread = stopped(withDetails('temper could not read the worktree', [reasonOf(err, o)]), branch);
    return { ...role, report: null, accepted: null, problem: role.problem ?? unread, tryAgain: null };
  }
}

function verdictOn(
  { step, order, failedTries }: Round,
  result: SessionResult,
  errorText: string,
  branch: string,
): Pick<EndedRole, 'problem' | 'tryAgain'> {
  const why = whyTryAgain(result);
  if (why === null) return { problem: stopAfter(step, result, errorText, branch), tryAgain: null };
  if (failedTries.length === 0) return { problem: null, tryAgain: why };
  const tries = [...failedTries, { sessionId: order.invocation.sessionId, why }];
  return { problem: refusedTwice(roleAtWork({ ...step, round: ONLY_ROUND }), tries, branch), tryAgain: null };
}

export async function saveRole(
  work: RoleWork,
  ctx: Ctx,
  role: EndedRole,
  { next, getsAnotherTry, isLastChance }: { next: string | null; getsAnotherTry: boolean; isLastChance: boolean },
): Promise<NeedsYou | null> {
  const { o, m, card, branch, ticket } = work;
  const { round, ended, result, report } = role;
  const whyNotAccepted = whyTryAgain(result);
  const { isWhole, links, missing } = await attachHistory(work, role, isLastChance);
  await ticket.write(
    roleEnded(ticket.story(), {
      at: ended.endedAt,
      worker: workerOf(round),
      cameTo: ended.stoppedByWatcher ? 'was stopped by temper' : resultInWords(result),
      cost: ended.usage?.cost_usd ?? 'unknown',
      report,
      ending: [
        ...(whyNotAccepted === null ? [] : [notAcceptedLine(whyNotAccepted)]),
        ...sessionEnding({ ...ended, temperVersion: m.version }),
      ],
      links,
      missing,
      next,
    }),
  );
  await logTime(o, m, ctx, card, ended.startedAt, ended.endedAt, sessionEntry(ended.usage));
  // The second try may prove its work with what the first one ran.
  if (isWhole && !getsAnotherTry) deleteLocalCopies(work, round);
  return refusedFiles(missing, branch);
}

async function attachHistory(
  { o, files }: RoleWork,
  { round, result, log }: EndedRole,
  isLastChance: boolean,
): Promise<Attached & { isWhole: boolean }> {
  try {
    return { ...(await files.attachHistory(round.order, screenshotsIn(result))), isWhole: true };
  } catch (err) {
    if (!isLastChance) throw err;
    const name = `the history of ${workerOf(round)}`;
    const missing = [{ name, reason: reasonOf(err, o), keptAt: log, refused: false }];
    return { links: [], missing, isWhole: false };
  }
}

function deleteLocalCopies({ o, card, files }: RoleWork, { order, failedTries }: Round): void {
  for (const { sessionId } of [...failedTries, order.invocation]) {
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
