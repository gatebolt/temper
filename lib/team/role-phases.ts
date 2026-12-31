import { isOutOfFiles } from '../session.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { questionToBase } from './base-question.ts';
import {
  betweenSteps,
  blocked,
  worktreeOf,
  type Advance,
  type Build,
  type Ending,
  type Phase,
  type PhaseOf,
} from './build.ts';
import type { CardEvent } from './core/decisions/history.ts';
import { nextStep } from './core/decisions/next-step.ts';
import { pieceOfWork } from './core/decisions/piece-of-work.ts';
import { stopped, withDetails } from './core/decisions/stops.ts';
import { endsAsAnswer } from './core/roles/answer.ts';
import { newCardIn, type NewCard } from './core/roles/architect.ts';
import { atLineStart, secondTryInWords } from './core/parties.ts';
import type { TemperDid } from './core/ticket/investigations.ts';
import { subTicketOfRole, whereRoleWorks } from './core/ticket/split-story.ts';
import { looksAtBase } from './core/ticket/pull-request-story.ts';
import {
  atWork,
  cannotLookYet,
  couldNotLookAt,
  roleNotStarted,
  savingHistory,
  turnAfterInWords,
  turnInWords,
} from './core/ticket/story-changes.ts';
import type { CardStory } from './core/ticket/story.ts';
import { failureForTheWatcher } from './failures.ts';
import { asItEnded, lookAtMemory, nextAfter, NOTHING_SEEN, wasStoppedAsFull, type MemoryStep } from './full-memory.ts';
import { nearlyFull, tellGoesOn } from './memory-on-card.ts';
import { placeOnCard } from './progress-on-card.ts';
import { replyAfterRole } from './pull-request-replies.ts';
import {
  lookBeside,
  lookOfEndedRole,
  NO_LOOK,
  stopLook,
  whatHindersLooks,
  withWhatTemperDid,
  type Look,
} from './quiet-look.ts';
import { RoleNotStarted, startRole } from './role-session.ts';
import { announceRole, saveRole, settleEndedRole, type EndedRole, type StepOnCard } from './role-steps.ts';
import { soFarOf, whyTriedAgain, workerOf } from './round.ts';
import { saveOldestLook } from './saved-looks.ts';
import { addSession } from './session-accounts.ts';
import { reasonOf, redacted } from './session-result.ts';
import { readWhatUserSaid } from './understand-run.ts';

type AfterRole = { onCard: StepOnCard; advance: Advance };

export async function announce(build: Build, { round }: PhaseOf<'ordered'>): Promise<Advance> {
  const next = turnAfterInWords(build.progress, round.step);
  const place = placeOnCard(build, {
    progress: build.progress,
    now: { kind: 'role', worker: round.step, soFar: soFarOf(round) },
    because: whyTriedAgain(round),
    next,
  });
  const subTicket = pieceOfWork(build.progress, round.step)?.ticket ?? null;
  const refused = await announceRole(build, round, { next, place, subTicket });
  return refused === null ? { phase: { kind: 'announced', round } } : blocked(refused);
}

export async function start(build: Build, ctx: Ctx, { round }: PhaseOf<'announced'>): Promise<Advance> {
  const { o, m, card, branch } = build;
  await readWhatUserSaid(build, ctx);
  addSession(o, card, round.order.invocation.sessionId);
  const team = { options: o, safetyNetDir: m.safetyNet as string, clone: ctx.clone, projectId: ctx.projectId };
  try {
    const session = await startRole(team, round.order);
    o.post(`${card.ticket} watch: role started — ${workerOf(round)}, on ${round.step.model}`);
    return {
      phase: { kind: 'running', round, session, full: null },
      changes: { atWork: session, openRound: round, look: NO_LOOK, seenMemory: NOTHING_SEEN },
    };
  } catch (err) {
    if (!(err instanceof RoleNotStarted) || failureForTheWatcher(err) !== null) throw err;
    const reason = reasonOf(err, o);
    const happened = withDetails(`${atLineStart(workerOf(round))} could not be started`, [reason]);
    const what = `could not be started: ${reason}`;
    const phase = { kind: 'not-started', round, what, keys: err.keys, at: o.now() } as const;
    if (isOutOfFiles(err.cause) && round.failedTries.length === 0) {
      return { phase: { ...phase, tryAgain: { how: 'not-started', why: reason } } };
    }
    return { phase, changes: { ending: { kind: 'block', needs: stopped(happened, branch) } } };
  }
}

