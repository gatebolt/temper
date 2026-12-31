import type { Board } from '../board.ts';
import { prStore } from '../prs.ts';
import { answersNow, type Answers } from '../watch/answers.ts';
import { block, leaveWithUser } from '../watch/block.ts';
import { linksOnBoard } from '../watch/card-link.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import { comparison, type BackupResult } from './backup.ts';
import type { Advance, Build, Ending, WorktreeAtStop } from './build.ts';
import type { BranchTip, CardWorktree } from './card-types.ts';
import { isCommentRun, isOneRoleRun, isQaRun } from './core/decisions/built-as.ts';
import { questionAboutComment } from './core/decisions/comment-stops.ts';
import { cutOff, stepsSoFar, whyStopped } from './core/decisions/cut-off.ts';
import { stepForUser, type StepForUser } from './core/decisions/next-step.ts';
import { pieceOfAsker } from './core/decisions/piece-of-work.ts';
import { pieceName, subTicketNeeded } from './core/decisions/piece-steps.ts';
import {
  filesNotCommitted,
  filesNotRead,
  keepBothFirst,
  notStarted,
  othersPushed,
  othersPushedAndLeftToUser,
  questionForUser,
  whatWasTried,
} from './core/decisions/stops.ts';
import type { WayOn } from './core/decisions/ways-on.ts';
import { cardWithTest } from './core/project/made-cards.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { alsoTold, temperStopped } from './core/ticket/story-changes.ts';
import { AS_NEEDS_YOU_SAYS } from './core/ticket/progress.ts';
import type { CardStory } from './core/ticket/story.ts';
import { builtOfCard } from './e2e-tests.ts';
import { onBase, projectBranchIn } from './on-base.ts';
import { placeOnCard } from './progress-on-card.ts';
import { replyAfterBlock, replyAfterMove } from './pull-request-replies.ts';
import { workerOf, type AtWork } from './round.ts';
import { reasonOf, redacted, redactedAll } from './session-result.ts';
import { savedInWords } from './stop-in-words.ts';
import { deleteLocalFiles, hold, progressAtStop } from './stopped-cards.ts';
import { saveUnfinishedWork } from './unfinished-work.ts';

const FINISHED: Advance = { phase: { kind: 'finished' } };

export function pushCommits({ o, backup, prUrl }: Build): BackupResult {
  if (backup === null) return { prUrl, isPushed: true, waiting: null, refused: null, othersPushed: false };
  try {
    return backup.run();
  } catch (err) {
    return { prUrl, isPushed: false, waiting: null, refused: reasonOf(err, o), othersPushed: false };
  }
}

// Null when the card was deleted.
export async function readColumn(build: Build, board: Board): Promise<string | null> {
  const column = await board.columnOf(build.card.id);
  build.lastKnownColumn = column ?? build.lastKnownColumn;
  return column;
}

// Without an answer from Kaneo it is where it was last seen, so that an outage does not keep commits from GitHub.
export async function isInDone(build: Build, board: Board): Promise<boolean> {
  try {
    return (await readColumn(build, board)) === COLUMN.done;
  } catch {
    const { ending } = build;
    return ending?.kind === 'leave' && ending.column === COLUMN.done;
  }
}

// In Done it only says what GitHub lacks.
export async function pushUnlessDone(build: Build, ctx: Ctx): Promise<BackupResult> {
  const { o, card, worktree, backup, onTeam } = build;
  if (worktree === null || backup === null || !(await isInDone(build, ctx.board))) return pushCommits(build);
  return pushCommits({
    ...build,
    backup: comparison(onBase(ctx, onTeam.base), card, worktree, prStore(o.paths.prs), backup.wasOnGithub()),
  });
}

export function keepEverybodysCommits(build: Build, happened: string, toPutRight?: string): NeedsYou {
  return othersPushed(happened, build.branch, folderToKeepThemIn(build), toPutRight);
}

function folderToKeepThemIn({ worktree }: Build): string | null {
  return worktree?.trustedPath() ?? null;
}

function withCommitsKept(build: Build, ctx: Ctx, needs: NeedsYou): NeedsYou {
  switch (needs.wayOn) {
    case 'answer':
      return keepBothFirst(needs, build.branch, folderToKeepThemIn(build));
    case 'ready':
    case 'sub-ticket':
      return keepEverybodysCommits(build, needs.happened, needs.toPutRight);
    case 'none': {
      const projectBranch = projectBranchIn(onBase(ctx, build.onTeam.base));
      return othersPushedAndLeftToUser(needs.happened, build.branch, folderToKeepThemIn(build), projectBranch);
    }
  }
}

// A move that Kaneo made and could not confirm is temper's own, not the user's.
export function isWhereTemperPutIt({ phase, ending, column }: Build, columnNow: string): boolean {
  if (ending?.kind === 'pull-request-ended') return true;
  if (columnNow === column || columnNow === COLUMN.inProgress) return true;
  return columnNow === COLUMN.blocked && phase.kind === 'closing' && ending?.kind === 'block';
}

