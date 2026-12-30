import { worktreeOf, type Build } from './build.ts';
import type { CardWorktree } from './card-types.ts';
import type { CardEvent, CommitRange, PieceDropped } from './core/decisions/history.ts';
import { givesDesign, givesPlan, newestGiver } from './core/decisions/branch-texts.ts';
import { pieceName } from './core/decisions/piece-steps.ts';
import type { PieceToDrop } from './core/decisions/pieces.ts';
import { stopped, withDetails } from './core/decisions/stops.ts';
import { commitsToKeep, startOfTasks } from './core/decisions/unfinished-tasks.ts';
import { asPlainText } from './core/markdown.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { COMMIT_LENGTH } from './core/ticket/progress.ts';
import { isTold } from './core/ticket/story-changes.ts';
import { changesToUndo } from './own-changes.ts';
import { planningFilesOf } from './planning-files.ts';
import { redacted, redactedAll } from './session-result.ts';

type Dropped = { event: PieceDropped; did: string };

// Takes what is not reviewed of the piece out of the branch again, so that none of it gets into the pull request. Doing
// it twice changes nothing more.
export function dropPiece(build: Build, step: PieceToDrop): NeedsYou | Dropped {
  const { onTeam, branch, o } = build;
  const { events } = build.progress;
  const worktree = worktreeOf(build);
  const { piece, tasks } = redactedAll(step, o);
  const { ticket } = piece;
  if (ticket === null) throw new Error(`the piece ${piece.name} has no sub-ticket, so nobody can have moved it`);
  const shownPiece = asPlainText(pieceName(piece));
  const from = startOfTasks(events, tasks);
  if (from !== null) {
    const { own, shared } = filesToUndo(worktree, { from, to: worktree.head() }, commitsToKeep(events, tasks, from));
    const inStatus = (file: string) => leftToUser(redacted(file, o), `${ticket} since ${from.slice(0, COMMIT_LENGTH)}`);
    const notAskedYet = shared.filter((file) => !isTold(build.ticket.story(), inStatus(file)));
    if (notAskedYet.length > 0) {
      return { ...sharedFiles(shownPiece, notAskedYet, branch), toldOnceAsked: notAskedYet.map(inStatus) };
    }
    worktree.undoFiles(own, from, `take the unfinished work of ${ticket} out`);
  }
  putPlanningBack(worktree, onTeam.slug, events);
  const undone = from === null ? null : { from, to: worktree.head() };
  const what = tasks.length === 0 ? 'It had no unfinished task' : `Not built any more: task ${tasks.join(', ')}`;
  return {
    event: { kind: 'piece-dropped', ticket, tasks, undone },
    did: `temper stopped work on ${shownPiece}. ${what}`,
  };
}

function filesToUndo(worktree: CardWorktree, range: CommitRange, toKeep: readonly CommitRange[]) {
  worktree.refuseUnsafe();
  const main = { atStart: worktree.baseInBranch(range.from), now: worktree.baseInBranch(range.to) };
  return changesToUndo(worktree.path, range, main, toKeep);
}

// `file` must be redacted already: escaping its markup can hide a secret. STATUS has this for a file
// once the card has stopped for it, and then the user moved it on.
function leftToUser(file: string, work: string): string {
  return `temper leaves ${asPlainText(file)} to you, as it has other work in it than that on ${work}`;
}

function sharedFiles(shownPiece: string, files: readonly string[], branch: string): NeedsYou {
  const what =
    `You took ${shownPiece} out while a task of it was half done. temper takes that work out of the branch, but these ` +
    'files have other work in them too';
  return stopped(withDetails(what, files), branch, [
    `Take out of these files what belongs to ${shownPiece}`,
    'Commit that on the branch and push it',
  ]);
}

// A role that was stopped can have committed a draft of either.
function putPlanningBack(worktree: CardWorktree, slug: string, events: readonly CardEvent[]): void {
  for (const { key, file } of planningFilesOf(slug)) {
    const commit = newestGiver(events, key === 'plan' ? givesPlan : givesDesign);
    const text = commit === null ? null : worktree.lastText(file, commit);
    if (text !== null) worktree.putBack(file, text);
  }
}