export async function tellNotStarted({ ticket, ending }: Build, phase: PhaseOf<'not-started'>): Promise<Advance> {
  const { round, tryAgain } = phase;
  const failed = ending === null ? tryAgain : undefined;
  const next = failed === undefined ? null : secondTryInWords(round.step);
  const notStarted = { ...phase, worker: workerOf(round), next };
  await ticket.write(whereRoleWorks(ticket.story(), (before) => roleNotStarted(before, notStarted)));
  return { phase: failed === undefined ? { kind: 'closing' } : { kind: 'trying-again', round, failed } };
}

export async function lookAtRole(build: Build, ctx: Ctx, phase: PhaseOf<'running'>): Promise<Advance> {
  const { o, ticket, prUrl } = build;
  const { round, session } = phase;
  const now = session.poll();
  // temper is about to stop, and that stop then says why the card stopped.
  if (now.state === 'ended' && now.stoppedByWatcher) return { phase };
  if (now.state === 'ended') {
    // Again, as the user can write while the Tech lead works, and the report can quote that.
    await readWhatUserSaid(build, ctx);
    await stopLook(build.look);
    return endRole(build, ctx, phase);
  }
  const memory = lookAtMemory(build, phase);
  if (memory !== null) return actOnFullMemory(build, ctx, phase, memory);
  // Before anything is asked of Kaneo: a role that is stuck is stopped although Kaneo is down.
  const { look, ended } = await lookBeside(build, ctx, phase);
  const isTemperStopping = o.signal?.aborted === true;
  const stuckBecause = isTemperStopping ? null : (ended?.stopBecause ?? null);
  if (stuckBecause !== null) return endStuckRole(build, ctx, phase, { look, stuckBecause });
  if (look !== build.look) return { phase, changes: { look } };
  // No look lasts long enough for its key to be due.
  await o.keys.maybeSwapSessionKey(session.order.invocation.sessionId);
  // A start that had to wait took both of these off the ticket.
  await ticket.showRole(round.step.role, subTicketOfRole(ticket.story()));
  const worker = workerOf(round);
  const { sessionId } = round.order.invocation;
  const inSession = { at: o.now(), worker, sessionId, context: now.context, limit: o.limits.contextTokens };
  const warning = whereRoleWorks(ticket.story(), (before) => nearlyFull(before, inSession));
  await ticket.tryToWrite({ ...roleInWords(build, worker), ...warning, prUrl });
  if (look.unsaved.length === 0) return { phase };
  return { phase, changes: { look: await saveOldestLook(build, ctx, { isLastChance: false }) } };
}

function roleInWords(build: Build, worker: string): Pick<CardStory, 'now'> {
  const hindrance = whatHindersLooks(build);
  if (hindrance === null) return atWork(worker);
  const { trouble, errorText } = hindrance;
  if (trouble.kind === 'wait') return cannotLookYet(worker, trouble, errorText);
  return couldNotLookAt(worker, trouble.why, errorText);
}

async function actOnFullMemory(
  build: Build,
  ctx: Ctx,
  phase: PhaseOf<'running'>,
  { full, seen }: MemoryStep,
): Promise<Advance> {
  if (full.did === 'carry-on') {
    await tellGoesOn(build, phase.round, full);
    return { phase, changes: { seenMemory: seen } };
  }
  // Before the stop, as only a role that still runs is looked at again after a failure.
  await readWhatUserSaid(build, ctx);
  // First, as the ending after an error must still know why the role was stopped.
  const stopping = { ...phase, full };
  build.phase = stopping;
  await Promise.all([phase.session.stop(), stopLook(build.look)]);
  return endRole(build, ctx, stopping);
}

