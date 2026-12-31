// What temper says on a project's pull request about the ticket that it made of the comments there. Every text comes in
// redacted.
import type { PrComment } from '../types.ts';
import { DONT_MERGE, listOfQuestions, marked, quoted, sentence } from './replies.ts';
import { TEMPER_SPEAKS, type Moment, type PrReply } from './reply-mark.ts';

// `card`: the finished link. `comments`: those of `ids` that are still on GitHub.
export type AskedTicket = { card: string; ids: readonly string[]; comments: readonly PrComment[] };
// `whyNothing`: what temper understood when nothing had to change.
type Ended = { isMerged: boolean; whyNothing: string | null };

export function madeReply(ticket: AskedTicket): PrReply {
  const next = 'The Tech lead reads it first, and I say here what we understood.';
  return replyAbout(ticket, 'seen', [`I made ${ticket.card} of this. ${next} ${DONT_MERGE}`]);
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
  const next = `The team builds it on ${ticket.card}. Is that wrong? Say so in a new comment.`;
  return replyAbout(ticket, 'read', [`We understood: ${sentence(understood)} ${next}`]);
}

export function endedReply(ticket: AskedTicket, { isMerged, whyNothing }: Ended): PrReply {
  const { card } = ticket;
  if (isMerged) {
    const next = 'All e2e tests run again before this is ready to merge.';
    return replyAbout(ticket, 'ready', [`${card} is in the project now. ${next}`]);
  }
  const why = whyNothing === null ? '' : ` ${sentence(whyNothing)}`;
  return replyAbout(ticket, 'ready', [`${card} is Done, and nothing was changed for it.${why}`]);
}

function replyAbout(
  { ids, comments }: AskedTicket,
  moment: Moment,
  [first, ...others]: [string, ...string[]],
): PrReply {
  return marked({ moment, ids, unclear: [] }, [`${TEMPER_SPEAKS} ${first}`, ...others], comments.map(quoted));
}
