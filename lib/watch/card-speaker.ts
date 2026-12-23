import type { Card } from '../board.ts';
import { continueStory } from '../team/card-ticket.ts';
import type { NeedsYou } from '../team/core/ticket/needs-you.ts';
import { temperStopped } from '../team/core/ticket/story-changes.ts';
import type { CardStory } from '../team/core/ticket/story.ts';
import { block } from './block.ts';
import type { Ctx, CycleOptions } from './types.ts';

// How landing and upkeep speak on a card that its build has let go of: STATUS is right before the card moves.
export type CardSpeaker = {
  tell(card: Card, changes: Partial<CardStory>): Promise<void>;
  block(card: Card, needs: NeedsYou): Promise<void>;
};

export function cardSpeaker(o: CycleOptions, ctx: Ctx): CardSpeaker {
  const tell: CardSpeaker['tell'] = (card, changes) => continueStory(o, ctx.board, card, changes);
  return {
    tell,
    async block(card, needs) {
      await tell(card, temperStopped('and the card waits for you'));
      await block(o, ctx, card, needs);
    },
  };
}
