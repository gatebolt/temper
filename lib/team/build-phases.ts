import type { Card } from '../board.ts';
import { assignBot } from '../watch/assignment.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { COLUMN, topOf } from '../workflow.ts';
import type { BaseQuestion } from './base-question.ts';
import { betweenSteps, blocked, worktreeOf, type Advance, type Build, type PhaseOf } from './build.ts';
import type { CardWorktree } from './card-types.ts';
import { folderInTheWay, makeWorktree } from './card-worktree.ts';
import { askUser, close, pushUnlessDone, whatIsNotOnGithub } from './closing.ts';
import { stopForBase, type BaseAnswer } from './core/decisions/base-gates.ts';
import { lookToWrite } from './core/decisions/bug-steps.ts';
import { isCommentRun, isOneRoleCard, isQaRun, needsQaFile } from './core/decisions/built-as.ts';
import { blamedOnCard, commitsOfOthers, type CardEvent, type Progress } from './core/decisions/history.ts';
import { nextStep, type Step } from './core/decisions/next-step.ts';
import { splitToMake, type PieceToDrop } from './core/decisions/pieces.ts';
import { talkIn } from './core/decisions/questions.ts';
import { stopped, withDetails, worktreeFolderTaken } from './core/decisions/stops.ts';
import { withLook } from './core/project/bug-card.ts';
import { awaitsUnderstanding } from './core/project/comment-ticket.ts';
import { isMainCardOf } from './core/project/made-cards.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { looksAtBase } from './core/ticket/pull-request-story.ts';
import { turnInWords } from './core/ticket/story-changes.ts';
import { dropPiece } from './drop-piece.ts';
import { keepTests, testsOfRun } from './e2e-tests.ts';
import { failureForTheWatcher } from './failures.ts';
import { startInstall } from './install.ts';
import { mainMergedIn } from './mirror-git.ts';
import { makeNewCard } from './new-card.ts';
import { onBase } from './on-base.ts';
import { endRun } from './one-role-runs.ts';
import { orderRole, orderSecondTry } from './order-role.ts';
import { ownStepDone, placeOnCard } from './progress-on-card.ts';
import { projectDesignFor } from './project-design.ts';
import { readRepoSettings } from './repo-settings.ts';
import { stopForRefusedGates } from './refused-gates.ts';
import { announce, lookAtRole, save, sayRoleEnded, start, tellNotStarted } from './role-phases.ts';
import { reasonOf, redacted, redactedAll } from './session-result.ts';
import { makeSubTickets } from './sub-tickets.ts';
import { takeUp } from './take-up.ts';
import { branchProblem, handToLanding, worktreeProblem } from './temper-steps.ts';
import { saidOnCard } from './understand-run.ts';
import { waitForClaude } from './waiting-for-claude.ts';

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
    case 'asking-base':
      return lookAtBase(build, phase);
    default:
      return advanceEndOrRole(build, ctx, phase, isLastChance);
  }
}

type RolePhase = PhaseOf<
  | 'waiting-for-claude'
  | 'trying-again'
  | 'ordered'
  | 'announced'
  | 'not-started'
  | 'running'
  | 'ended'
  | 'saving'
  | 'making-card'
  | 'making-sub-tickets'
>;

type EndPhase = PhaseOf<'handing-over' | 'ending-run' | 'closing' | 'finished'>;

async function advanceEndOrRole(
  build: Build,
  ctx: Ctx,
  phase: EndPhase | RolePhase,
  isLastChance: boolean,
): Promise<Advance> {
  switch (phase.kind) {
    case 'handing-over':
      return handOver(build, ctx);
    case 'ending-run':
      return endRun(build, ctx);
    case 'closing':
      return close(build, ctx);
    case 'finished':
      return { phase };
    default:
      return advanceRole(build, ctx, phase, isLastChance);
  }
}

async function advanceRole(build: Build, ctx: Ctx, phase: RolePhase, isLastChance: boolean): Promise<Advance> {
  switch (phase.kind) {
    case 'waiting-for-claude':
      return waitForClaude(build, phase);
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
    case 'making-sub-tickets':
      return makeSubTickets(build, ctx, phase);
  }
}

async function moveToInProgress({ o, card }: Build, ctx: Ctx): Promise<Advance> {
  // An Initiative goes there when the user says go, and not at its claim.
  if (!isOneRoleCard(card) || card.column !== COLUMN.inProgress) {
    await ctx.board.moveCard(card.id, COLUMN.inProgress, claimedInWords(card));
  }
  // The cards already read would say Ready until the next read.
  ctx.cards = ctx.cards.map((other) => (other.id === card.id ? { ...other, column: COLUMN.inProgress } : other));
  await assignBot(o, ctx, card);
  return { phase: { kind: 'claimed' }, changes: { column: COLUMN.inProgress, lastKnownColumn: COLUMN.inProgress } };
}

