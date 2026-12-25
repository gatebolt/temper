import { block, leaveWithUser } from '../watch/block.ts';
import type { Ctx } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import type { BackupResult } from './backup.ts';
import type { Advance, Build, Ending } from './build.ts';
import { keepBothFirst, othersPushed, othersPushedAndLeftToUser } from './core/decisions/stops.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { alsoTold, temperStopped } from './core/ticket/story-changes.ts';
import { dropFix } from './finished-cards.ts';
import { saveUnfinishedWork, workerOf } from './round.ts';
import { reasonOf } from './session-result.ts';
import { deleteRoundFiles, hold } from './stopped-cards.ts';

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
  const notSaved = saveFilesOfOpenRound(build);
  const lastPush = pushCommits(build);
  const column = await ctx.board.columnOf(card.id);
  if (column === null) {
    o.post(`${card.ticket} watch: note — deleted from the board before temper could say why it stopped`);
    deleteRoundFiles(build);
    return FINISHED;
  }
  await ticket.hideRole();
  const ending = isWhereTemperPutIt(build, column) ? build.ending : movedTo(column);
  if (ending === null) throw new Error('the build is closing, but nothing says why');
  await endAs(ending, build, ctx, { lastPush, notSaved });
  return FINISHED;
}

// The next session goes on with them, and only a clean worktree is gone on with.
function saveFilesOfOpenRound({ o, openRound, worktree }: Build): string | null {
  if (openRound === null || worktree === null) return null;
  try {
    saveUnfinishedWork(openRound, worktree);
    return null;
  } catch (err) {
    return `temper could not save the unfinished files of ${workerOf(openRound)}: ${reasonOf(err, o)}`;
  }
}

type LastWork = { lastPush: BackupResult; notSaved: string | null };

async function endAs(ending: Ending, build: Build, ctx: Ctx, { lastPush, notSaved }: LastWork): Promise<void> {
  const { o, m, card, ticket, unsaved } = build;
  const { prUrl } = lastPush;
  const notOnGithub = whatIsNotOnGithub(lastPush);
  if (ending.kind === 'block') {
    const isAllWritten = await ticket.tryToWrite({ ...temperStopped('and the card waits for you'), prUrl });
    const also = [isAllWritten ? null : unsaved, notSaved, notOnGithub].filter((text) => text !== null);
    const needs = lastPush.othersPushed ? withCommitsKept(build, ending.needs) : ending.needs;
    await block(o, ctx, card, { ...needs, also });
    dropFix(m.finishedCards, card.id);
    hold(m, ctx, { ...build, prUrl }, needs.wayOn);
    return;
  }
  const steps = notOnGithub === null ? {} : alsoTold(ticket.story(), o.now(), notOnGithub);
  await ticket.tryToWrite({ ...temperStopped(`as ${ending.why}`), prUrl, ...steps });
  await leaveWithUser(o, ctx, card);
  deleteRoundFiles(build);
}

export function whatIsNotOnGithub({ isPushed, waiting, refused }: BackupResult): string | null {
  const reason = refused ?? waiting;
  if (reason === null) return null;
  return isPushed
    ? `The commits are on GitHub, but their draft pull request is not there yet: ${reason}`
    : `The newest commits are only in temper's clone, not on GitHub: ${reason}`;
}
