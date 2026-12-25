import type { Ctx, CycleOptions } from '../watch/types.ts';
import { blocked, worktreeOf, type Advance, type Build, type Phase, type PhaseOf } from './build.ts';
import type { CardEvent } from './core/decisions/history.ts';
import { nextStep } from './core/decisions/next-step.ts';
import { stopped, withDetails } from './core/decisions/stops.ts';
import { newCardIn, type NewCard } from './core/roles/architect.ts';
import { atLineStart, secondTryInWords } from './core/parties.ts';
import { atWork, roleNotStarted, savingHistory, turnAfterInWords, turnInWords } from './core/ticket/story-changes.ts';
import { failureForTheWatcher } from './failures.ts';
import { questionToMain } from './main-question.ts';
import { RoleNotStarted, startRole } from './role-session.ts';
import { announceRole, saveRole, settleEndedRole, type EndedRole } from './role-steps.ts';
import { soFarOf, workerOf } from './round.ts';
import { addSession } from './session-accounts.ts';
import { reasonOf, redacted } from './session-result.ts';

type AfterRole = { next: string; advance: Advance };

export async function announce(build: Build, { round }: PhaseOf<'ordered'>): Promise<Advance> {
  const refused = await announceRole(build, round, turnAfterInWords(build.progress, round.step));
  return refused === null ? { phase: { kind: 'announced', round } } : blocked(refused);
}

export async function start(build: Build, ctx: Ctx, { round }: PhaseOf<'announced'>): Promise<Advance> {
  const { o, m, card, branch } = build;
  addSession(o, card, round.order.invocation.sessionId);
  const team = { options: o, safetyNetDir: m.safetyNet as string, clone: ctx.clone, projectId: ctx.projectId };
  try {
    const session = await startRole(team, round.order);
    o.post(`${card.ticket} watch: role started — ${workerOf(round)}, on ${round.step.model}`);
    return { phase: { kind: 'running', round, session }, changes: { atWork: session, openRound: round } };
  } catch (err) {
    if (!(err instanceof RoleNotStarted) || failureForTheWatcher(err) !== null) throw err;
    const reason = reasonOf(err, o);
    const happened = withDetails(`${atLineStart(workerOf(round))} could not be started`, [reason]);
    const what = `could not be started: ${reason}`;
    const phase = { kind: 'not-started', round, what, keys: err.keys, at: o.now() } as const;
    return { phase, changes: { ending: { kind: 'block', needs: stopped(happened, branch) } } };
  }
}

export async function tellNotStarted({ ticket }: Build, phase: PhaseOf<'not-started'>): Promise<Advance> {
  await ticket.write(roleNotStarted(ticket.story(), { ...phase, worker: workerOf(phase.round) }));
  return { phase: { kind: 'closing' } };
}

export async function lookAtRole(build: Build, ctx: Ctx, phase: PhaseOf<'running'>): Promise<Advance> {
  const { o, ticket, prUrl } = build;
  const { round, session } = phase;
  if (session.poll().state === 'ended') return endRole(build, ctx, phase);
  await o.keys.maybeSwapSessionKey(round.order.invocation.sessionId);
  // A start that had to wait took both of these off the ticket.
  await ticket.showRole(round.step.role);
  await ticket.tryToWrite({ ...atWork(workerOf(round)), prUrl });
  return { phase };
}

export function endRole(build: Build, ctx: Ctx, { round, session }: PhaseOf<'running'>): Advance {
  const ended = session.poll();
  if (ended.state === 'running') throw new Error(`${workerOf(round)} is still at work`);
  const team = { card: build.onTeam, progress: build.progress, worktree: worktreeOf(build), repo: ctx.host.repo };
  const role = settleEndedRole(build, team, round, ended);
  const phase = { kind: 'ended', role } as const;
  const changes = changesAfter(build, role);
  if (build.ending !== null || role.problem === null) return { phase, changes };
  return { phase, changes: { ...changes, ending: { kind: 'block', needs: role.problem } } };
}

export async function sayRoleEnded(build: Build, { role }: PhaseOf<'ended'>): Promise<Advance> {
  const { ticket } = build;
  await ticket.hideRole();
  const next = secondTryAfter(build, role)?.next ?? ticket.story().next;
  await ticket.tryToWrite({ ...savingHistory(workerOf(role.round)), next });
  return { phase: { kind: 'saving', role } };
}

export async function save(
  build: Build,
  ctx: Ctx,
  { role }: PhaseOf<'saving'>,
  { isLastChance }: { isLastChance: boolean },
): Promise<Advance> {
  const after = secondTryAfter(build, role) ?? nextStepAfter(build, ctx, role);
  const refusedFiles = await saveRole(build, ctx, role, { next: after?.next ?? null, isLastChance });
  if (after === null) return { phase: { kind: 'closing' } };
  return refusedFiles === null ? after.advance : blocked(refusedFiles);
}

function secondTryAfter({ ending }: Build, { round, retryReason }: EndedRole): AfterRole | null {
  if (ending !== null || retryReason === null) return null;
  return { next: secondTryInWords(round.step), advance: { phase: { kind: 'trying-again', round, why: retryReason } } };
}

function nextStepAfter(build: Build, ctx: Ctx, role: EndedRole): AfterRole | null {
  if (build.ending !== null) return null;
  return { next: turnInWords(nextStep(build.progress)), advance: { phase: phaseAfter(build, ctx, role) } };
}

function phaseAfter({ o, card, onTeam, newCard }: Build, ctx: Ctx, { round, result }: EndedRole): Phase {
  const lastAtWork = workerOf(round);
  if (newCard !== null) return { kind: 'making-card', wanted: newCard, made: null, isLinked: false, lastAtWork };
  const failed = result.kind === 'accepted' ? result.failedGates : [];
  if (failed.length === 0) return { kind: 'between', lastAtWork };
  const question = questionToMain(o, { card, host: ctx.host, main: onTeam.base, failed });
  return { kind: 'asking-main', question, failed: failed.join(', '), lastAtWork };
}

function withoutSecrets({ title, work }: NewCard, o: CycleOptions): NewCard {
  return { title: redacted(title, o), work: redacted(work, o) };
}

// Also for a build that has its ending: a card that goes on later must not do the round again.
function changesAfter({ o, progress, onTeam }: Build, role: EndedRole): Advance['changes'] {
  const event = eventOf(role);
  if (event === null) return {};
  const newCard = role.accepted === null ? null : newCardIn(role.accepted.handoff);
  return {
    progress: { plan: role.plan ?? progress.plan, events: [...progress.events, event] },
    onTeam: { ...onTeam, designFiles: role.designFiles ?? onTeam.designFiles },
    newCard: newCard === null ? null : withoutSecrets(newCard, o),
    openRound: null,
  };
}

// Null when the round is not over.
function eventOf({ round, result, accepted }: EndedRole): CardEvent | null {
  if (result.kind === 'accepted' && result.handoff.kind === 'question') {
    return { kind: 'asked', handoff: result.handoff, soFar: soFarOf(round) };
  }
  if (accepted === null) return null;
  return { kind: round.step.note?.reason === 'question' ? 'answered' : 'round', ...accepted };
}
