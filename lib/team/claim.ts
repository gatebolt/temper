import type { Card } from '../board.ts';
import { answersIn } from '../watch/answers.ts';
import { block } from '../watch/block.ts';
import { cardFile, loadCardState, resetAnswered } from '../watch/card-state.ts';
import { writeJson } from '../watch/json-file.ts';
import type { CardBuild, Ctx, CycleOptions, Memo } from '../watch/types.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import { cardBuild, fixBuild, heldBuild, type CardFacts } from './card-build.ts';
import type { StoppedCard } from './card-types.ts';
import { cardNames, existingBranch } from './card-worktree.ts';
import { criteriaOf } from './core/criteria.ts';
import { leftToUser, notStarted, whyNotBuildable, withDetails } from './core/decisions/stops.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { blockCutOffCard } from './cut-off-card.ts';
import { failureForTheWatcher } from './failures.ts';
import { dropFix, type FinishedCard } from './finished-cards.ts';
import { readRepoSettings } from './repo-settings.ts';
import { endLastBuild, holdOrBlock, isToldOfStop, lostBranch, placeOf, restoreCard } from './restored-card.ts';
import { reasonOf } from './session-result.ts';
import { goOnWith } from './stopped-cards.ts';

// Null is a card that went to Blocked, or one that is finished and waits for landing.
export async function claimCard(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<CardBuild | null> {
  if (card.labels.includes(LABEL.readyToLand)) return null;
  const stopped = m.stoppedCards.get(card.id);
  if (stopped !== undefined && card.column === COLUMN.inProgress) return claimStopped(o, m, ctx, card, stopped);
  const finished = m.finishedCards.get(card.id);
  if (finished !== undefined && card.column === COLUMN.inProgress) return claimFinished(o, m, ctx, card, finished);
  if (await restoreUnlessHeld(o, m, ctx, card)) {
    const restored = m.stoppedCards.get(card.id);
    // In Ready the next poll moves it to In Progress first.
    return restored === undefined || card.column !== COLUMN.inProgress ? null : claimStopped(o, m, ctx, card, restored);
  }
  if (card.column === COLUMN.inProgress) await endLastBuild(o, ctx, card);
  const facts = await factsOrLostBranch(o, ctx, card);
  if ('happened' in facts) {
    await block(o, ctx, card, facts);
    dropFix(m.finishedCards, card.id);
    return null;
  }
  writeJson(cardFile(o, card.ticket), loadCardState(o, card));
  return cardBuild(o, m, ctx, card, facts);
}

async function claimStopped(
  o: CycleOptions,
  m: Memo,
  ctx: Ctx,
  card: Card,
  stopped: StoppedCard,
): Promise<CardBuild | null> {
  const { answersBefore } = stopped;
  const botId = o.keys.botUser()!.id;
  const answers = answersBefore === null ? [] : answersIn(await ctx.board.comments(card), botId, answersBefore);
  if (!(await isStillInProgress(ctx, card))) return null;
  // No request after this one: a failure in between would lose the card, which is no longer held.
  // The move out of Blocked can be from this poll, which reset the budgets before it.
  resetAnswered(o, [card]);
  m.stoppedCards.delete(card.id);
  m.saidToGoOn.delete(card.id);
  return heldBuild(o, m, ctx, card, goOnWith(stopped, answers));
}

async function claimFinished(
  o: CycleOptions,
  m: Memo,
  ctx: Ctx,
  card: Card,
  finished: FinishedCard,
): Promise<CardBuild | null> {
  if (!(await isStillInProgress(ctx, card))) return null;
  // The move can be from this poll, which reset the budgets before it.
  resetAnswered(o, [card]);
  m.saidToGoOn.delete(card.id);
  return fixBuild(o, m, ctx, card, finished);
}

// The user may have moved it since the board was read: then the next poll sees where it is.
async function isStillInProgress(ctx: Ctx, card: Card): Promise<boolean> {
  return (await ctx.board.columnOf(card.id)) === COLUMN.inProgress;
}

// A new build in place of the team's lost work is the user's to ask for.
async function factsOrLostBranch(o: CycleOptions, ctx: Ctx, card: Card): Promise<CardFacts | NeedsYou> {
  const facts = factsOrProblem(o, ctx, card);
  if ('happened' in facts) return facts;
  return lostBranch(o, ctx, card, await ctx.board.comments(card)) ?? facts;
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

// Gives whether the card is held or Blocked now. A card In Progress that was not dragged there was cut off: only the
// user brings it on.
async function restoreUnlessHeld(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<boolean> {
  if (m.stoppedCards.has(card.id) || m.finishedCards.has(card.id)) return false;
  const isCutOff = card.column === COLUMN.inProgress && !(await isDragged(o, ctx, card));
  const restored = await restoreCard(o, ctx, card);
  if (restored === null) return false;
  if (isCutOff && 'stopped' in restored) await blockCutOffCard(o, m, ctx, card, restored);
  else await holdOrBlock(o, m, ctx, card, restored);
  return true;
}

async function isDragged(o: CycleOptions, ctx: Ctx, card: Card): Promise<boolean> {
  const comments = await ctx.board.comments(card);
  return isToldOfStop(o, comments) && placeOf(o, card, comments)?.now.kind === 'stopped';
}
