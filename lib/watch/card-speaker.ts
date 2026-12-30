import type { Card } from '../board.ts';
import { isNoLongerTeamsDraft, prStore } from '../prs.ts';
import { continueStory, savedStory } from '../team/card-ticket.ts';
import type { WorkForTeam } from '../team/core/decisions/history.ts';
import { nextStep } from '../team/core/decisions/next-step.ts';
import { whyBackToTeam } from '../team/core/ticket/back-to-team.ts';
import { builtSoFar, CANNOT_TELL, PULL_REQUEST_OPEN } from '../team/core/ticket/built-so-far.ts';
import type { NeedsYou } from '../team/core/ticket/needs-you.ts';
import { goesBackToTeam, temperStopped } from '../team/core/ticket/story-changes.ts';
import type { CardStory } from '../team/core/ticket/story.ts';
import {
  dropFix,
  markToGoOn,
  notTaken,
  placeOfFinished,
  workToGoOn,
  type FinishedCard,
} from '../team/finished-cards.ts';
import { replyAfterBlock } from '../team/pull-request-replies.ts';
import { COLUMN, KEPT_BY_USER, LABEL } from '../workflow.ts';
import { block } from './block.ts';
import { holdAgain } from './held-again.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// How landing and upkeep speak on a card that its build has let go of: STATUS is right before the card moves.
export type CardSpeaker = {
  tell(card: Card, changes: Partial<CardStory>): Promise<void>;
  // False for a card that the team never built: Ready does not bring it on.
  isHeld(card: Card): boolean;
  // A card in Backlog or Done stays there, and nobody is asked.
  block(card: Card, needs: NeedsYou): Promise<void>;
  // Back to the team, with work that has no secrets in it. Not when the team never built the card, or the user moved it
  // out of In Progress and In Review: the caller then Blocks it for a failure, and leaves comments for later.
  sendToTeam(card: Card, work: WorkForTeam): Promise<Sent>;
  // More comments for a card that waits for its turn: they go into the same round.
  addComments(card: Card, work: Commented): Promise<void>;
  // For a card that Kaneo kept from being sent. False when the card is not on its way to the team.
  finishSending(card: Card): Promise<boolean>;
};

export type Commented = Extract<WorkForTeam, { kind: 'commented' }>;
// `whyNot`: the team built the card, and temper cannot go on with it.
export type Sent = { isSent: boolean; whyNot: string | null };

const FOLLOWED_IN: readonly string[] = [COLUMN.inProgress, COLUMN.inReview];

export const isFollowed = ({ column }: Card): boolean => FOLLOWED_IN.includes(column);

// The pull request then says that new comments are read, also when Kaneo fails on the card.
function takeIn({ seenComments }: Memo, cardId: string, finished: FinishedCard, work: WorkForTeam): void {
  if (work.kind === 'commented') {
    const unsaid = seenComments.get(cardId) ?? [];
    const fresh = notTaken(finished.progress.events, work.comments);
    if (fresh.length > 0) seenComments.set(cardId, [...unsaid, ...fresh]);
  }
  markToGoOn(finished, work);
}

function whatIsBuilt(o: CycleOptions, { finishedCards }: Memo, { id }: Card): string {
  const pullRequest = prStore(o.paths.prs).get(id);
  if (pullRequest !== null && isNoLongerTeamsDraft(pullRequest)) return PULL_REQUEST_OPEN;
  const finished = finishedCards.get(id);
  return finished === undefined ? CANNOT_TELL : builtSoFar(finished.progress);
}

export function cardSpeaker(o: CycleOptions, m: Memo, ctx: Ctx): CardSpeaker {
  const heldCard = (card: Card) => (isFollowed(card) ? m.finishedCards.get(card.id) : undefined);
  const tell: CardSpeaker['tell'] = async (card, changes) => {
    await continueStory(o, ctx.board, card, changes);
  };

  // The user may have moved it while STATUS was written, and then it stays where they put it.
  const isStillThere = async ({ id, column }: Card) => (await ctx.board.columnOf(id)) === column;

  async function finishSending(card: Card): Promise<boolean> {
    const finished = heldCard(card);
    const work = finished === undefined ? null : workToGoOn(finished);
    if (finished === undefined || work === null) return false;
    await send(card, finished, work);
    return true;
  }

  const tellOfWork = (card: Card, finished: FinishedCard, work: WorkForTeam): Promise<void> =>
    tell(card, { ...goesBackToTeam(work, nextStep(finished.progress)), ...placeOfFinished(o, card, finished) });

  // PROGRESS comes first, as a restart loses what is only in memory. The label and the record come last: they bring
  // landing or upkeep back here when Kaneo fails before.
  async function send(card: Card, finished: FinishedCard, work: WorkForTeam): Promise<void> {
    await tellOfWork(card, finished, work);
    if (card.column !== COLUMN.inProgress && (await isStillThere(card))) {
      await ctx.board.moveCard(card.id, COLUMN.inProgress, `Back to the team: ${whyBackToTeam(work)}`);
    }
    if (card.labels.includes(LABEL.readyToLand)) await ctx.board.unlabel(card.id, LABEL.readyToLand);
    prStore(o.paths.prs).update(card.id, { phase: 'building', noneSeen: 0 });
    o.post(`${card.ticket} watch: back to the team — ${whyBackToTeam(work)}`);
    m.saidToGoOn.add(card.id);
  }

  return {
    tell,
    isHeld: ({ id, ticket }) => m.finishedCards.has(id) || m.stoppedCards.has(id) || savedStory(o, ticket) !== null,
    async block(card, needs) {
      await tell(card, temperStopped('and the card waits for you'));
      const column = await ctx.board.columnOf(card.id);
      if (column !== null && KEPT_BY_USER.has(column)) {
        await tell(card, temperStopped(`as the card was moved to ${column}`));
      } else {
        await block(o, ctx, card, { ...needs, built: whatIsBuilt(o, m, card) });
        replyAfterBlock({ o, m, card }, m.finishedCards.get(card.id)?.progress.events ?? [], needs);
      }
      dropFix(m.finishedCards, card.id);
    },
    async sendToTeam({ id }, work) {
      // The user may have moved it since the caller read it, as gates can run for long.
      const card = await ctx.board.getCard(id);
      const finished = isFollowed(card) ? await holdAgain(o, m, ctx, card) : null;
      if (finished === null) return { isSent: false, whyNot: null };
      if ('cannot' in finished) return { isSent: false, whyNot: finished.cannot.happened };
      if (!finished.isToFix) takeIn(m, id, finished, work);
      return { isSent: await finishSending(card), whyNot: null };
    },
    async addComments(card, work) {
      const finished = heldCard(card);
      if (finished === undefined) return;
      takeIn(m, card.id, finished, work);
      await tellOfWork(card, finished, work);
      // Its STATUS no longer says that it waits for another card.
      m.toldToWait.delete(card.id);
    },
    finishSending,
  };
}
