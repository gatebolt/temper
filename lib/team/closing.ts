import { answersNow } from '../watch/answers.ts';
import { block, leaveWithUser } from '../watch/block.ts';
import type { Ctx } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import type { BackupResult } from './backup.ts';
import type { Advance, BranchTip, Build, Ending, WorktreeAtStop } from './build.ts';
import {
  filesNotCommitted,
  filesNotRead,
  keepBothFirst,
  othersPushed,
  othersPushedAndLeftToUser,
} from './core/decisions/stops.ts';
import type { WayOn } from './core/decisions/ways-on.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { alsoTold, temperStopped } from './core/ticket/story-changes.ts';
import { saveUnfinishedWork, workerOf } from './round.ts';
import { reasonOf } from './session-result.ts';
import { deleteLocalFiles, hold } from './stopped-cards.ts';

const FINISHED: Advance = { phase: { kind: 'finished' } };

export function pushCommits({ o, backup, prUrl }: Build): BackupResult {
  if (backup === null) return { prUrl, isPushed: true, waiting: null, refused: null, othersPushed: false };
  try {
    return backup.run();
  } catch (err) {
    return { prUrl, isPushed: false, waiting: null, refused: reasonOf(err, o), othersPushed: false };
  }
}

export function keepEverybodysCommits(build: Build, happened: string): NeedsYou {
  return othersPushed(happened, build.branch, folderToKeepThemIn(build));
}

function folderToKeepThemIn({ worktree }: Build): string | null {
  return worktree?.trustedPath() ?? null;
}

function withCommitsKept(build: Build, needs: NeedsYou): NeedsYou {
  switch (needs.wayOn) {
    case 'answer':
      return keepBothFirst(needs, build.branch, folderToKeepThemIn(build));
    case 'ready':
      return keepEverybodysCommits(build, needs.happened);
    case 'none':
      return othersPushedAndLeftToUser(needs.happened, build.branch, folderToKeepThemIn(build));
  }
}

// A move that Kaneo made and could not confirm is temper's own, not the user's.
export function isWhereTemperPutIt({ phase, ending, column }: Build, columnNow: string): boolean {
  if (columnNow === column || columnNow === COLUMN.inProgress) return true;
  return columnNow === COLUMN.blocked && phase.kind === 'closing' && ending?.kind === 'block';
}

export const movedTo = (column: string): Ending => ({ kind: 'leave', why: `the card was moved to ${column}` });

export async function close(build: Build, ctx: Ctx): Promise<Advance> {
  const { o, card, ticket } = build;
  // Once: at a later try, the user may have changed the worktree already.
  if (build.ending?.kind === 'block') build.atStop ??= leaveWorktree(build);
  const lastPush = pushCommits(build);
  const column = await ctx.board.columnOf(card.id);
  if (column === null) {
    o.post(`${card.ticket} watch: note — deleted from the board before temper could say why it stopped`);
    deleteLocalFiles(build);
    return FINISHED;
  }
  await ticket.hideRole();
  const ending = isWhereTemperPutIt(build, column) ? build.ending : movedTo(column);
  if (ending === null) throw new Error('the build is closing, but nothing says why');
  await endAs(ending, build, ctx, lastPush);
  return FINISHED;
}

function leaveWorktree(build: Build): WorktreeAtStop {
  const whyNotSaved = saveOpenRound(build);
  return { tip: build.tipAtLastStop ?? tipOfBranch(build), notCommitted: filesLeft(build), whyNotSaved };
}

function saveOpenRound({ o, worktree, openRound }: Build): string | null {
  if (worktree === null || openRound === null) return null;
  try {
    saveUnfinishedWork(openRound, worktree);
    return null;
  } catch (err) {
    return `temper could not save what ${workerOf(openRound)} left unfinished: ${reasonOf(err, o)}.`;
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

async function endAs(ending: Ending, build: Build, ctx: Ctx, lastPush: BackupResult): Promise<void> {
  const { o, m, card, ticket, unsaved, atStop } = build;
  const { prUrl } = lastPush;
  const notOnGithub = whatIsNotOnGithub(lastPush);
  if (ending.kind === 'block') {
    const isAllWritten = await ticket.tryToWrite({ ...temperStopped('and the card waits for you'), prUrl });
    const needs = lastPush.othersPushed ? withCommitsKept(build, ending.needs) : ending.needs;
    const also = [
      isAllWritten ? null : unsaved,
      notOnGithub,
      atStop?.whyNotSaved ?? null,
      notCommittedInWords(build, needs.wayOn),
    ];
    // Once: at a later try the question can be on the card already, and its answer too.
    if (needs.wayOn === 'answer') {
      build.answersBefore ??= answersNow(await ctx.board.comments(card), o.keys.botUser()!.id);
    }
    await block(o, ctx, card, { ...needs, also: also.filter((text) => text !== null) });
    hold(m, ctx, build, needs.wayOn);
    return;
  }
  const steps = notOnGithub === null ? {} : alsoTold(ticket.story(), o.now(), notOnGithub);
  await ticket.tryToWrite({ ...temperStopped(`as ${ending.why}`), prUrl, ...steps });
  await leaveWithUser(o, ctx, card);
  deleteLocalFiles(build);
}

function notCommittedInWords({ worktree, atStop }: Build, wayOn: WayOn): string | null {
  if (worktree === null || atStop === null) return null;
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
