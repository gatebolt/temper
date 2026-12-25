import type { Card } from '../board.ts';
import { removeCardComposeProject } from '../docker-cleanup.ts';
import { block } from '../watch/block.ts';
import { cardFile, loadCardState, resetAnswered } from '../watch/card-state.ts';
import { writeJson } from '../watch/json-file.ts';
import type { CardBuild, Ctx, CycleOptions, Memo } from '../watch/types.ts';
import { COLUMN, LABEL, ROLE_LABEL } from '../workflow.ts';
import { cardBuild, fixBuild, heldBuild, type CardFacts } from './card-build.ts';
import { continueStory, tryToUnlabel } from './card-ticket.ts';
import { cardNames, existingBranch } from './card-worktree.ts';
import { criteriaOf } from './core/criteria.ts';
import { leftToUser, notStarted, whyNotBuildable, withDetails } from './core/decisions/stops.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { temperStopped } from './core/ticket/story-changes.ts';
import { failureForTheWatcher } from './failures.ts';
import { dropFix } from './finished-cards.ts';
import { readRepoSettings } from './repo-settings.ts';
import { reasonOf } from './session-result.ts';
import { letGoOfStopped } from './stopped-cards.ts';

// Null is a card that went to Blocked, or one that is finished and waits for landing.
export async function claimCard(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<CardBuild | null> {
  if (card.labels.includes(LABEL.readyToLand)) return null;
  const finished = m.finishedCards.get(card.id);
  if (finished?.isToFix && card.column === COLUMN.inProgress) return fixBuild(o, m, ctx, card, finished);
  const stopped = m.stoppedCards.get(card.id);
  if (stopped !== undefined && card.column === COLUMN.inProgress) {
    // A card that temper itself moved out of Blocked is claimed before the next poll resets its budget.
    resetAnswered(o, [card]);
    m.stoppedCards.delete(card.id);
    return heldBuild(o, m, ctx, card, stopped);
  }
  if (card.column === COLUMN.inProgress) await endLastBuild(o, ctx, card);
  const facts = factsOrProblem(o, ctx, card);
  if ('happened' in facts) {
    await block(o, ctx, card, facts);
    dropFix(m.finishedCards, card.id);
    return null;
  }
  letGoOfStopped(m.stoppedCards, card.id);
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
  if (branch !== null) return leftToUser(`This card already has the branch ${branch}, from earlier work.`, branch);
  const settings = readRepoSettings(ctx.host, ctx.main);
  if ('refused' in settings) return notStarted(withDetails('The repo is not ready for temper', [settings.refused]));
  return { names: cardNames(card), criteria, settings };
}

// A watcher that was killed left the ticket saying that someone is at work.
async function endLastBuild(o: CycleOptions, ctx: Ctx, card: Card): Promise<void> {
  removeCardComposeProject(card.ticket, o.env);
  for (const label of card.labels) if (label.startsWith(ROLE_LABEL)) await tryToUnlabel(o, ctx.board, card, label);
  await continueStory(o, ctx.board, card, temperStopped('and the card waits for you'));
}