function claimedInWords(card: Card): string {
  if (card.type === 'qa') return 'Claimed: QA runs its tests';
  return awaitsUnderstanding(card) ? 'Claimed: the Tech lead reads the comment' : 'Claimed: the team is building it';
}

async function checkOut(build: Build, ctx: Ctx): Promise<Advance> {
  const taken = folderInTheWay(ctx, build.names);
  if (taken !== null) return blocked(worktreeFolderTaken(taken));
  const tests = await testsOfRun(build, ctx);
  if ('happened' in tests) return blocked(tests);
  const on = onBase(ctx, build.onTeam.base);
  const { o, card, names } = build;
  const inMessage = { main: ctx.main, ticket: card.ticket, redacted: (text: string) => redacted(text, o) };
  const worktree = bringsMainIn(card, ctx)
    ? makeWorktree(on, names, mainMergedIn(on, inMessage))
    : makeWorktree(on, names);
  return {
    phase: { kind: 'checked-out', isBaseNewer: false },
    changes: { ...keepTests(build, worktree, tests), worktree, backup: build.startBackup(worktree, false) },
  };
}

// The Chore that temper made as main and its project don't go together.
function bringsMainIn(card: Card, { cards }: Ctx): boolean {
  const top = topOf(card, cards);
  return top.type === 'initiative' && isMainCardOf(top.ticket, card);
}

async function prepareWorktree(build: Build, ctx: Ctx, { isBaseNewer }: PhaseOf<'checked-out'>): Promise<Advance> {
  if (isBaseNewer) return takeBaseForInstall(build);
  const settings = settingsOnBase(build, ctx);
  if ('happened' in settings) return blocked(settings);
  const { phase, changes } = await install({ ...build, ...settings });
  return { phase, changes: { ...settings, ...changes } };
}

// A lockfile, the Install line or the gates can have changed on the base.
function takeBaseForInstall(build: Build): Advance {
  const { branch, onTeam } = build;
  const { conflicts } = worktreeOf(build).mergeBase();
  if (conflicts.length > 0) {
    const what = `temper could not merge ${onTeam.base} into the branch before the install, as these files conflict`;
    return blocked(stopped(withDetails(what, conflicts), branch));
  }
  return { phase: { kind: 'checked-out', isBaseNewer: false } };
}

// So that the team works only with gates that its base has now and that it may run, and with the project's design that
// its branch has.
function settingsOnBase(build: Build, ctx: Ctx): NeedsYou | Pick<Build, 'installCommand' | 'onTeam'> {
  const { branch, onTeam, progress } = build;
  const settings = readRepoSettings(ctx.host, onTeam.base, { needsQa: needsQaFile(progress.events) });
  if ('refused' in settings) {
    return stopped(withDetails('The repo is not ready for temper', [settings.refused]), branch);
  }
  const { install: installCommand, gates } = settings;
  const projectDesign = projectDesignFor(onBase(ctx, onTeam.base), worktreeOf(build));
  return stopForRefusedGates(build, ctx, gates) ?? { installCommand, onTeam: { ...onTeam, gates, projectDesign } };
}

