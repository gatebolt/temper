import { existsSync } from 'node:fs';
import { findTranscript } from '../transcripts.ts';
import { assignBot } from '../watch/assignment.ts';
import { costOver } from '../watch/card-state.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import { betweenSteps, blocked, worktreeOf, type Advance, type Build, type PhaseOf } from './build.ts';
import type { CardWorktree } from './card-types.ts';
import { folderInTheWay, makeWorktree } from './card-worktree.ts';
import { close, pushUnlessDone, whatIsNotOnGithub } from './closing.ts';
import { blamedOnCard, type CardEvent } from './core/decisions/history.ts';
import { nextStep, type RoleStep, type Step } from './core/decisions/next-step.ts';
import { stopForMain, type MainAnswer } from './core/decisions/main-gates.ts';
import { questionForUser, stopped, whatWasTried, withDetails, worktreeFolderTaken } from './core/decisions/stops.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { looksAtMain, turnInWords } from './core/ticket/story-changes.ts';
import { failureForTheWatcher } from './failures.ts';
import { startInstall } from './install.ts';
import type { MainQuestion } from './main-question.ts';
import { makeNewCard } from './new-card.ts';
import { ownStepDone, placeOnCard } from './progress-on-card.ts';
import { readRepoSettings } from './repo-settings.ts';
import { announce, lookAtRole, save, sayRoleEnded, start, tellNotStarted } from './role-phases.ts';
import { roleSessionFiles } from './role-command.ts';
import { orderRound, secondTry, workerOf } from './round.ts';
import { budgetOf } from './session-accounts.ts';
import { reasonOf, redactedAll } from './session-result.ts';
import { takeUp } from './take-up.ts';
import { branchProblem, handToLanding, worktreeProblem } from './temper-steps.ts';

// Does the work of the build's phase. Gives the next phase, or the same one while something still runs, and what
// changed. When it throws, the same phase's work may be done again, so each phase's work must be safe to repeat.
export async function advance(build: Build, ctx: Ctx, { isLastChance } = { isLastChance: false }): Promise<Advance> {
  const { phase } = build;
  switch (phase.kind) {
    case 'claiming':
      return moveToInProgress(build, ctx);
    case 'taking-up':
      return takeUp(build, ctx, phase);
    case 'claimed':
      return checkOut(build, ctx);
    case 'checked-out':
      return prepareWorktree(build, ctx, phase);
    case 'installing':
      return lookAtInstall(build, phase);
    case 'between':
      return takeNextStep(build, ctx, phase);
    case 'asking-main':
      return lookAtMain(build, phase);
    case 'handing-over':
      return handOver(build, ctx);
    case 'closing':
      return close(build, ctx);
    case 'finished':
      return { phase };
    default:
      return advanceRole(build, ctx, phase, isLastChance);
  }
}

type RolePhase = PhaseOf<
  'trying-again' | 'ordered' | 'announced' | 'not-started' | 'running' | 'ended' | 'saving' | 'making-card'
>;

async function advanceRole(build: Build, ctx: Ctx, phase: RolePhase, isLastChance: boolean): Promise<Advance> {
  switch (phase.kind) {
    case 'trying-again':
      return orderSecondTry(build, phase);
    case 'ordered':
      return announce(build, phase);
    case 'announced':
      return start(build, ctx, phase);
    case 'not-started':
      return tellNotStarted(build, phase);
    case 'running':
      return lookAtRole(build, ctx, phase);
    case 'ended':
      return sayRoleEnded(build, phase);
    case 'saving':
      return save(build, ctx, phase, { isLastChance });
    case 'making-card':
      return makeNewCard(build, ctx, phase);
  }
}

async function moveToInProgress({ o, card }: Build, ctx: Ctx): Promise<Advance> {
  await ctx.board.moveCard(card.id, COLUMN.inProgress, 'Claimed: the team is building it');
  // The cards already read would say Ready until the next read.
  ctx.cards = ctx.cards.map((other) => (other.id === card.id ? { ...other, column: COLUMN.inProgress } : other));
  await assignBot(o, ctx, card);
  return { phase: { kind: 'claimed' }, changes: { column: COLUMN.inProgress } };
}

async function checkOut(build: Build, ctx: Ctx): Promise<Advance> {
  const taken = folderInTheWay(ctx, build.names);
  if (taken !== null) return blocked(worktreeFolderTaken(taken));
  const worktree = makeWorktree(ctx, build.names);
  return {
    phase: { kind: 'checked-out', isMainNewer: false },
    changes: { worktree, backup: build.startBackup(worktree, false) },
  };
}

