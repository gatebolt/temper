// Every text comes in redacted.
import type { PrComment } from '../types.ts';
import { DONT_MERGE, listOfQuestions, marked, quoted, sentence } from './replies.ts';
import { TEMPER_SPEAKS, type Moment, type PrReply } from './reply-mark.ts';

// `card`: the finished link. `comments`: those of `ids` that are still on GitHub.
// `isMerged`: the pull request that they are on.
export type AskedTicket = { card: string; ids: readonly string[]; comments: readonly PrComment[]; isMerged: boolean };
// The last QA card, when it is in Done and so doesn't run again. `card`: the finished link.
export type QaCardInDone = { card: string; isByUser: boolean };

const dontMerge = ({ isMerged }: AskedTicket): string => (isMerged ? '' : ` ${DONT_MERGE}`);

export function madeReply(ticket: AskedTicket): PrReply {
  const next = 'The Tech lead reads it first, and I say here what we understood.';
  return replyAbout(ticket, 'made', [`I made ${ticket.card} of this. ${next}${dontMerge(ticket)}`]);
}

// `questions`: one on each line. Null when the ticket has stopped for another reason, which only the card may show.
export function needsUserReply(ticket: AskedTicket, at: number, questions: string | null): PrReply {
  const { card } = ticket;
  const moment = `stopped-${at}` as const;
  if (questions === null) {
    return replyAbout(ticket, moment, [`${card} has stopped and needs you. Its NEEDS YOU says why.`]);
  }
  const asks = 'before anything is built, I need an answer from you:';
  const whereTo = `Answer on ${card}. A new comment here becomes a ticket of its own.`;
  const [first = '', ...others] = questions.split('\n').filter((line) => line.trim() !== '');
  return others.length === 0
    ? replyAbout(ticket, moment, [`${asks} ${sentence(first)} ${whereTo}`])
    : replyAbout(ticket, moment, [asks, listOfQuestions([first, ...others]), whereTo]);
}

export function understoodReply(ticket: AskedTicket, understood: string): PrReply {
  const next = `The team builds it on ${ticket.card}. Is that wrong? Say so in a new comment.${dontMerge(ticket)}`;
  return replyAbout(ticket, 'read', [`We understood: ${sentence(understood)} ${next}`]);
}

export function mergedReply(ticket: AskedTicket, qaCard: QaCardInDone | null): PrReply {
  return replyAbout(ticket, 'ready', [`${ticket.card} is in the project now. ${whenItIsTested(qaCard)}`]);
}

function whenItIsTested(qaCard: QaCardInDone | null): string {
  if (qaCard === null) return 'All e2e tests run again before this is ready to merge.';
  const byWhom = qaCard.isByUser ? ', as you moved it there' : '';
  return `${qaCard.card} stays in Done${byWhom}, so the e2e tests don't run again. To run them, move that card to Ready.`;
}

// `why`: what temper understood when nothing had to change.
export function unchangedReply(ticket: AskedTicket, why: string | null): PrReply {
  const because = why === null ? '' : ` ${sentence(why)}`;
  return replyAbout(ticket, 'ready', [`${ticket.card} is Done, and nothing was changed for it.${because}`]);
}

function replyAbout(
  { ids, comments }: AskedTicket,
  moment: Moment,
  [first, ...others]: [string, ...string[]],
): PrReply {
  return marked({ moment, ids, unclear: [] }, [`${TEMPER_SPEAKS} ${first}`, ...others], comments.map(quoted));
}
