import type { Card } from '../board.ts';
import type { Options } from '../watch/types.ts';
import type { Build } from './build.ts';
import type { CardEvent, Progress } from './core/decisions/history.ts';
import { nextStep } from './core/decisions/next-step.ts';
import { progressLines, type Now } from './core/ticket/progress.ts';
import { becauseOf, temperDid, turnInWords } from './core/ticket/story-changes.ts';
import type { CardStory } from './core/ticket/story.ts';
import { redactedAll } from './session-result.ts';

type OnCard = { o: Options; card: Pick<Card, 'ticket'>; branch: string };
type AtStep = {
  events: readonly CardEvent[];
  now: Now;
  because?: string; // when it is not the last event
  next: string | null;
};

export function placeOnCard(
  { o, card, branch }: OnCard,
  { events, now, because = becauseOf(events), next }: AtStep,
): Pick<CardStory, 'progress'> {
  const place = { ticket: card.ticket, branch, events, now, because, next: next ?? 'nothing' };
  return { progress: progressLines(redactedAll(place, o)) };
}

// `progress` is the card's once temper has done this.
export function ownStepDone(build: Build, progress: Progress, did: string): Partial<CardStory> {
  const { o, ticket } = build;
  const { events } = progress;
  const next = turnInWords(nextStep(progress));
  return {
    ...temperDid(ticket.story(), o.now(), did, next),
    ...placeOnCard(build, { events, now: { kind: 'temper' }, next }),
  };
}
