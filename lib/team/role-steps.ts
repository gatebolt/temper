import type { Card } from '../board.ts';
import { composeProjectFor, removeComposeProject } from '../docker-cleanup.ts';
import { sessionEntry } from '../time-cost.ts';
import { readGithubTokens } from '../watch/github-tokens.ts';
import { logTime } from '../watch/time-entries.ts';
import type { Ctx, CycleOptions, Memo } from '../watch/types.ts';
import type { CardTicket } from './card-ticket.ts';
import type { CardWorktree } from './card-worktree.ts';
import { handoffPathFor } from './core/card-files.ts';
import type { AcceptedRound } from './core/decisions/next-step.ts';
import { stopAfter, stopped, withDetails } from './core/decisions/stops.ts';
import { workerInWords } from './core/parties.ts';
import type { PlanTask } from './core/plan.ts';
import { screenshotsIn } from './core/roles/qa.ts';
import { sessionEnding } from './core/ticket/comments.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { missingInWords, missingSteps, resultInWords, roleEnded, roleStarts } from './core/ticket/story-changes.ts';
import type { SessionResult } from './core/types.ts';
import { keepLog } from './local-files.ts';
import { roleStartMessage } from './role-command.ts';
import type { SessionEnded } from './role-session.ts';
import { resultOfRound, type CardOnTeam, type Round } from './round.ts';
import { accountFor } from './session-accounts.ts';
import type { Attached, MissingFile, SessionFiles } from './session-files.ts';
import { reasonOf } from './session-result.ts';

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
  designFiles?: string[];
  plan?: PlanTask[];
};
type OnTeam = { card: CardOnTeam; plan: readonly PlanTask[] | null; worktree: CardWorktree; repo: string };

export async function announceRole(work: RoleWork, { step, order }: Round, next: string): Promise<NeedsYou | null> {
  const { o, ticket, files } = work;
  const { sessionId } = order.invocation;
  const startMessage = roleStartMessage(order.invocation);
  const { links, missing } = await files.attachStartMessage({ sessionId, startMessage });
  const refused = refusedFiles(missing, work.branch);
  if (refused !== null) {
    await ticket.write({ steps: [...ticket.story().steps, ...missingSteps(o.now(), missing)] });
    return refused;
  }
  await ticket.showRole(step.role);
  await ticket.write(roleStarts(ticket.story(), { at: o.now(), step, links, missing, next }));
  return null;
}

// What is done here is done once, however often the ticket has to be written again.
export function settleEndedRole(work: RoleWork, team: OnTeam, round: Round, ended: SessionEnded): EndedRole {
  const { o, m, card, branch } = work;
  const { step, order, startCommit } = round;
  // The role may have found a token that is newer than the last cycle.
  readGithubTokens(o, m);
  const log = keepLog(o, order.invocation);
  removeComposeProject(composeProjectFor(card.ticket, 'card'), { env: o.env });
  const { result, ...planning } = resultOfRound(o, team.card, round, ended, team.plan, team.worktree);
  accountFor(o, card, {
    sessionId: order.invocation.sessionId,
    repo: team.repo,
    temper: m.version,
    outcome: `${workerInWords(step)}: ${ended.stoppedByWatcher ? 'stopped by temper' : resultInWords(result)}`,
    ended,
  });
  const role = { round, ended, result, log, ...planning, problem: stopAfter(step, result, ended.errorText, branch) };
  try {
    const report = team.worktree.read(handoffPathFor(order.invocation));
    if (role.problem !== null || result.kind !== 'accepted' || result.handoff.kind !== 'done') {
      return { ...role, report, accepted: null };
    }
    return { ...role, report, accepted: { handoff: result.handoff, startCommit, endCommit: team.worktree.head() } };
  } catch (err) {
    const unread = stopped(withDetails('temper could not read the worktree', [reasonOf(err, o)]), branch);
    return { ...role, report: null, accepted: null, problem: role.problem ?? unread };
  }
}

export async function saveRole(
  work: RoleWork,
  ctx: Ctx,
  role: EndedRole,
  { next, isLastChance }: { next: string | null; isLastChance: boolean },
): Promise<NeedsYou | null> {
  const { o, m, card, branch, ticket } = work;
  const { round, ended, result, report } = role;
  const { step, order } = round;
  const { isWhole, links, missing } = await attachHistory(work, role, isLastChance);
  await ticket.write(
    roleEnded(ticket.story(), {
      at: ended.endedAt,
      step,
      cameTo: ended.stoppedByWatcher ? 'was stopped by temper' : resultInWords(result),
      cost: ended.usage?.cost_usd ?? 'unknown',
      report,
      ending: sessionEnding({ ...ended, temperVersion: m.version }),
      links,
      missing,
      next,
    }),
  );
  await logTime(o, m, ctx, card, ended.startedAt, ended.endedAt, sessionEntry(ended.usage));
  if (isWhole) deleteLocalCopies(work, order.invocation.sessionId);
  return refusedFiles(missing, branch);
}

async function attachHistory(
  { o, files }: RoleWork,
  { round: { step, order }, result, log }: EndedRole,
  isLastChance: boolean,
): Promise<Attached & { isWhole: boolean }> {
  try {
    return { ...(await files.attachHistory(order, screenshotsIn(result))), isWhole: true };
  } catch (err) {
    if (!isLastChance) throw err;
    const name = `the history of ${workerInWords(step)}`;
    const missing = [{ name, reason: reasonOf(err, o), keptAt: log, refused: false }];
    return { links: [], missing, isWhole: false };
  }
}

function deleteLocalCopies({ o, card, files }: RoleWork, sessionId: string): void {
  try {
    files.deleteLocalCopies(sessionId);
  } catch (err) {
    o.post(`${card.ticket} watch: note — the files of session ${sessionId} are still on the VM: ${reasonOf(err, o)}`);
  }
}

function refusedFiles(missing: readonly MissingFile[], branch: string): NeedsYou | null {
  const refused = missing.filter((file) => file.refused);
  if (refused.length === 0) return null;
  return stopped(withDetails('Kaneo refused to keep a file of the card', refused.map(missingInWords)), branch);
}