async function endStuckRole(
  build: Build,
  ctx: Ctx,
  phase: PhaseOf<'running'>,
  { look, stuckBecause }: { look: Look; stuckBecause: string },
): Promise<Advance> {
  // First, as a stop that fails must not settle and count the look again.
  build.look = look;
  await phase.session.stop();
  return endRole(build, ctx, phase, stuckBecause);
}

// The role and its look must have ended.
export function endRole(
  build: Build,
  ctx: Ctx,
  phase: PhaseOf<'running'>,
  stuckBecause: string | null = null,
): Advance {
  const { round, session, full } = phase;
  const end = session.poll();
  if (end.state === 'running') throw new Error(`${workerOf(round)} is still at work`);
  const { onTeam: card, progress, waitsInARow, seenMemory } = build;
  const seen = { stuckBecause, full, compactionsSeen: seenMemory.compactions };
  const team = { card, progress, worktree: worktreeOf(build), repo: ctx.host.repo, waitsInARow, ...seen };
  const ended = full === null ? end : asItEnded(build.o, team, round, end);
  const role = settleEndedRole(build, team, round, ended);
  const ending: Ending | null = build.ending ?? (role.problem === null ? null : { kind: 'block', needs: role.problem });
  if (build.ending === null) holdOtherCards(build, ctx, role);
  const changes = afterReport(build, role);
  // The build itself gets these events only once this advance is entered.
  if (changes?.progress !== undefined) replyAfterRole(build, changes.progress.events);
  const waits = { waitsInARow: role.result.kind === 'unavailable' ? waitsInARow + 1 : 0 };
  const look = lookAfterRole(build, ctx, phase, role, stuckBecause);
  return { phase: { kind: 'ended', role }, changes: { ending, ...waits, ...changes, look } };
}

function lookAfterRole(
  build: Build,
  ctx: Ctx,
  phase: PhaseOf<'running'>,
  role: EndedRole,
  stuckBecause: string | null,
): Look {
  const look = lookOfEndedRole(build, ctx, phase);
  const wasLooking = build.look.running !== null;
  if (stuckBecause === null && (phase.full === null || !wasLooking)) return look;
  return withWhatTemperDid(look, whatTemperDid(role));
}

function whatTemperDid({ ended, tryAgain, round, full }: EndedRole): TemperDid {
  if (!ended.stoppedByWatcher) return 'role-had-ended';
  if (wasStoppedAsFull(full)) return nextAfter(full) === null ? 'stopped-card' : 'memory-was-full';
  if (tryAgain !== null) return 'tries-again';
  return round.failedTries.length > 0 ? 'gives-up' : 'stopped-card';
}

// Each of them would be Blocked for the same reason.
function holdOtherCards({ m, card }: Build, { projectId }: Ctx, { result }: EndedRole): void {
  if (result.kind !== 'unavailable') return;
  const { kind: why } = result.why;
  if (why !== 'login' && why !== 'billing') return;
  m.claudeHold = { cardId: card.id, projectId, ticket: card.ticket, why };
}

// Before the history is saved, so that whatever stops the card then, what the role reported still counts.
function afterReport({ o, onTeam, progress }: Build, role: EndedRole): Advance['changes'] {
  const event = eventOf(role);
  if (event === null) return role.isWorkSaved ? { isWorkSaved: true } : {};
  const wanted = role.accepted === null ? null : newCardIn(role.accepted.handoff);
  return {
    progress: { plan: role.plan ?? progress.plan, events: [...progress.events, event] },
    onTeam: { ...onTeam, designFiles: role.designFiles ?? onTeam.designFiles },
    openRound: null,
    isWorkSaved: false,
    newCard: wanted === null ? null : withoutSecrets(wanted, o),
  };
}

