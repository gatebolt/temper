import { COLUMN } from '../workflow.ts';
import type { Ctx, CycleOptions } from './types.ts';
import { loadBoardState, saveBoardState } from './card-state.ts';
import { onCard } from './forbidden.ts';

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

// What brings a card on is known only while it is in Blocked.
export function forgetWaysOn(o: CycleOptions, ctx: Ctx): void {
  const state = loadBoardState(o, ctx);
  const blocked = new Set(ctx.cards.filter(({ column }) => column === COLUMN.blocked).map(({ id }) => id));
  const waysOn = Object.entries(state.waysOn ?? {});
  const kept = waysOn.filter(([id]) => blocked.has(id));
  if (kept.length !== waysOn.length) saveBoardState(o, ctx, { ...state, waysOn: Object.fromEntries(kept) });
}
