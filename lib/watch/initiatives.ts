import type { Card } from '../board.ts';
import { COLUMN, projectBlockMove } from '../workflow.ts';
import type { Ctx, CycleOptions } from './types.ts';
import { loadBoardState, saveBoardState } from './card-state.ts';
import { onCard } from './forbidden.ts';
import { handBack } from './assignment.ts';

// An Initiative put back in Ready (from Blocked, say) is picked up again.
export async function resumeInitiatives(o: CycleOptions, ctx: Ctx) {
  for (const init of ctx.cards.filter((c) => c.type === 'initiative' && c.column === COLUMN.ready)) {
    await onCard(o, init.ticket, async () => {
      const why = 'Back from Ready: the watcher picks the Initiative up again';
      await ctx.board.moveCard(init.id, COLUMN.inProgress, why);
      init.column = COLUMN.inProgress;
    });
  }
}

// The Initiatives the watcher itself Blocked are kept in the board's state, so a restart still frees them; one the
// user Blocked, or moved out of Blocked, is forgotten. So is what a card needed once it has left Blocked.
export async function projectBlocks(o: CycleOptions, ctx: Ctx) {
  const state = loadBoardState(o, ctx);
  const byRule = new Set(state.blockedByRule ?? []);
  const moves = projectBlockMove(ctx.cards, byRule);
  for (const move of moves) {
    const card = ctx.cards.find((c) => c.id === move.id) as Card;
    await onCard(o, card.ticket, async () => {
      if (move.to === COLUMN.blocked) {
        // Before the move, as Kaneo can make it and then fail.
        byRule.add(move.id);
        saveBoardState(o, ctx, { ...state, blockedByRule: [...byRule] });
      }
      await ctx.board.moveCard(move.id, move.to, move.note);
      card.column = move.to;
      if (move.to === COLUMN.blocked) await handBack(o, ctx, card);
    });
  }
  const isBlocked = (id: string) => ctx.cards.find((c) => c.id === id)?.column === COLUMN.blocked;
  const toBlock = new Set(moves.filter(({ to }) => to === COLUMN.blocked).map(({ id }) => id));
  const kept = [...byRule].filter((id) => isBlocked(id) || toBlock.has(id));
  const waysOn = Object.entries(state.waysOn ?? {});
  const waysKept = waysOn.filter(([id]) => isBlocked(id));
  const hasLeft = kept.length !== (state.blockedByRule ?? []).length || waysKept.length !== waysOn.length;
  if (moves.length || hasLeft) {
    saveBoardState(o, ctx, { ...state, blockedByRule: kept, waysOn: Object.fromEntries(waysKept) });
  }
}