async function prepareWorktree(build: Build, ctx: Ctx, { isMainNewer }: PhaseOf<'checked-out'>): Promise<Advance> {
  return isMainNewer ? takeMainForInstall(build, ctx) : install(build);
}

// A lockfile, the Install line or the gates can have changed on main.
function takeMainForInstall(build: Build, ctx: Ctx): Advance {
  const { branch, onTeam } = build;
  const { conflicts } = worktreeOf(build).mergeBase();
  if (conflicts.length > 0) {
    const what = `temper could not merge ${onTeam.base} into the branch before the install, as these files conflict`;
    return blocked(stopped(withDetails(what, conflicts), branch));
  }
  const settings = settingsOnMain(build, ctx);
  if ('happened' in settings) return blocked(settings);
  return { phase: { kind: 'checked-out', isMainNewer: false }, changes: settings };
}

// For each merge of main, so that the team works with the gates that its branch then has.
function settingsOnMain({ branch, onTeam }: Build, ctx: Ctx): NeedsYou | Pick<Build, 'installCommand' | 'onTeam'> {
  const settings = readRepoSettings(ctx.host, ctx.main);
  if ('refused' in settings) {
    return stopped(withDetails('The repo is not ready for temper', [settings.refused]), branch);
  }
  return { installCommand: settings.install, onTeam: { ...onTeam, gates: settings.gates } };
}

async function install(build: Build): Promise<Advance> {
  const { o, card, ticket, installCommand, progress } = build;
  const now = installCommand === null ? 'temper is getting the card ready' : 'temper is installing the packages';
  const next = turnInWords(nextStep(progress));
  const place = placeOnCard(build, { events: progress.events, now: { kind: 'temper' }, next });
  await ticket.write({ now, next, ...place });
  if (installCommand === null) {
    return { phase: betweenSteps(build, 'the checkout'), changes: { isInstalled: true } };
  }
  const order = { ticket: card.ticket, command: installCommand, worktree: worktreeOf(build).path };
  const started = startInstall(o, order);
  return { phase: { kind: 'installing', install: started }, changes: { atWork: started } };
}

async function lookAtInstall(build: Build, phase: PhaseOf<'installing'>): Promise<Advance> {
  const { ticket, branch, progress } = build;
  const state = phase.install.poll();
  if (state === 'running') return { phase };
  if (state.failed !== null) return blocked(stopped(withDetails('The install failed', [state.failed]), branch));
  await ticket.write(ownStepDone(build, progress, 'temper installed the packages'));
  return { phase: betweenSteps(build, 'the install'), changes: { isInstalled: true } };
}

async function takeNextStep(build: Build, ctx: Ctx, { lastAtWork }: PhaseOf<'between'>): Promise<Advance> {
  const { branch, progress } = build;
  const worktree = worktreeOf(build);
  const problem = worktreeProblem(worktree, lastAtWork);
  if (problem !== null) return blocked(stopped(problem, branch));
  const step = nextStep(progress);
  switch (step.kind) {
    case 'run':
      return orderRole(build, step);
    case 'merge-base':
      return mergeNewestBase(build, ctx, worktree);
    case 'clear-scratch':
      worktree.clearScratch();
      return finishOwnStep(build, { kind: 'scratch-cleared' }, 'temper took .scratch/ out of the branch');
    case 'land':
      return { phase: { kind: 'handing-over' } };
    case 'ask-user':
      return askUser(build, step);
    case 'ask-question':
      return blocked(questionForUser(redactedAll(step.question, build.o)));
  }
}

async function lookAtMain(build: Build, phase: PhaseOf<'asking-main'>): Promise<Advance> {
  const { o, ticket, branch, onTeam } = build;
  const { base: main } = onTeam;
  const answer = answerOf(phase.question, o);
  if (answer === 'running') {
    if (phase.question.isAtTheGates()) await ticket.tryToWrite(looksAtMain(main));
    return { phase, changes: { atWork: phase.question } };
  }
  const stop = stopForMain(answer, { main, failed: `gate failed: ${phase.failed}` });
  if (stop !== null) {
    return blocked(stop.whatToDo(withDetails('The Check found a gate that fails', [stop.reason]), branch));
  }
  const progress = blamedOnCard(build.progress);
  const did = `temper looked at ${main}, and what failed in the Check does not fail there`;
  await ticket.write(ownStepDone(build, progress, did));
  return { phase: { kind: 'between', lastAtWork: phase.lastAtWork }, changes: { progress } };
}

