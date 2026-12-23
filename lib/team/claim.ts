import type { Card } from '../board.ts';
import { composeProjectFor, removeComposeProject } from '../docker-cleanup.ts';
import { blockForUser } from '../watch/block.ts';
import { cardFile, costOver, loadCardState } from '../watch/card-state.ts';
import { readJson, writeJson } from '../watch/json-file.ts';
import type { Ctx, CycleOptions, Memo } from '../watch/types.ts';
import { COLUMN, LABEL, ROLE_LABEL } from '../workflow.ts';
import { cardBuild, type CardBuild, type CardFacts } from './card-build.ts';
import { cardTicket, storyFile } from './card-ticket.ts';
import { cardNames, existingBranch } from './card-worktree.ts';
import { criteriaOf } from './core/criteria.ts';
import { notStarted, stopped, whyNotBuildable, withDetails } from './core/decisions/stops.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import type { CardStory } from './core/ticket/story.ts';
import { failureForTheWatcher } from './failures.ts';
import { readRepoSettings } from './repo-settings.ts';
import { reasonOf } from './session-result.ts';

// Nothing is made or moved for a card that is taken: the build's first tick moves it to In Progress. Null is a card
// that went to Blocked, or one that is finished and waits for landing.
export async function claimCard(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<CardBuild | null> {
  if (card.labels.includes(LABEL.readyToLand)) return null;
  if (card.column === COLUMN.inProgress) await endLastBuild(o, ctx, card);
  const facts = factsOrProblem(o, ctx, card);
  if ('happened' in facts) {
    await blockForUser(o, ctx, card, facts);
    return null;
  }
  writeJson(cardFile(o, card.ticket), loadCardState(o, card));
  return cardBuild(o, m, ctx, card, facts);
}

function factsOrProblem(o: CycleOptions, ctx: Ctx, card: Card): CardFacts | NeedsYou {
  const { type, column, id, parentId } = card;
  const isAlone = parentId === null && !ctx.cards.some((other) => other.parentId === id);
  const notBuildable = whyNotBuildable({ type, isAlone, column });
  if (notBuildable !== null) return notBuildable;
  const criteria = criteriaOf(card.description);
  if ('refused' in criteria) return notStarted(withDetails('temper cannot read what to build', [criteria.refused]));
  const cost = costOver(o, loadCardState(o, card));
  if (cost !== null) return notStarted(`The card has reached its cost limit: ${cost}.`);
  try {
    return repoFactsOrProblem(ctx, card, criteria);
  } catch (err) {
    if (failureForTheWatcher(err) !== null) throw err;
    return notStarted(withDetails('temper could not look at the repo', [reasonOf(err, o)]));
  }
}

function repoFactsOrProblem(ctx: Ctx, card: Card, criteria: string[]): CardFacts | NeedsYou {
  ctx.host.fetch();
  const branch = existingBranch(ctx, card.ticket);
  if (branch !== null) return stopped(`This card already has the branch ${branch}, from earlier work.`, branch);
  const settings = readRepoSettings(ctx.host, ctx.main);
  if ('refused' in settings) return notStarted(withDetails('The repo is not ready for temper', [settings.refused]));
  return { names: cardNames(card), criteria, settings };
}

// A watcher that was killed left the ticket saying that someone is at work.
async function endLastBuild(o: CycleOptions, ctx: Ctx, card: Card): Promise<void> {
  removeComposeProject(composeProjectFor(card.ticket, 'card'), { env: o.env });
  for (const label of card.labels) if (label.startsWith(ROLE_LABEL)) await ctx.board.unlabel(card.id, label);
  const story = readJson<CardStory | null>(o, storyFile(o, card.ticket), null);
  if (story === null) return;
  await cardTicket(o, ctx.board, card, story).writeLast('temper has stopped, and the card waits for you');
}
