import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import { questionAbout } from '../team/core/project/tree-questions.ts';
import { treeProblems, type TreeProblem } from '../team/core/project/tree.ts';
import { inOneLine, type NeedsYou } from '../team/core/ticket/needs-you.ts';
import { columnBeforeTemper } from '../team/moved-on.ts';
import { withJsonForms } from '../transcripts.ts';
import { COLUMN, isInPausedTree, ON_HOLD, treeOf } from '../workflow.ts';
import { standingNeedsYou } from './answers.ts';
import { block } from './block.ts';
import { redactedCardLink } from './card-link.ts';
import { loadBoardState, saveBoardState } from './card-state.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import { cardsOn } from './sub-tickets.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// The user may still be writing on the card, or one list of cards may lack a card.
const ASK_AFTER_MS = 60_000;

// Frees each card that the user has put right, and asks about each mistake that keeps a project from being built.
// A run of an Initiative goes on although the tree has a mistake, and temper asks once the run is over.
export async function askAboutTrees(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void> {
  const isOnRun = (id: string) => m.build?.card.id === id || m.stoppedCards.has(id);
  await freeCardsPutRight(o, ctx);
  const problems = treeProblems(ctx.cards).filter(({ cardId }) => !isOnRun(cardId));
  forgetMistakesPutRight(m, ctx, problems);
  for (const problem of problems) {
    const card = cardById(ctx.cards, problem.cardId) as Card;
    await onCard(o, card.ticket, () => unlessItFails(o, card, () => askOnce(o, m, ctx, card, problem)));
  }
}

async function freeCardsPutRight(o: CycleOptions, ctx: Ctx): Promise<void> {
  const problems = treeProblems(ctx.cards);
  for (const id of blockedByTemper(o, ctx)) {
    const card = cardById(ctx.cards, id);
    if (card === undefined) {
      await onCard(o, id, async () => {
        if ((await ctx.board.columnOf(id)) === null) forgetBlocked(o, ctx, id);
      });
    } else if (card.column !== COLUMN.blocked) {
      forgetBlocked(o, ctx, id);
    } else if (problemOn(id, problems) === undefined) {
      await onCard(o, card.ticket, () => unlessItFails(o, card, () => freeUnlessWrong(o, ctx, card)));
    }
  }
}

async function freeUnlessWrong(o: CycleOptions, ctx: Ctx, card: Card): Promise<void> {
  // One list can lack the card with the mistake.
  const { cards } = await cardsOn(ctx.board);
  if (cardById(cards, card.id) === undefined || problemOn(card.id, treeProblems(cards)) !== undefined) return;
  const column = await columnBeforeTemper(o, ctx.board, card.id);
  if (column !== null) {
    await ctx.board.moveCard(card.id, column, 'Nothing holds this project up any more: temper goes on with it');
    card.column = column;
  }
  forgetBlocked(o, ctx, card.id);
}

function forgetMistakesPutRight({ treeMistakes }: Memo, { cards }: Ctx, problems: readonly TreeProblem[]): void {
  for (const { id } of cards) if (problemOn(id, problems) === undefined) treeMistakes.delete(id);
}

async function askOnce(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, problem: TreeProblem): Promise<void> {
  const needs = questionAbout(problem, ctx.cards, (one) => redactedCardLink(o, ctx, one));
  if (ON_HOLD.has(card.column) && !holdsReadyCards(problem, ctx.cards)) {
    const where = `temper asks nothing on this card while it is in ${card.column}`;
    o.noteOnce(`${card.ticket} watch: note — ${where}: ${inOneLine(needs.happened)}`);
    return;
  }
  const isBlocked = card.column === COLUMN.blocked;
  // Without temper's own mark, the user Blocked it, or it waits for something else.
  if (isBlocked && !blockedByTemper(o, ctx).includes(card.id)) return;
  const mistakes = JSON.stringify(problem.mistakes);
  if (isInPausedTree(card, ctx.cards) || !isTimeToAsk(o, m, card, mistakes)) return;
  if (!isBlocked || !(await isAskedOnCard(o, ctx, card, needs))) {
    if (!(await isStillSo(ctx, card, mistakes))) return;
    // Before the move, as Kaneo can make it and then fail.
    rememberBlocked(o, ctx, card.id);
    await block(o, ctx, card, needs);
    card.column = COLUMN.blocked;
  }
  m.treeMistakes.set(card.id, { mistakes, since: o.now(), isAsked: true });
}

function holdsReadyCards({ holdsId }: TreeProblem, cards: Card[]): boolean {
  const [, ...below] = treeOf(cardById(cards, holdsId) as Card, cards);
  return below.some(({ column }) => column === COLUMN.ready);
}

// Starts the minute for mistakes that are new, and for a card that the user moved out of Blocked as it was.
function isTimeToAsk(o: CycleOptions, { treeMistakes }: Memo, { id, column }: Card, mistakes: string): boolean {
  const seen = treeMistakes.get(id);
  if (seen?.mistakes !== mistakes || (seen.isAsked && column !== COLUMN.blocked)) {
    treeMistakes.set(id, { mistakes, since: o.now(), isAsked: false });
    return false;
  }
  return !seen.isAsked && o.now() - seen.since >= ASK_AFTER_MS;
}

// The steps count too: they name the cards, which `happened` does not always do.
async function isAskedOnCard(o: CycleOptions, { board }: Ctx, card: Card, needs: NeedsYou): Promise<boolean> {
  const asked = standingNeedsYou(await board.comments(card), o.keys.botUser()!.id);
  const forms = withJsonForms(o.secrets());
  const texts = [needs.happened, ...needs.choices[0].steps].map((text) => redact(text, forms));
  return asked !== null && texts.every((text) => asked.includes(text));
}

// The user may have moved the card or put it right since the board was read.
async function isStillSo({ board }: Ctx, { id, column }: Card, mistakes: string): Promise<boolean> {
  const { cards } = await cardsOn(board);
  const problem = problemOn(id, treeProblems(cards));
  return cardById(cards, id)?.column === column && JSON.stringify(problem?.mistakes) === mistakes;
}

const cardById = (cards: readonly Card[], id: string) => cards.find((card) => card.id === id);
const problemOn = (id: string, problems: readonly TreeProblem[]) => problems.find(({ cardId }) => cardId === id);

const blockedByTemper = (o: CycleOptions, ctx: Ctx): string[] => loadBoardState(o, ctx).blockedByRule ?? [];

// The state is read again at each write, as a Block writes in it too.
function saveBlocked(o: CycleOptions, ctx: Ctx, ids: string[]): void {
  saveBoardState(o, ctx, { ...loadBoardState(o, ctx), blockedByRule: ids });
}

function rememberBlocked(o: CycleOptions, ctx: Ctx, id: string): void {
  saveBlocked(o, ctx, [...new Set([...blockedByTemper(o, ctx), id])]);
}

function forgetBlocked(o: CycleOptions, ctx: Ctx, id: string): void {
  saveBlocked(
    o,
    ctx,
    blockedByTemper(o, ctx).filter((one) => one !== id),
  );
}
