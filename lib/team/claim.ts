import type { Card } from '../board.ts';
import { answersIn } from '../watch/answers.ts';
import { block } from '../watch/block.ts';
import { cardFile, loadCardState, resetAnswered } from '../watch/card-state.ts';
import { writeJson } from '../watch/json-file.ts';
import { baseOf } from '../watch/project-branch.ts';
import type { CardBuild, Ctx, CycleOptions, Memo } from '../watch/types.ts';
import { COLUMN, LABEL, isUnderAnotherCard } from '../workflow.ts';
import { cardBuild, fixBuild, heldBuild, type CardFacts } from './card-build.ts';
import type { StoppedCard } from './card-types.ts';
import { cardNames, existingBranch } from './card-worktree.ts';
import { clearRun } from './clear-run.ts';
import { criteriaOf } from './core/criteria.ts';
import { builtAs, builtAsIn, isOneRoleCard, isOneRoleRun } from './core/decisions/built-as.ts';
import type { Progress } from './core/decisions/history.ts';
import { leftToUser, notStarted, withDetails } from './core/decisions/stops.ts';
import { whyNotBuildable } from './core/decisions/type-stops.ts';
import { askedOn } from './core/project/comment-ticket.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { failureForTheWatcher } from './failures.ts';
import { dropFix, type FinishedCard } from './finished-cards.ts';
import { lostBranch } from './lost-work.ts';
import { onBase, projectBranchIn } from './on-base.ts';
import { dropRunOfUser, factsOfRun } from './one-role-runs.ts';
import { readRepoSettings } from './repo-settings.ts';
import { endLastBuild, holdOrBlock, restoreCard } from './restored-card.ts';
import { reasonOf } from './session-result.ts';
import { goOnWith, takenOffDocsOnly } from './stopped-cards.ts';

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
  if (isOneRoleRun(stopped.progress.events) && !isOneRoleCard(card)) {
    await dropRunOfUser(o, m, ctx, card);
    return null;
  }
  const { answersBefore } = stopped;
  const botId = o.keys.botUser()!.id;
  const answers = answersBefore === null ? [] : answersIn(await ctx.board.comments(card), botId, answersBefore);
  const progress = await progressToClaim(ctx, card, stopped.progress);
  if (progress === null) return null;
  // No request after this one: a failure in between would lose the card, which is no longer held.
  // The move out of Blocked can be from this poll, which reset the budgets before it.
  resetAnswered(o, [card]);
  m.stoppedCards.delete(card.id);
  m.saidToGoOn.delete(card.id);
  return heldBuild(o, m, ctx, card, goOnWith({ ...stopped, progress }, answers));
}

async function claimFinished(
  o: CycleOptions,
  m: Memo,
  ctx: Ctx,
  card: Card,
  finished: FinishedCard,
): Promise<CardBuild | null> {
  const progress = await progressToClaim(ctx, card, finished.progress);
  if (progress === null) return null;
  // The move can be from this poll, which reset the budgets before it.
  resetAnswered(o, [card]);
  m.saidToGoOn.delete(card.id);
  return fixBuild(o, m, ctx, card, finished, progress);
}

// Null when the user has moved the card since the board was read: then the next poll sees where it is.
async function progressToClaim(ctx: Ctx, card: Card, progress: Progress): Promise<Progress | null> {
  if (!builtAsIn(progress.events).docsOnly) {
    return (await ctx.board.columnOf(card.id)) === COLUMN.inProgress ? progress : null;
  }
  // The labels are read after the user's answers, as the user takes the label off before they answer.
  const now = await ctx.board.findCard(card.id);
  return now?.column === COLUMN.inProgress ? takenOffDocsOnly(progress, now.labels) : null;
}

// A new build in place of the team's lost work is the user's to ask for.
async function factsOrLostBranch(o: CycleOptions, ctx: Ctx, card: Card): Promise<CardFacts | NeedsYou> {
  const facts = await factsOrProblem(o, ctx, card);
  if ('happened' in facts || isOneRoleCard(card)) return facts;
  return (await lostBranch(o, ctx, card, await ctx.board.comments(card))) ?? facts;
}

async function factsOrProblem(o: CycleOptions, ctx: Ctx, card: Card): Promise<CardFacts | NeedsYou> {
  try {
    const { type, labels, description, column } = card;
    const isOneRole = isOneRoleCard(card);
    const place = { column, isUnderAnotherCard: !isOneRole && isUnderAnotherCard(card, ctx.cards, ctx.subTickets) };
    const notBuildable = whyNotBuildable({ type, labels, description, ...place });
    if (notBuildable !== null) return notBuildable;
    const criteria = isOneRole ? [] : criteriaOf(card.description);
    if ('refused' in criteria) return notStarted(withDetails('temper cannot read what to build', [criteria.refused]));
    return await repoFactsOrProblem(o, ctx, card, criteria);
  } catch (err) {
    if (failureForTheWatcher(err) !== null) throw err;
    return notStarted(withDetails('temper could not look at the repo', [reasonOf(err, o)]));
  }
}

async function repoFactsOrProblem(
  o: CycleOptions,
  ctx: Ctx,
  card: Card,
  criteria: string[],
): Promise<CardFacts | NeedsYou> {
  ctx.host.fetch();
  if (isOneRoleCard(card)) return factsOfRun(o, ctx, card);
  const base = await baseOf(o, ctx, card);
  if (askedOn(card.description) !== null) clearRun(o, ctx, card);
  const branch = existingBranch(ctx, card);
  if (branch !== null) {
    const happened = `This card already has the branch ${branch}, from earlier work.`;
    return leftToUser(happened, branch, projectBranchIn(onBase(ctx, base)));
  }
  const settings = readRepoSettings(ctx.host, base, { needsQa: !builtAs(card)?.docsOnly });
  if ('refused' in settings) return notStarted(withDetails('The repo is not ready for temper', [settings.refused]));
  return { names: cardNames(card), criteria, settings, base };
}

// Gives whether the card is held or Blocked now.
async function restoreUnlessHeld(o: CycleOptions, m: Memo, ctx: Ctx, card: Card): Promise<boolean> {
  if (m.stoppedCards.has(card.id) || m.finishedCards.has(card.id)) return false;
  const restored = await restoreCard(o, ctx, card);
  if (restored === null) return false;
  await holdOrBlock(o, m, ctx, card, restored);
  return true;
}