export function askUser(
  step: StepForUser,
  build: Pick<Build, 'o' | 'card' | 'branch' | 'progress'>,
  ctx: Ctx,
): NeedsYou {
  const { o, card, branch, progress } = build;
  if (step.kind === 'wait-for-sub-ticket') return subTicketNeeded(redactedAll(step, o).held);
  if (step.kind === 'ask-user') return whatWasTried(redactedAll(step, o), branch);
  if (isCommentRun(progress.events)) return questionAboutComment(redactedAll(step.question, o));
  const piece = pieceOfAsker(progress, step.question.handoff);
  const pieceInWords = piece === null ? null : redacted(pieceName(piece), o);
  const withTest = cardWithTest(card.description);
  const linkToTest = withTest === null ? null : linksOnBoard(o, ctx)(withTest);
  return questionForUser(redactedAll(step.question, o), pieceInWords, linkToTest);
}

// What the user still has to be asked goes first: a move to Ready would else count as the answer.
export function needsWhenCutOff(build: Build, ctx: Ctx, atWork: string | null, why: string | null): NeedsYou {
  const { worktree, progress, branch } = build;
  if (worktree === null) return notStarted(whyStopped('temper stopped before the team started', why));
  const question = stepForUser(progress);
  return question !== null ? askUser(question, build, ctx) : cutOff({ atWork, ...stepsSoFar(progress), branch, why });
}

export const movedTo = (column: string): Ending => ({ kind: 'leave', column });

export async function close(build: Build, ctx: Ctx): Promise<Advance> {
  const { o, card, ticket } = build;
  // Once: at a later try, the user may have changed the worktree already.
  if (build.ending?.kind !== 'pull-request-ended') build.atStop ??= leaveWorktree(build);
  const lastPush = await pushUnlessDone(build, ctx);
  saySaved(build, lastPush);
  const column = await readColumn(build, ctx.board);
  if (column === null) {
    o.post(`${card.ticket} watch: note — deleted from the board before temper could say why it stopped`);
    deleteLocalFiles(build);
    build.steps.cardIs({ kind: 'deleted' });
    return FINISHED;
  }
  await ticket.hideRole();
  const ending = isWhereTemperPutIt(build, column) ? build.ending : movedTo(column);
  if (ending === null) throw new Error('the build is closing, but nothing says why');
  await endAs(ending, build, ctx, { lastPush, column });
  return FINISHED;
}

export function leaveWorktree(build: Build): WorktreeAtStop {
  const before = tipOfBranch(build);
  const whyNotSaved = saveOpenRound(build);
  const after = tipOfBranch(build);
  const isTipMoved = after.commit !== before.commit;
  return { tip: build.tipAtLastStop ?? after, notCommitted: filesLeft(build), whyNotSaved, isTipMoved };
}

function saySaved(build: Build, lastPush: BackupResult): void {
  const { steps, worktree, atStop, openRound, isWorkSaved, progress } = build;
  if (worktree === null || atStop === null) return;
  const lines = savedInWords(atStop, lastPush, {
    hadRole: openRound !== null,
    isWorkSaved,
    isLocal: isOneRoleRun(progress.events),
    folder: worktree.path,
  });
  lines.forEach(steps.say);
}

function saveOpenRound({ o, names, worktree, openRound }: Build): string | null {
  return worktree === null || openRound === null ? null : saveWorkLeft(o, openRound, names.slug, worktree);
}

// Null, or why it could not.
export function saveWorkLeft(o: CycleOptions, atWork: AtWork, slug: string, worktree: CardWorktree): string | null {
  try {
    saveUnfinishedWork(atWork, slug, worktree);
    return null;
  } catch (err) {
    return `temper could not save what ${workerOf(atWork)} left unfinished: ${reasonOf(err, o)}.`;
  }
}

// NEEDS YOU says why the card stopped, whatever else cannot be read then.
function tipOfBranch({ worktree }: Build): BranchTip {
  try {
    return { commit: worktree?.tip() ?? null };
  } catch {
    return { commit: null };
  }
}

function filesLeft({ o, worktree }: Build): WorktreeAtStop['notCommitted'] {
  try {
    return worktree?.changedFiles() ?? [];
  } catch (err) {
    return { unread: reasonOf(err, o) };
  }
}

type AtEnd = { lastPush: BackupResult; column: string };

async function endAs(ending: Ending, build: Build, ctx: Ctx, { lastPush, column }: AtEnd): Promise<void> {
  const { prUrl } = lastPush;
  switch (ending.kind) {
    case 'block':
      return blockAndHold(ending, build, ctx, lastPush);
    case 'leave': {
      build.steps.cardIs({ kind: 'left', column });
      const why = `the card was moved to ${ending.column}`;
      await leaveCard(build, ctx, { why, prUrl, left: whatIsLeft(build, lastPush, 'ready') });
      replyAfterMove(build, build.progress.events, ending.column);
      return hold(build.m, ctx, build, 'user-moved');
    }
    case 'go-on-afresh':
      build.steps.cardIs({ kind: 'left', column });
      await leaveCard(build, ctx, { why: ending.why, prUrl, left: whatIsLeft(build, lastPush, 'ready') });
      return hold(build.m, ctx, build, 'user-moved');
    case 'pull-request-ended':
      build.steps.cardIs({ kind: 'pull-request-ended', column });
      await leaveCard(build, ctx, { why: ending.why, prUrl, left: textsIn([whatIsNotOnGithub(lastPush)]) });
      return deleteLocalFiles(build);
  }
}

