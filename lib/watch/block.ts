import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import { COLUMN } from '../workflow.ts';
import type { Ctx, Options } from './types.ts';
import { addFixRound, loadCardState, markBlocked } from './card-state.ts';
import { handBack } from './assignment.ts';

export async function block(
  o: Options,
  ctx: Ctx,
  card: Card,
  reason: string,
  gotTo: string | false | null,
  warning: string | null = null,
) {
  const note =
    gotTo === false ? `Needs you: ${reason}` : `Needs you: ${reason}. Got to: ${gotTo ?? 'no progress line yet'}`;
  await ctx.board.moveCard(card.id, COLUMN.blocked, redact(warning ? `${note}\n${warning}` : note, o.secrets()));
  markBlocked(o, card);
  await handBack(o, ctx, card);
  o.post(`${card.ticket} watch: blocked — ${reason}`);
}

// A move back to In Progress the watcher made (a failed land, red CI, a conflict with main) is a fix round.
export async function watcherFixRound(o: Options, ctx: Ctx, card: Card, gotTo: string) {
  const state = loadCardState(o, { ...card, column: COLUMN.inProgress });
  const over = addFixRound(o, card, state);
  if (over) await block(o, ctx, card, `budget exceeded — ${over}`, gotTo);
}
