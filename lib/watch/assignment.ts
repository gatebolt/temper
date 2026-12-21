import { sameColumn, whoSaidGo, workspaceOwner } from '../board.ts';
import type { Card } from '../board.ts';
import type { Client } from '../kaneo.ts';
import { COLUMN, topOf } from '../workflow.ts';
import { firstLine } from './text.ts';
import type { Ctx, Options } from './types.ts';
import { isForbidden } from './forbidden.ts';

// The person a card waits on: whoever said go on it, else on its Initiative, else its creator, else the workspace's
// owner. A project's cards all go back to whoever said go on the project, whoever made them.
async function personFor(o: Options, ctx: Ctx, card: Card) {
  const readySlug = (await ctx.board.columns()).find((c) => sameColumn(c.name, COLUMN.ready))?.slug;
  const said = { readySlug, botId: o.keys?.botUser()?.id };
  const own = await ctx.board.history(card.id);
  const moved = whoSaidGo(
    own.filter((e) => e.type === 'status_changed'),
    said,
  );
  if (moved) return moved;
  const top = topOf(card, ctx.cards);
  if (top.id !== card.id && top.type === 'initiative') {
    const onProject = whoSaidGo(await ctx.board.history(top.id), said);
    if (onProject) return onProject;
  }
  return whoSaidGo(own, said) ?? workspaceOwner(o.client as Client, ctx.workspaceId);
}

// Who a card is assigned to only shows who it waits on: a failure is noted and the work goes on. A 403 still skips
// the board.
async function assignTo(o: Options, ctx: Ctx, card: Card, who: () => Promise<string | null | undefined>) {
  try {
    const userId = await who();
    if (userId) await ctx.board.assign(card.id, userId);
  } catch (err) {
    if (isForbidden(err)) throw err;
    o.post(`${card.ticket} watch: note — could not assign the card: ${firstLine(err)}`);
  }
}

export const handBack = (o: Options, ctx: Ctx, card: Card) => assignTo(o, ctx, card, () => personFor(o, ctx, card));

// Whatever moved it (a land, a session, a roll-up, a merged PR), a card that waits on a person or is Done is never
// left with the bot. One already handed back is left alone.
const WITH_A_PERSON = new Set<string>([COLUMN.done, COLUMN.inReview, COLUMN.blocked]);
export async function handBackLeftovers(o: Options, ctx: Ctx) {
  const botId = o.keys?.botUser()?.id;
  if (!botId) return;
  for (const card of ctx.cards.filter((c) => c.assigneeId === botId && WITH_A_PERSON.has(c.column))) {
    await handBack(o, ctx, card);
  }
}
export const assignBot = (o: Options, ctx: Ctx, card: Card) =>
  assignTo(o, ctx, card, async () => o.keys?.botUser()?.id);
