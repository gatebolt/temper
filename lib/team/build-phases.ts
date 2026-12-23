import { assignBot, handBack } from '../watch/assignment.ts';
import { blockForUser } from '../watch/block.ts';
import { costOver } from '../watch/card-state.ts';
import type { Ctx } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import type { Backup } from './backup.ts';
import type { CardNames, CardWorktree } from './card-worktree.ts';
import { makeWorktree } from './card-worktree.ts';
import { nextStep, type Progress, type RoleStep } from './core/decisions/next-step.ts';
import { stopped, withDetails } from './core/decisions/stops.ts';
import { atLineStart, workerInWords } from './core/parties.ts';
import { keysLine } from './core/ticket/comments.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { stepAfterInWords, stepInWords, temperDid } from './core/ticket/story-changes.ts';
import { failureForTheWatcher } from './failures.ts';
import { startInstall, type Install } from './install.ts';
import { RoleNotStarted, startRole, type RoleSession } from './role-session.ts';
import { announceRole, readEndedRole, saveRole, type EndedRole, type RoleWork } from './role-steps.ts';
import { orderRound, type CardOnTeam, type Round } from './round.ts';
import { addSession, budgetOf } from './session-accounts.ts';
import { reasonOf } from './session-result.ts';
import { handToLanding, mergeProblem, worktreeProblem } from './temper-steps.ts';

export type Ending = { kind: 'block'; needs: NeedsYou } | { kind: 'leave'; column: string };
export type SavingPhase = { kind: 'saving'; role: EndedRole; ending: Ending | null };
export type RunningPhase = { kind: 'running'; round: Round; session: RoleSession };
export type Phase =
  | { kind: 'claiming' }
  | { kind: 'claimed' }
  | { kind: 'installing'; install: Install }
  | { kind: 'between'; lastAtWork: string }
  | { kind: 'ordered'; round: Round }
  | { kind: 'announced'; round: Round }
  | RunningPhase
  | SavingPhase
  | { kind: 'closing'; ending: Ending }
  | { kind: 'finished' };
type PhaseOf<K extends Phase['kind']> = Extract<Phase, { kind: K }>;

export type Build = RoleWork & {
  names: CardNames;
  installCommand: string | null;
  onTeam: CardOnTeam;
  progress: Progress;
  phase: Phase;
  worktree: CardWorktree | null;
  backup: Backup | null;
  prUrl: string | null;
  startBackup(worktree: CardWorktree): Backup;
};

const FINISHED: Phase = { kind: 'finished' };

// Does the work of the build's phase and gives the next one, or the same one while something still runs. When it
// throws, the phase stays and the same work is done again.
export async function advance(build: Build, ctx: Ctx): Promise<Phase> {
  const { phase } = build;
  switch (phase.kind) {
    case 'claiming':
      return moveToInProgress(build, ctx);
    case 'claimed':
      return prepareWorktree(build, ctx);
    case 'installing':
      return lookAtInstall(build, phase);
    case 'between':
      return takeNextStep(build, ctx, phase);
    case 'ordered':
      return announce(build, phase);
    case 'announced':
      return start(build, ctx, phase);
    case 'running':
      return lookAtRole(build, ctx, phase);
    case 'saving':
      return save(build, ctx, phase);
    case 'closing':
      return close(build, ctx, phase.ending);
    case 'finished':
      return phase;
  }
}

export function blocked(needs: NeedsYou): Phase {
  return { kind: 'closing', ending: { kind: 'block', needs } };
}

export function endRole(build: Build, ctx: Ctx, { round, session }: RunningPhase, ending: Ending | null): Phase {
  const ended = session.poll();
  if (ended.state === 'running') throw new Error(`${workerInWords(round.step)} is still at work`);
  const team = { card: build.onTeam, plan: build.progress.plan, worktree: worktreeOf(build), repo: ctx.host.repo };
  return { kind: 'saving', role: readEndedRole(build, team, round, ended), ending };
}

export async function save(
  build: Build,
  ctx: Ctx,
  { role, ending }: SavingPhase,
  { isLastChance } = { isLastChance: false },
): Promise<Phase> {
  const after = ending === null && role.accepted !== null ? progressAfter(build.progress, role) : null;
  const next = after && stepInWords(nextStep(after));
  const refusedFiles = await saveRole(build, ctx, role, { next, isLastChance });
  if (ending !== null) return { kind: 'closing', ending };
  const needs = role.problem ?? refusedFiles;
  if (needs !== null) return blocked(needs);
  build.progress = after ?? build.progress;
  build.onTeam = { ...build.onTeam, designFiles: role.designFiles ?? build.onTeam.designFiles };
  return { kind: 'between', lastAtWork: workerInWords(role.round.step) };
}

async function moveToInProgress({ o, card }: Build, ctx: Ctx): Promise<Phase> {
  await ctx.board.moveCard(card.id, COLUMN.inProgress, 'Claimed: the team is building it');
  // Until the board is read again.
  ctx.cards = ctx.cards.map((other) => (other.id === card.id ? { ...other, column: COLUMN.inProgress } : other));
  await assignBot(o, ctx, card);
  return { kind: 'claimed' };
}