// Null when temper did not accept the report, or could not read the worktree: the round goes on, or stops there.
function eventOf({ round, result, accepted, asked, filled }: EndedRole): CardEvent | null {
  if (filled !== null) return filled;
  if (asked !== null) return { kind: 'asked', ...asked, soFar: soFarOf(round) };
  if (accepted === null) return null;
  if (failedGatesOf(result).length > 0) return { kind: 'gate-in-doubt', ...accepted };
  return { kind: endsAsAnswer(round.step.note) ? 'answered' : 'round', ...accepted };
}

export async function sayRoleEnded(build: Build, { role }: PhaseOf<'ended'>): Promise<Advance> {
  const { ticket } = build;
  await ticket.hideRole();
  const next = sameRoleAfter(build, role)?.onCard.next ?? ticket.story().next;
  await ticket.tryToWrite({ ...savingHistory(workerOf(role.round)), next });
  return { phase: { kind: 'saving', role } };
}

export async function save(
  build: Build,
  ctx: Ctx,
  { role }: PhaseOf<'saving'>,
  { isLastChance }: { isLastChance: boolean },
): Promise<Advance> {
  // In a step of its own, so that a look is not saved again when saving the role fails.
  if (build.look.unsaved.length > 0) {
    return { phase: { kind: 'saving', role }, changes: { look: await saveOldestLook(build, ctx, { isLastChance }) } };
  }
  const after = sameRoleAfter(build, role) ?? nextStepAfter(build, ctx, role);
  const onCard = after?.onCard ?? { next: null, place: {} };
  const refusedFiles = await saveRole(build, ctx, role, { ...onCard, isLastChance });
  if (after === null) return { phase: { kind: 'closing' } };
  return refusedFiles === null ? after.advance : blocked(refusedFiles);
}

function sameRoleAfter(build: Build, role: EndedRole): AfterRole | null {
  return secondTryAfter(build, role) ?? waitAfter(build, role);
}

function waitAfter({ ending, o }: Build, { round, trouble, ended }: EndedRole): AfterRole | null {
  if (ending !== null || trouble?.kind !== 'wait') return null;
  const errorText = redacted(ended.errorText, o);
  const phase = { kind: 'waiting-for-claude', round, wait: trouble, errorText, isSaved: false } as const;
  return { onCard: { next: workerOf(round), place: {} }, advance: { phase } };
}

function secondTryAfter({ ending }: Build, { round, tryAgain }: EndedRole): AfterRole | null {
  if (ending !== null || tryAgain === null) return null;
  // The announcement of the second try is what puts the failed one in PROGRESS.
  const onCard = { next: secondTryInWords(round.step), place: {} };
  return { onCard, advance: { phase: { kind: 'trying-again', round, failed: tryAgain } } };
}

function nextStepAfter(build: Build, ctx: Ctx, role: EndedRole): AfterRole | null {
  if (build.ending !== null) return null;
  const phase = phaseAfter(build, ctx, role);
  const isAskingBase = phase.kind === 'asking-base';
  const next = isAskingBase ? looksAtBase(build.onTeam.base).next : turnInWords(nextStep(build.progress));
  const place = placeOnCard(build, { progress: build.progress, now: { kind: 'temper' }, next });
  return { onCard: { next, place }, advance: { phase } };
}

function phaseAfter(build: Build, ctx: Ctx, { round, result, filled }: EndedRole): Phase {
  const lastAtWork = workerOf(round);
  if (filled?.next === 'fresh') return { kind: 'between', lastAtWork, mayHaveFiles: true };
  const { o, card, onTeam, newCard } = build;
  const failed = failedGatesOf(result);
  if (newCard !== null || failed.length === 0) return betweenSteps(build, lastAtWork);
  const question = questionToBase(o, { card, host: ctx.host, base: onTeam.base, failed });
  return { kind: 'asking-base', question, failed: failed.join(', '), lastAtWork };
}

function failedGatesOf(result: EndedRole['result']): readonly string[] {
  return result.kind === 'accepted' ? result.failedGates : [];
}

function withoutSecrets({ title, work }: NewCard, o: CycleOptions): NewCard {
  return { title: redacted(title, o), work: redacted(work, o) };
}
