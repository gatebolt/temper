import type { Card } from '../board.ts';
import { redactedCardLink } from '../watch/card-link.ts';
import { cardsOn, listAgain } from '../watch/sub-tickets.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import type { Build } from './build.ts';
import type { CardWorktree } from './card-types.ts';
import { testsPath } from './core/card-files.ts';
import { isQaRun } from './core/decisions/built-as.ts';
import { testsUnreadable } from './core/decisions/test-stops.ts';
import { WAY_ON } from './core/decisions/ways-on.ts';
import { journeysToRun, testsText, type UnreadableTests } from './core/project/e2e-tests.ts';
import type { Journey } from './core/project/journeys.ts';
import { doneSoFar } from './core/project/tree-questions.ts';
import { builtSoFar } from './core/ticket/built-so-far.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { redactedAll } from './session-result.ts';

// As the cards have them now.
export async function testsOnCards(o: CycleOptions, ctx: Ctx, card: Card): Promise<Journey[] | UnreadableTests> {
  await listAgain(ctx);
  const qaCard = ctx.cards.find(({ id }) => id === card.id) ?? card;
  return redactedAll(journeysToRun(qaCard, ctx.cards), o);
}

// None for a run that is not of a QA card.
export async function testsOfRun({ o, card, progress, worktree }: Build, ctx: Ctx): Promise<Journey[] | NeedsYou> {
  if (!isQaRun(progress.events)) return [];
  const tests = await testsOnCards(o, ctx, card);
  if (!('refused' in tests)) return tests;
  const needs = testsUnreadable(redactedCardLink(o, ctx, tests.card), tests.refused);
  return worktree === null ? { ...needs, wayOn: WAY_ON.notStarted } : needs;
}

// QA goes by the file, and not by the cards, which the user can edit while it runs.
export function keepTests(
  { onTeam, progress }: Build,
  worktree: CardWorktree,
  tests: readonly Journey[],
): Partial<Pick<Build, 'tests' | 'onTeam'>> {
  if (!isQaRun(progress.events)) return {};
  worktree.putBack(testsPath(onTeam.slug), testsText(tests));
  const criteria = tests.flatMap(({ steps }) => steps.map(({ id }) => id));
  return { tests, onTeam: { ...onTeam, criteria } };
}

// The cards are listed again, as a watcher that ends has none.
export async function builtOfCard({ card, progress }: Build, { board }: Ctx): Promise<string> {
  if (!isQaRun(progress.events)) return builtSoFar(progress);
  return doneSoFar(card, (await cardsOn(board)).cards);
}
