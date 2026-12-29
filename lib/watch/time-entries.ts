import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import { timeAndCostTable, withTimeAndCost } from '../time-cost.ts';
import { topOf, treeOf } from '../workflow.ts';
import { cardsOn } from './sub-tickets.ts';
import { firstLine } from './text.ts';
import type { Ctx, Memo, Options } from './types.ts';

// A time entry is a courtesy to the board: a refusal is a note, never a block, and is not retried.
export async function logTime(
  o: Options,
  m: Memo,
  ctx: Ctx,
  card: Card,
  start: number,
  end: number,
  description: string,
) {
  m.timeEntries.delete(card.id);
  try {
    await ctx.board.timeEntry(card.id, { start, end, description: redact(description, o.secrets(), '[redacted]') });
  } catch (err) {
    o.post(`watch: note — time entry for ${card.ticket} failed: ${firstLine(err)}`);
  }
}

// Keeps the `## Time and cost` section of the Initiative over `card`, if it has one. A courtesy too: a failure is a
// note. Entries already read are kept in memory, as every read counts towards Kaneo's rate limit.
export async function refreshTimeAndCost(o: Options, m: Memo, ctx: Ctx, card: { id: string }) {
  const known = ctx.cards.find((c) => c.id === card.id);
  const top = known && topOf(known, ctx.cards);
  if (top?.type !== 'initiative') return;
  try {
    const { cards } = await cardsOn(ctx.board);
    const initiative = cards.find((c) => c.id === top.id);
    if (!initiative) return;
    for (const { id } of treeOf(initiative, cards)) {
      if (!m.timeEntries.has(id)) m.timeEntries.set(id, await ctx.board.timeEntries(id));
    }
    const table = timeAndCostTable(initiative, cards, m.timeEntries);
    await ctx.board.rewriteDescription(initiative, (text) => withTimeAndCost(text, table));
  } catch (err) {
    o.post(`watch: note — time and cost of ${top.ticket} failed: ${firstLine(err)}`);
  }
}