type Blocking = Extract<Ending, { kind: 'block' }>;

async function blockAndHold(ending: Blocking, build: Build, ctx: Ctx, lastPush: BackupResult): Promise<void> {
  const { needs: stop, pieces } = ending;
  const { o, m, card, ticket, unsaved, steps } = build;
  const { prUrl } = lastPush;
  const needs = lastPush.othersPushed ? withCommitsKept(build, ctx, stop) : stop;
  // Once: at a later try the question can be on the card already, and its answer too.
  if (needs.wayOn === 'answer') {
    build.answersBefore ??= answersNow(await ctx.board.comments(card), o.keys.botUser()!.id);
  }
  const answersBefore = needs.wayOn === 'answer' ? build.answersBefore : null;
  const waitsForUser = { ...temperStopped('and the card waits for you'), prUrl };
  const isAllWritten = await ticket.tryToWrite({
    ...waitsForUser,
    ...placeAtStop(build, AS_NEEDS_YOU_SAYS, answersBefore),
    ...(pieces === undefined ? {} : { pieces }),
  });
  sayProgress(build, isAllWritten);
  const notSaved = textsIn([isAllWritten ? null : unsaved]);
  const built = await builtOfCard(build, ctx);
  build.isMoveTried = true;
  await block(o, ctx, card, {
    ...needs,
    built,
    also: [...notSaved, ...whatIsLeft(build, lastPush, needs.wayOn)],
  });
  if (stop.toldOnceAsked !== undefined) {
    await ticket.tryToWrite({ ...waitsForUser, ...alsoTold(ticket.story(), o.now(), stop.toldOnceAsked) });
  }
  steps.cardIs({ kind: 'blocked', wayOn: needs.wayOn });
  replyAfterBlock(build, build.progress.events, needs);
  hold(m, ctx, build, needs.wayOn);
}

type Leaving = { why: string; prUrl: string | null; left: readonly string[] };

async function leaveCard(build: Build, ctx: Ctx, { why, prUrl, left }: Leaving): Promise<void> {
  const { o, card, ticket } = build;
  const isAllWritten = await ticket.tryToWrite({
    ...temperStopped(`as ${why}`),
    prUrl,
    ...alsoTold(ticket.story(), o.now(), left),
    // The user was asked nothing, whatever an earlier try to block the card had read.
    ...placeAtStop(build, why, null),
  });
  sayProgress(build, isAllWritten);
  await leaveWithUser(o, ctx, card);
}

function sayProgress(build: Build, isAllWritten: boolean): void {
  if (build.worktree === null) return;
  build.isProgressTold = true;
  build.steps.progressWritten(isAllWritten);
}

// Before the card has a worktree there is nothing to go on from.
function placeAtStop(build: Build, because: string, answersBefore: Answers | null): Partial<CardStory> {
  if (build.worktree === null) return {};
  const progress = progressAtStop(build);
  const tip = build.atStop?.tip.commit ?? null;
  const ids = answersBefore === null ? null : [...answersBefore.keys()];
  return placeOnCard(build, { progress, now: { kind: 'stopped', tip, answersBefore: ids }, because, next: null });
}

function whatIsLeft(build: Build, lastPush: BackupResult, wayOn: WayOn): string[] {
  const whyNotSaved = build.atStop?.whyNotSaved ?? null;
  return textsIn([whatIsNotOnGithub(lastPush), whyNotSaved, notCommittedInWords(build, wayOn)]);
}

const textsIn = (texts: readonly (string | null)[]): string[] => texts.filter((text) => text !== null);

function notCommittedInWords({ worktree, atStop, progress }: Build, wayOn: WayOn): string | null {
  // What the product leaves while QA tests it is nobody's work.
  if (worktree === null || atStop === null || isQaRun(progress.events)) return null;
  const { notCommitted } = atStop;
  if ('unread' in notCommitted) return filesNotRead(notCommitted.unread, worktree.path, wayOn);
  return notCommitted.length === 0 ? null : filesNotCommitted(notCommitted, worktree.path, wayOn);
}

export function whatIsNotOnGithub({ isPushed, waiting, refused }: BackupResult): string | null {
  const reason = refused ?? waiting;
  if (reason === null) return null;
  return isPushed
    ? `The commits are on GitHub, but their draft pull request is not there yet: ${reason}`
    : `The newest commits are only in temper's clone, not on GitHub: ${reason}`;
}
