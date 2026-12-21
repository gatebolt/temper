import { checkResult } from '../session-comment.ts';
import { movedTo } from '../board.ts';
import type { Card } from '../board.ts';
import { runGitAsync, ticketBranches } from '../safe-git.ts';
import { COLUMN, hasEnded } from '../workflow.ts';
import type { CardState, Ctx, Moves, Options } from './types.ts';
import { addFixRound } from './card-state.ts';
import { sortByCreated } from './follow-ups.ts';

// The card's branch head, read in the clone: never git inside the card's worktree.
export async function headOf(ctx: Ctx, ticket: string): Promise<string | null> {
  try {
    const [branch, other] = ticketBranches(ctx.clone, ticket);
    if (!branch || other) return null;
    return (await runGitAsync(['-C', ctx.clone, 'rev-parse', `refs/heads/${branch}`])).trim();
  } catch {
    return null;
  }
}

// Undefined for a card deleted from the board.
export async function endState(ctx: Ctx, card: Card) {
  const cards = await ctx.board.listCards();
  const after = cards.find((c) => c.id === card.id);
  return after && { ended: hasEnded(after, cards), column: after.column };
}

// Every move posts a `Moved to` comment: reading those, not polling the column, catches a bounce between ticks. A
// move is progress; an epic sent back from Testing (its whole-flow cycle failed) is a fix round, and `over` is the
// first one past the budget.
export async function watchMoves(o: Options, ctx: Ctx, card: Card, state: CardState): Promise<Moves> {
  const seen = new Set((await ctx.board.comments(card)).map((c) => c.id));
  const before = new Set(seen);
  let column = card.column;
  const watch: Moves = {
    over: null,
    async checkResult() {
      const posted = sortByCreated(await ctx.board.comments(card)).filter((c) => !before.has(c.id));
      return (
        posted
          .map((c) => checkResult(c.content))
          .filter(Boolean)
          .at(-1) ?? null
      );
    },
    async read() {
      let moved = false;
      for (const c of sortByCreated(await ctx.board.comments(card))) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        const to = movedTo(c.content);
        if (!to) continue;
        moved = true;
        if (card.type === 'epic' && column === COLUMN.testing && to === COLUMN.inProgress) {
          watch.over ??= addFixRound(o, card, state);
        }
        column = to;
      }
      return moved;
    },
  };
  return watch;
}