async function prepareWorktree(build: Build, ctx: Ctx): Promise<Phase> {
  const { o, card, ticket, installCommand } = build;
  const now = installCommand === null ? 'temper is getting the card ready' : 'temper is installing the packages';
  await ticket.write({ now, next: 'the Architect' });
  build.worktree = makeWorktree(ctx, build.names);
  build.backup = build.startBackup(build.worktree);
  if (installCommand === null) return { kind: 'between', lastAtWork: 'the checkout' };
  const order = { ticket: card.ticket, command: installCommand, worktree: build.worktree.path };
  return { kind: 'installing', install: startInstall(o, order) };
}

async function lookAtInstall({ o, ticket, branch }: Build, phase: PhaseOf<'installing'>): Promise<Phase> {
  const state = phase.install.poll();
  if (state === 'running') return phase;
  if (state.failed !== null) return blocked(stopped(withDetails('The install failed', [state.failed]), branch));
  await ticket.write(temperDid(ticket.story(), o.now(), 'temper installed the packages', 'the Architect'));
  return { kind: 'between', lastAtWork: 'the install' };
}

async function takeNextStep(build: Build, ctx: Ctx, { lastAtWork }: PhaseOf<'between'>): Promise<Phase> {
  const { o, card, branch, progress, ticket, onTeam } = build;
  const worktree = worktreeOf(build);
  const problem = worktreeProblem(worktree, lastAtWork);
  if (problem !== null) return blocked(stopped(problem, branch));
  const step = nextStep(progress);
  switch (step.kind) {
    case 'run':
      return orderRole(build, step);
    case 'merge-base': {
      const conflict = mergeProblem(worktree, onTeam.base);
      if (conflict !== null) return blocked(stopped(conflict, branch));
      const did = `temper merged ${onTeam.base} into the branch`;
      return finishOwnStep(build, { ...progress, baseMerged: true }, did);
    }
    case 'clear-scratch':
      worktree.clearScratch();
      return finishOwnStep(build, { ...progress, scratchCleared: true }, 'temper took .scratch/ out of the branch');
    case 'land':
      await handToLanding(o, ctx, { card, worktree, ticket, rounds: progress.rounds });
      return FINISHED;
  }
}

function orderRole({ o, card, branch, onTeam, ...build }: Build, step: RoleStep): Phase {
  const cost = costOver(o, budgetOf(o, card));
  if (cost !== null) return blocked(stopped(`The card has reached its cost limit: ${cost}.`, branch));
  return { kind: 'ordered', round: orderRound(onTeam, step, worktreeOf(build)) };
}

async function finishOwnStep(build: Build, progress: Progress, did: string): Promise<Phase> {
  const { o, ticket } = build;
  await ticket.write(temperDid(ticket.story(), o.now(), did, stepInWords(nextStep(progress))));
  build.progress = progress;
  return { kind: 'between', lastAtWork: "temper's own step" };
}

async function announce(build: Build, { round }: PhaseOf<'ordered'>): Promise<Phase> {
  const refused = await announceRole(build, round, stepAfterInWords(build.progress, round.step));
  return refused === null ? { kind: 'announced', round } : blocked(refused);
}

async function start(build: Build, ctx: Ctx, { round }: PhaseOf<'announced'>): Promise<Phase> {
  const { o, m, card } = build;
  addSession(o, card, round.order.invocation.sessionId);
  const team = { options: o, safetyNetDir: m.safetyNet as string, clone: ctx.clone, projectId: ctx.projectId };
  try {
    return { kind: 'running', round, session: await startRole(team, round.order) };
  } catch (err) {
    if (!(err instanceof RoleNotStarted) || failureForTheWatcher(err) !== null) throw err;
    return tellNotStarted(build, round, err);
  }
}

async function tellNotStarted({ o, ticket, branch }: Build, { step }: Round, err: RoleNotStarted): Promise<Phase> {
  const worker = workerInWords(step);
  const reason = reasonOf(err, o);
  const ending = [`it could not be started: ${reason}`, keysLine(err.keys)];
  const report = { at: o.now(), from: worker, text: null, ending, links: [] };
  await ticket.hideRole();
  await ticket.write({ reports: [...ticket.story().reports, report] });
  return blocked(stopped(withDetails(`${atLineStart(worker)} could not be started`, [reason]), branch));
}

async function lookAtRole(build: Build, ctx: Ctx, phase: RunningPhase): Promise<Phase> {
  const { o, ticket, prUrl } = build;
  if (phase.session.poll().state === 'ended') return endRole(build, ctx, phase, null);
  await o.keys.maybeSwapSessionKey(phase.round.order.invocation.sessionId);
  if (ticket.story().prUrl !== prUrl) await ticket.write({ prUrl });
  return phase;
}

async function close({ o, card, ticket }: Build, ctx: Ctx, ending: Ending): Promise<Phase> {
  await ticket.hideRole();
  if (ending.kind === 'block') {
    await ticket.writeLast('temper has stopped, and the card waits for you');
    await blockForUser(o, ctx, card, ending.needs);
  } else {
    await ticket.writeLast(`temper has stopped, as the card was moved to ${ending.column}`);
    await handBack(o, ctx, card);
  }
  return FINISHED;
}

function progressAfter(progress: Progress, { accepted, plan }: EndedRole): Progress {
  if (accepted === null) return progress;
  return { ...progress, plan: plan ?? progress.plan, rounds: [...progress.rounds, accepted] };
}

function worktreeOf({ worktree }: Pick<Build, 'worktree'>): CardWorktree {
  if (worktree === null) throw new Error('the card has no worktree yet');
  return worktree;
}
