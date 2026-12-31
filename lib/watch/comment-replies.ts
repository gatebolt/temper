// What temper says on a pull request of a project about a ticket that it made of the comments there.
import type { Card } from '../board.ts';
import type { GitHost } from '../githost/github.ts';
import { numberInPrLine } from '../pr-line.ts';
import { askedOn, whatWasUnderstood } from '../team/core/project/comment-ticket.ts';
import { isEndTold, isPosted, namedInReplies, withWaiting } from '../team/core/pull-request/new-comments.ts';
import type { PrReply } from '../team/core/pull-request/reply-mark.ts';
import {
  endedReply,
  madeReply,
  needsUserReply,
  understoodReply,
  type AskedTicket,
} from '../team/core/pull-request/ticket-replies.ts';
import { questionIn } from '../team/core/ticket/needs-you.ts';
import type { PrComment } from '../team/core/types.ts';
import { publicWords, redactedComments } from '../team/pull-request-replies.ts';
import { botId } from '../team/restored-card.ts';
import { COLUMN } from '../workflow.ts';
import { needsYouStandsSince, standingNeedsYou } from './answers.ts';
import { redactedCardLink } from './card-link.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

export type Stage = 'made' | 'asks' | 'understood' | 'done';
// The comments on one pull request, read once in a poll, and with what temper has said since.
export type Thread = { comments(): readonly PrComment[]; post(reply: PrReply): void };
type Speaking = { o: CycleOptions; m: Memo; ctx: Ctx; thread: Thread };

export function threadOn({ conversation }: GitHost, number: number): Thread {
  let read: PrComment[] | null = null;
  const comments = () => (read ??= conversation.comments(number));
  return {
    comments,
    post(reply) {
      conversation.post(number, reply.text);
      read = withWaiting(comments(), [reply]);
    },
  };
}

export function stageOf({ column, description }: Pick<Card, 'column' | 'description'>): Stage {
  if (column === COLUMN.done) return 'done';
  if (whatWasUnderstood(description)?.asksFor === 'change') return 'understood';
  return column === COLUMN.blocked ? 'asks' : 'made';
}

// What is owed follows from the card, and what was said from the marks on GitHub, so nothing is lost with temper's
// memory, and nothing is said twice when an answer of GitHub is lost.
export async function sayStage({ o, m, ctx, thread }: Speaking, ticket: Card, stage: Stage): Promise<void> {
  if (m.commentTickets.get(ticket.id) === stage) return;
  const ids = askedOn(ticket.description)?.ids ?? [];
  const asked = () => {
    const comments = thread.comments().filter(({ id }) => ids.includes(id));
    return { ids, card: redactedCardLink(o, ctx, ticket), comments: redactedComments(comments, o) };
  };
  const replies = await repliesAt(stage, { o, ctx, ticket, ids, asked });
  if (replies === null) return;
  for (const reply of replies) if (!reply.isSaid(thread.comments())) thread.post(reply);
  m.commentTickets.set(ticket.id, stage);
}

// `asked` reads the pull request, so it is called only when there is something to say.
type OnTicket = { o: CycleOptions; ctx: Ctx; ticket: Card; ids: readonly string[]; asked: () => AskedTicket };
type Owed = PrReply & { isSaid(all: readonly PrComment[]): boolean };

// Null when it can't be told yet.
async function repliesAt(stage: Stage, on: OnTicket): Promise<Owed[] | null> {
  const { ids, asked } = on;
  switch (stage) {
    case 'made': {
      const isSaid = (all: readonly PrComment[]) => ids.every((id) => namedInReplies(all).has(id));
      return [{ ...madeReply(asked()), isSaid }];
    }
    case 'asks':
      return askingUser(on);
    case 'understood':
      return understood(on);
    case 'done':
      return ended(on);
  }
}

const saidOnce = (reply: PrReply): Owed => ({ ...reply, isSaid: (all) => isPosted(all, reply) });

// Null while the card has no NEEDS YOU: the user has put it in Blocked, or Kaneo has not taken the comment yet.
async function askingUser({ o, ctx, ticket, asked }: OnTicket): Promise<Owed[] | null> {
  const comments = await ctx.board.comments(ticket);
  const needsYou = standingNeedsYou(comments, botId(o));
  const since = needsYouStandsSince(comments, botId(o));
  if (needsYou === null || since === null) return null;
  const question = questionIn(needsYou);
  return [saidOnce(needsUserReply(asked(), since, question === null ? null : publicWords(question, o)))];
}

function understood({ o, ticket, asked }: OnTicket): Owed[] {
  const it = whatWasUnderstood(ticket.description);
  return it?.asksFor === 'change' ? [saidOnce(understoodReply(asked(), publicWords(it.understood, o)))] : [];
}

// Null while its own pull request is open, as the user can put the card in Done before they merge that.
function ended(on: OnTicket): Owed[] | null {
  const { o, ctx, ticket, ids, asked } = on;
  const number = numberInPrLine(ticket, ctx.host.repo);
  const state = number === null ? 'closed' : ctx.host.prState(number);
  if (state === 'open') return null;
  const it = whatWasUnderstood(ticket.description);
  const whyNothing = it?.asksFor === 'nothing' ? publicWords(it.understood, o) : null;
  const end = endedReply(asked(), { isMerged: state === 'merged', whyNothing });
  return [...understood(on), { ...end, isSaid: (all) => isEndTold(all, ids) }];
}
