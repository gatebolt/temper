import type { PrComment } from '../types.ts';
import { isByTemper, markIn, markText, type PrReply, type ReplyMark } from './reply-mark.ts';

export type Promised = { ids: readonly string[]; isChanged: boolean };

export function newComments(all: readonly PrComment[], taken: readonly string[]): PrComment[] {
  const known = new Set([...taken, ...marksOfReplies(all).flatMap(({ ids }) => ids)]);
  return all.filter(({ id, text }) => !isByTemper(text) && !known.has(id));
}

export function promisedComments(all: readonly PrComment[]): Promised | null {
  const marks = marksOfReplies(all);
  const newestRead = marks.findLastIndex(({ moment }) => moment === 'read');
  if (newestRead === -1) return null;
  const { ids } = marks[newestRead];
  const later = marks.slice(newestRead + 1);
  if (later.some((mark) => closesPromise(mark, ids))) return null;
  return { ids, isChanged: later.some(({ moment }) => moment.startsWith('changed-')) };
}

export function isPosted(all: readonly PrComment[], { mark }: PrReply): boolean {
  return marksOfReplies(all).some((posted) => markText(posted) === mark);
}

function marksOfReplies(all: readonly PrComment[]): ReplyMark[] {
  return all.flatMap(({ text }) => (isByTemper(text) ? (markIn(text) ?? []) : []));
}

function closesPromise({ moment, ids }: ReplyMark, promised: readonly string[]): boolean {
  return (moment === 'ready' || moment === 'restarted') && promised.every((id) => ids.includes(id));
}
