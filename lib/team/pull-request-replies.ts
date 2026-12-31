import os from 'node:os';
import type { Card } from '../board.ts';
import { firstLine } from '../watch/text.ts';
import type { CycleOptions, Memo } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import { openComments } from './core/decisions/comment-round.ts';
import type { CardEvent } from './core/decisions/history.ts';
import type { WayOn } from './core/decisions/ways-on.ts';
import { itemsOf } from './core/handoff-lines.ts';
import { inPublicWords } from './core/pull-request/public-words.ts';
import { changedReply, readReply, stoppedReply } from './core/pull-request/replies.ts';
import type { PrReply } from './core/pull-request/reply-mark.ts';
import { COMMENTS, commentAnswersIn } from './core/roles/comment-answers.ts';
import { COMMIT } from './core/roles/field-checks.ts';
import { inPublic, type NeedsYou } from './core/ticket/needs-you.ts';
import type { DoneHandoff, PrComment } from './core/types.ts';
import { redacted, redactedAll } from './session-result.ts';

type OnCard = { o: CycleOptions; m: Memo; card: Card };
type Events = readonly CardEvent[];
type Stop = { happened: string; questions: readonly string[]; needed: string };

// Fixed words, as the options of NEEDS YOU can hold paths and commands of the VM.
const NEEDED: Record<WayOn, string> = {
  answer: 'a comment there that starts with "Answer:", as its NEEDS YOU says',
  ready: 'put right what its NEEDS YOU names, then move it to Ready',
  'sub-ticket': 'a move of a sub-ticket, as its NEEDS YOU says',
  none: 'its NEEDS YOU says what you can do',
};

export function replyAfterRole({ o, m, card }: OnCard, events: Events): void {
  const reply = replyOfRound(o, events);
  if (reply !== null) queueReply(m, card.id, reply);
}

// Of the round that is the last event. The same each time, so its mark is the same too.
export function replyOfRound(o: CycleOptions, events: Events): PrReply | null {
  const last = events.at(-1);
  const comments = openComments(events);
  if (last?.kind !== 'round' || comments === null) return null;
  return replyTo(redactedComments(comments, o), last.handoff, o);
}

function replyTo(comments: readonly PrComment[], handoff: DoneHandoff, o: CycleOptions): PrReply | null {
  const { role, task, summary, fields } = handoff;
  if (fields[COMMENTS.key] !== undefined) {
    const answers = commentAnswersIn(handoff).map((answer) => ({ ...answer, words: publicWords(answer.words, o) }));
    return readReply(comments, answers, role === 'tech-writer' ? role : 'tech-lead');
  }
  const commit = role === 'engineer' && task === 'card' ? itemsOf(fields[COMMIT.key]).at(-1) : undefined;
  return commit === undefined ? null : changedReply(comments, { summary: publicWords(summary, o), commit });
}

export function replyAfterBlock(on: OnCard, events: Events, { happened, questions = [], wayOn }: NeedsYou): void {
  const told = publicWords(happened, on.o);
  replyAfterStop(on, events, {
    happened: questions.length === 0 ? inPublic(told) : firstLine(told),
    questions: questions.map((question) => publicWords(question, on.o)),
    needed: NEEDED[wayOn],
  });
}

// All that may stand on GitHub of what a role or a card says.
export function publicWords(text: string, o: CycleOptions): string {
  return inPublicWords(redacted(text, o), { home: o.home, hostName: os.hostname() });
}

// In Ready the next poll goes on by itself, and in Done nothing is posted.
export function replyAfterMove(on: OnCard, events: Events, column: string): void {
  if (column === COLUMN.ready || column === COLUMN.done) return;
  const needed = 'move it to Ready, and the team goes on';
  replyAfterStop(on, events, { happened: `the card was moved to ${column}`, questions: [], needed });
}

function replyAfterStop({ o, m, card }: OnCard, events: Events, stop: Stop): void {
  const comments = openComments(events);
  if (comments === null) return;
  queueReply(m, card.id, stoppedReply(comments, { at: o.now(), ticket: card.ticket, ...stop }));
}

// The ids stay as they are, as the marks on GitHub name them.
export function redactedComments(comments: readonly PrComment[], o: CycleOptions): PrComment[] {
  return comments.map(({ id, ...said }) => ({ id, ...redactedAll(said, o) }));
}

export function queueReply({ prReplies }: Memo, cardId: string, reply: PrReply): void {
  const waiting = prReplies.get(cardId) ?? [];
  if (waiting.some(({ mark }) => mark === reply.mark)) return;
  prReplies.set(cardId, [...waiting, reply]);
}
