import type { Card } from '../board.ts';
import type { PrRecord } from '../prs.ts';
import type { LandingFailure } from '../team/core/decisions/history.ts';
import { isRedChecksOn, redChecksText } from '../team/core/project/made-cards.ts';
import { isProjectOver } from '../team/core/project/tree.ts';
import { makeCardOnce, mayBeHalfMade, type WantedCard } from '../team/made-cards.ts';
import { COLUMN } from '../workflow.ts';
import { redactedCardLink } from './card-link.ts';
import { isFollowed, type Sent } from './card-speaker.ts';
import { lastQaCardOf, refresh } from './sub-tickets.ts';
import type { Ctx, CycleOptions } from './types.ts';

type OnBoard = { o: CycleOptions; ctx: Ctx };
type CiFailed = Extract<LandingFailure, { reason: 'ci-failed' }>;

// Each fix makes a new commit that can be red again, so after this many the user is asked.
const MOST_BUG_CARDS = 2;

// The checks of a project's last pull request are red: a Bug card for its team, which has no other way to work on it.
// `checks` and `log` have no secrets in them.
export async function makeBugOfRedChecks(
  { o, ctx }: OnBoard,
  initiative: Card,
  { number, url }: PrRecord,
  { commit, checks, log }: CiFailed,
): Promise<Sent> {
  if (!isFollowed(initiative)) return { isSent: false, whyNot: null };
  await refresh(ctx);
  const isOfCommit = (card: Card) => isRedChecksOn(number, card, commit);
  const made = ctx.cards.filter((card) => isRedChecksOn(number, card));
  if (!made.some(isOpen) && (made.some(isOfCommit) || made.length >= MOST_BUG_CARDS)) {
    const links = made.map((card) => redactedCardLink(o, ctx, card)).join(', ');
    return { isSent: false, whyNot: `the checks are still red after ${links}` };
  }
  // Whatever its commit, one that is open is for the same trouble.
  const isIt = (card: Card) => isRedChecksOn(number, card) && (isOpen(card) || isOfCommit(card));
  const bug = await makeBug({ o, ctx }, initiative, { ...redChecksText({ number, url, commit, checks, log }), isIt });
  await refresh(ctx);
  // An open card of the project would keep it from being over.
  if (isProjectOver(initiative, ctx.cards)) {
    const why = `${redactedCardLink(o, ctx, bug)} is for them, but is not a part of this project any more`;
    return { isSent: false, whyNot: why };
  }
  o.post(`${initiative.ticket} watch: the checks of ${url} are red — ${bug.ticket} fixes them`);
  return { isSent: true, whyNot: null };
}

// The checks aren't looked at again while the project has an open card, so nothing else finishes one.
export async function finishBugOfRedChecks({ o, ctx }: OnBoard, initiative: Card, { number }: PrRecord): Promise<void> {
  const bug = ctx.cards.find((card) => isRedChecksOn(number, card) && isOpen(card) && mayBeHalfMade(card));
  if (bug !== undefined) await makeBug({ o, ctx }, initiative, { ...bug, isIt: ({ id }) => id === bug.id });
}

const isOpen = ({ column }: Card): boolean => column !== COLUMN.done;

async function makeBug(
  { o, ctx }: OnBoard,
  initiative: Card,
  { title, description, isIt }: Pick<WantedCard, 'title' | 'description' | 'isIt'>,
): Promise<Card> {
  const blocks = await lastQaCardOf(ctx, initiative);
  ctx.dirty = true;
  const reopensDone = (made: Card) => redactedCardLink(o, ctx, made);
  const wanted = { title, description, isIt, type: 'bug', parent: initiative, blocks, reopensDone };
  return makeCardOnce(ctx.board, wanted);
}
