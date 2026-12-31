import type { Card } from '../board.ts';
import { unfinishedBeside } from '../build-queue.ts';
import { awaitsUnderstanding } from '../team/core/project/comment-ticket.ts';
import { qaCardOf } from '../team/core/project/tree.ts';
import { columnBeforeTemper } from '../team/moved-on.ts';
import { COLUMN, holdsCards, ON_HOLD } from '../workflow.ts';
import { redactedCardLink } from './card-link.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import { isProjectToFollow } from './project-upkeep.ts';
import { listInWords } from './text.ts';
import type { Ctx, CycleOptions } from './types.ts';

// A ticket can come after the last QA card is Done, and no test has seen its work. Linked or not, it brings that card
// back.
export async function testLateTickets(o: CycleOptions, ctx: Ctx): Promise<void> {
  for (const initiative of ctx.cards.filter((card) => isProjectToFollow(card, ctx.cards))) {
    if (o.signal?.aborted) return;
    const qaCard = qaCardOf(initiative, ctx.cards);
    if (qaCard?.column !== COLUMN.done) continue;
    const late = unfinishedBeside(qaCard, ctx.cards).filter(isToBeTested);
    if (late.length === 0) continue;
    await onCard(o, qaCard.ticket, () => unlessItFails(o, qaCard, () => bringBack(o, ctx, qaCard, late)));
  }
}

const isToBeTested = (card: Card): boolean =>
  card.type !== null && !holdsCards(card) && !ON_HOLD.has(card.column) && !awaitsUnderstanding(card);

async function bringBack(o: CycleOptions, ctx: Ctx, qaCard: Card, late: readonly Card[]): Promise<void> {
  const { board } = ctx;
  const isPutThereByUser = (await columnBeforeTemper(o, board, qaCard.id)) === null;
  if (isPutThereByUser || (await board.columnOf(qaCard.id)) !== COLUMN.done) return;
  const links = listInWords(late.map((card) => redactedCardLink(o, ctx, card)));
  const [change, them] = late.length === 1 ? ['changes', 'it'] : ['change', 'them'];
  ctx.dirty = true;
  await board.moveCard(qaCard.id, COLUMN.ready, `${links} ${change} the project, so its tests run again after ${them}`);
}