async function install(build: Build): Promise<Advance> {
  const { o, card, ticket, installCommand, progress } = build;
  const now = installCommand === null ? 'temper is getting the card ready' : 'temper is installing the packages';
  const next = turnInWords(nextStep(progress));
  const place = placeOnCard(build, { progress, now: { kind: 'temper' }, next });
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

async function takeNextStep(build: Build, ctx: Ctx, phase: PhaseOf<'between'>): Promise<Advance> {
  const { lastAtWork, mayHaveFiles } = phase;
  const { branch, progress } = build;
  // Before any role starts, so that its notes name the sub-tickets.
  if (splitToMake(progress.events) !== null) {
    return { phase: { kind: 'making-sub-tickets', made: [], then: phase } };
  }
  const worktree = worktreeOf(build);
  const problem =
    mayHaveFiles || isQaRun(progress.events)
      ? branchProblem(worktree, lastAtWork)
      : worktreeProblem(worktree, lastAtWork);
  if (problem !== null) return blocked(stopped(problem, branch));
  await writeLook(build, ctx);
  // Read again for each session, as the user can have answered.
  if (isCommentRun(progress.events)) {
    build.onTeam = { ...build.onTeam, said: await saidOnCard(build.o, ctx, build.card) };
  }
  return takeStep(build, ctx, worktree, nextStep(progress));
}

// Before the Investigator starts, who reads it on the card.
async function writeLook({ o, card, progress }: Build, ctx: Ctx): Promise<void> {
  const look = lookToWrite(progress.events);
  if (look === null) return;
  await ctx.board.rewriteDescription(card, (description) => withLook(description, redactedAll(look, o)));
}

async function takeStep(build: Build, ctx: Ctx, worktree: CardWorktree, step: Step): Promise<Advance> {
  switch (step.kind) {
    case 'run':
      return orderRole(build, step);
    case 'merge-base':
      return mergeNewestBase(build, ctx, worktree);
    case 'clear-scratch':
      worktree.clearScratch();
      return finishOwnStep(build, { kind: 'scratch-cleared' }, 'temper took .scratch/ out of the branch');
    case 'drop-piece':
      return dropFromBranch(build, step);
    case 'land':
      return { phase: { kind: 'handing-over' } };
    case 'end-run':
      return { phase: { kind: 'ending-run' } };
    case 'ask-user':
    case 'ask-question':
    case 'wait-for-sub-ticket':
      return blocked(askUser(step, build));
  }
}

async function dropFromBranch(build: Build, step: PieceToDrop): Promise<Advance> {
  const dropped = dropPiece(build, step);
  return 'happened' in dropped ? blocked(dropped) : finishOwnStep(build, dropped.event, dropped.did);
}

async function lookAtBase(build: Build, phase: PhaseOf<'asking-base'>): Promise<Advance> {
  const { o, ticket, branch, onTeam } = build;
  const { base } = onTeam;
  const answer = answerOf(phase.question, o);
  if (answer === 'running') {
    if (phase.question.isAtTheGates()) await ticket.tryToWrite(looksAtBase(base));
    return { phase, changes: { atWork: phase.question } };
  }
  const stop = stopForBase(answer, { base, failed: `gate failed: ${phase.failed}` });
  if (stop !== null) {
    return blocked(stop.whatToDo(withDetails('The Check found a gate that fails', [stop.reason]), branch));
  }
  const progress = blamedOnCard(build.progress);
  const did = `temper looked at ${base}, and what failed in the Check does not fail there`;
  await ticket.write(ownStepDone(build, progress, did));
  return { phase: { kind: 'between', lastAtWork: phase.lastAtWork }, changes: { progress } };
}

// What would fail at every poll, as a mirror to be repaired, is an answer too: the card then says which gate failed.
function answerOf(question: BaseQuestion, o: CycleOptions): 'running' | BaseAnswer {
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
    const settings = settingsOnBase(build, ctx);
    if ('happened' in settings) return blocked(settings);
    const event = mergeOfBase(build.progress, worktree);
    const { phase, changes } = await finishOwnStep(build, event, `temper merged ${base} into the branch`);
    return { phase, changes: { ...changes, ...settings } };
  }
  const files: [string, ...string[]] = [conflict, ...others];
  const did = `temper could not merge ${base} into the branch, as it conflicts: ${files.join(', ')}`;
  return finishOwnStep(build, { kind: 'landing-failed', failure: { reason: 'conflict', files } }, did);
}

// Asked of the branch, as the merge can have been made before temper could write it down.
function mergeOfBase({ events }: Progress, worktree: CardWorktree): CardEvent {
  const { soFar } = talkIn(events);
  if (soFar === null) return { kind: 'base-merged' };
  const known = commitsOfOthers(events, soFar.startCommit).at(-1)?.to ?? soFar.startCommit;
  const intoRound = worktree.broughtByBase(known);
  return intoRound === null ? { kind: 'base-merged' } : { kind: 'base-merged', intoRound };
}

async function finishOwnStep(build: Build, event: CardEvent, did: string): Promise<Advance> {
  const progress = { ...build.progress, events: [...build.progress.events, event] };
  await build.ticket.write(ownStepDone(build, progress, did));
  return { phase: { kind: 'between', lastAtWork: "temper's own step" }, changes: { progress } };
}

async function handOver(build: Build, ctx: Ctx): Promise<Advance> {
  const { o, m, card, ticket, onTeam, names, progress, installCommand } = build;
  const worktree = worktreeOf(build);
  worktree.clearScratch();
  // Landing pushes only once its gates pass, and tries again what GitHub did not take here.
  const lastPush = await pushUnlessDone(build, ctx);
  const notOnGithub = whatIsNotOnGithub(lastPush);
  if (notOnGithub !== null) o.noteOnce(`${card.ticket} watch: note — ${notOnGithub}`);
  const tipAtHandOver = { commit: worktree.tip() };
  const wasOnGithub = build.backup?.wasOnGithub() ?? false;
  const known = { onTeam, names, worktree, progress, tipAtHandOver, wasOnGithub, installCommand };
  const finished = { ...known, isToFix: false, isInstalled: true };
  await handToLanding(o, m, ctx, { card, ticket, prUrl: lastPush.prUrl, finished });
  return { phase: { kind: 'finished' } };
}
