import type { PrComment } from '../types.ts';
import { isByTemper, markIn, markText, type PrReply, type ReplyMark } from './reply-mark.ts';

export type Promised = { ids: readonly string[]; isChanged: boolean };

const ANSWERS_NOTHING = /^(?:stopped-|seen$)/;

export function newComments(all: readonly PrComment[], taken: readonly string[]): PrComment[] {
  const answered = marksOfReplies(all).filter(({ moment }) => !ANSWERS_NOTHING.test(moment));
  const known = new Set([...taken, ...answered.flatMap(({ ids }) => ids)]);
  return all.filter(({ id, text }) => !isByTemper(text) && !known.has(id));
}

// Whether temper's replies name each of these comments. A stop doesn't count: the team can start after it.
export function isToldOf(all: readonly PrComment[], ids: readonly string[]): boolean {
  const named = marksOfReplies(all).flatMap((mark) => (mark.moment.startsWith('stopped-') ? [] : mark.ids));
  return ids.every((id) => named.includes(id));
}

export function namedInReplies(all: readonly PrComment[]): ReadonlySet<string> {
  return new Set(marksOfReplies(all).flatMap(({ ids }) => ids));
}

// Not when temper has understood these comments again since it last said so, as their ticket can go on after its end.
export function isEndTold(all: readonly PrComment[], ids: readonly string[]): boolean {
  const saidOfThem = marksOfReplies(all).filter((mark) => ids.every((id) => mark.ids.includes(id)));
  return saidOfThem.findLast(({ moment }) => moment === 'read' || moment === 'ready')?.moment === 'ready';
}

export function promisedComments(all: readonly PrComment[]): Promised | null {
  const marks = marksOfReplies(all);
  const open = marks.flatMap(({ moment, ids }, at) => {
    const isClosed = marks.slice(at + 1).some((mark) => closesPromise(mark, ids));
    return moment === 'read' && !isClosed ? [{ at, ids }] : [];
  });
  if (open.length === 0) return null;
  const sinceOldest = marks.slice(open[0].at + 1);
  return {
    ids: [...new Set(open.flatMap(({ ids }) => ids))],
    isChanged: sinceOldest.some(({ moment }) => moment.startsWith('changed-')),
  };
}

// The comments whose newest answer by the team is a question.
export function openQuestions(all: readonly PrComment[]): PrComment[] {
  const reads = marksOfReplies(all).filter(({ moment }) => moment === 'read');
  return all.filter(({ id }) => reads.findLast(({ ids }) => ids.includes(id))?.unclear.includes(id));
}

// The waiting replies come after the posted comments, as if they were posted already.
export function withWaiting(posted: readonly PrComment[], waiting: readonly PrReply[]): PrComment[] {
  return [...posted, ...waiting.map(({ mark, text }) => ({ id: mark, author: 'temper', text, place: null }))];
}

export function isPosted(all: readonly PrComment[], { mark }: PrReply): boolean {
  return marksOfReplies(all).some((posted) => markText(posted) === mark);
}

// Not once "Ready to merge" names all of its comments: the user may have deleted it.
export function isOwed(all: readonly PrComment[], reply: PrReply): boolean {
  const ids = markIn(reply.mark)?.ids ?? [];
  return !isPosted(all, reply) && !marksOfReplies(all).some((mark) => closesPromise(mark, ids));
}

function marksOfReplies(all: readonly PrComment[]): ReplyMark[] {
  return all.flatMap(({ text }) => (isByTemper(text) ? (markIn(text) ?? []) : []));
}

function closesPromise({ moment, ids }: ReplyMark, promised: readonly string[]): boolean {
  return moment === 'ready' && promised.every((id) => ids.includes(id));
}