// What would fail at every poll, as a mirror to be repaired, is an answer too: the card then says which gate failed.
function answerOf(question: MainQuestion, o: CycleOptions): 'running' | MainAnswer {
  try {
    return question.poll();
  } catch (err) {
    if (failureForTheWatcher(err) !== null) throw err;
    return { kind: 'could-not-run', why: reasonOf(err, o) };
  }
}

async function mergeNewestBase(build: Build, ctx: Ctx, worktree: CardWorktree): Promise<Advance> {
  const { base } = build.onTeam;
  const [conflict, ...others] = worktree.mergeBase().conflicts;
  if (conflict === undefined) {
    const settings = settingsOnMain(build, ctx);
    if ('happened' in settings) return blocked(settings);
    const { phase, changes } = await finishOwnStep(
      build,
      { kind: 'base-merged' },
      `temper merged ${base} into the branch`,
    );
    return { phase, changes: { ...changes, ...settings } };
  }
  const files: [string, ...string[]] = [conflict, ...others];
  const did = `temper could not merge ${base} into the branch, as it conflicts: ${files.join(', ')}`;
  return finishOwnStep(build, { kind: 'landing-failed', failure: { reason: 'conflict', files } }, did);
}

function askUser({ o, branch }: Build, step: Extract<Step, { kind: 'ask-user' }>): Advance {
  return blocked(whatWasTried(redactedAll(step, o), branch));
}

// Notes, decisions and answers quote reports, landing logs and file names.
function withoutSecrets(step: RoleStep, o: CycleOptions): RoleStep {
  const { note, decision, answers } = step;
  return { ...step, ...redactedAll({ note, decision, answers }, o) };
}

function orderRole(build: Build, step: RoleStep): Advance {
  const { o, branch, onTeam } = build;
  const problem = costProblem(build);
  if (problem !== null) return blocked(stopped(problem, branch));
  const ordered = withSessionsHere(withoutSecrets(step, o), o);
  return { phase: { kind: 'ordered', round: orderRound(onTeam, ordered, worktreeOf(build)) } };
}

// On another computer, or without its state folder, temper has no log of an earlier session to read proof from.
function withSessionsHere(step: RoleStep, o: CycleOptions): RoleStep {
  if (step.soFar === null) return step;
  const isHere = (id: string) =>
    findTranscript(o.home, id, o.env) !== null && existsSync(roleSessionFiles(o, id).snapshots);
  return { ...step, soFar: { ...step.soFar, sessions: step.soFar.sessions.filter(isHere) } };
}

// The files that the first try left uncommitted are the second one's to go on with.
function orderSecondTry(build: Build, { round, why }: PhaseOf<'trying-again'>): Advance {
  const worktree = worktreeOf(build);
  const problem = branchProblem(worktree, workerOf(round)) ?? costProblem(build);
  if (problem !== null) return blocked(stopped(problem, build.branch));
  return { phase: { kind: 'ordered', round: secondTry(round, why, worktree) } };
}

function costProblem({ o, card }: Build): string | null {
  const cost = costOver(o, budgetOf(o, card));
  return cost === null ? null : withDetails('The card has reached its cost limit', [cost]);
}

async function finishOwnStep(build: Build, event: CardEvent, did: string): Promise<Advance> {
  const progress = { ...build.progress, events: [...build.progress.events, event] };
  await build.ticket.write(ownStepDone(build, progress, did));
  return { phase: { kind: 'between', lastAtWork: "temper's own step" }, changes: { progress } };
}

async function handOver(build: Build, ctx: Ctx): Promise<Advance> {
  const { o, m, card, ticket, onTeam, names, progress } = build;
  const worktree = worktreeOf(build);
  worktree.clearScratch();
  // Landing pushes only once its gates pass, and tries again what GitHub did not take here.
  const lastPush = await pushUnlessDone(build, ctx);
  const notOnGithub = whatIsNotOnGithub(lastPush);
  if (notOnGithub !== null) o.noteOnce(`${card.ticket} watch: note — ${notOnGithub}`);
  const tipAtHandOver = { commit: worktree.tip() };
  const wasOnGithub = build.backup?.wasOnGithub() ?? false;
  const finished = { onTeam, names, worktree, progress, isToFix: false, tipAtHandOver, wasOnGithub };
  await handToLanding(o, m, ctx, { card, ticket, prUrl: lastPush.prUrl, finished });
  return { phase: { kind: 'finished' } };
}
