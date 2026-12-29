import type { WhenFull } from '../decisions/when-full.ts';
import { atLineStart, partyInWords, taskText } from '../parties.ts';
import { ROLE_NAMES, type Role, type SessionResult, type TaskRef } from '../types.ts';

export type FullMemory = {
  at: number;
  role: Role;
  task: TaskRef;
  tokens: number | null; // null: not known
  limit: number;
  saved: string | null; // the commit with the unfinished work; null when the session left none
  did: WhenFull | 'role-had-ended' | 'role-was-stopped';
  result: string | null; // null: not known yet
};
export type Finished = Pick<FullMemory, 'role' | 'task'> & { split: { task: number; into: number } | null };

const SHORT_COMMIT = 7;
// Without its number, which differs once the block is on another ticket.
const FULL_AGAIN = 'its memory was full again: see the next block of the same role and task';

export function withFullMemory(before: readonly FullMemory[], newest: FullMemory): FullMemory[] {
  const closed = before.map((one) => (isSameWork(one, newest) ? withResult(one, FULL_AGAIN) : one));
  return [...closed, newest];
}

export function withResults(before: readonly FullMemory[], finished: Finished): FullMemory[] {
  return before.map((one) => {
    const result = resultFor(one, finished);
    return result === null ? one : withResult(one, result);
  });
}

function withResult(one: FullMemory, result: string): FullMemory {
  return { ...one, result: one.result ?? result };
}

function resultFor(one: FullMemory, finished: Finished): string | null {
  const { did, role, task } = one;
  const { split } = finished;
  if (split !== null && did === 'split' && task === split.task) return splitInWords(split);
  if (!isSameWork(one, finished)) return null;
  return `${did === 'fresh' ? `the fresh ${ROLE_NAMES[role]}` : partyInWords(role)} finished`;
}

function isSameWork(one: Pick<FullMemory, 'role' | 'task'>, other: Pick<FullMemory, 'role' | 'task'>): boolean {
  return one.role === other.role && one.task === other.task;
}

function splitInWords({ task, into }: { task: number; into: number }): string {
  if (into === 1) return `task ${task} stays as it is, as you decided`;
  const tasks = Array.from({ length: into }, (_, index) => task + index);
  return `task ${task} became tasks ${tasks.slice(0, -1).join(', ')} and ${tasks.at(-1)}`;
}

export function resultAtEnd(role: Role, result: SessionResult): string {
  return `${partyInWords(role)} ${howItEnded(result)}`;
}

function howItEnded(result: SessionResult): string {
  if (result.kind !== 'accepted') return 'ended without an accepted report';
  switch (result.handoff.kind) {
    case 'done':
      return 'finished';
    case 'question':
      return 'asked a question';
    case 'stuck':
      return 'got stuck';
  }
}

export function fullMemoryText(one: FullMemory, number: number, time: string): string {
  const { role, task, tokens, limit, saved, result } = one;
  return [
    `full: ${number}`,
    `time: ${time}`,
    `role: ${role}, ${taskText(task)}`,
    `size: ${tokens === null ? 'unknown' : `${tokens} tokens`}, limit ${limit}`,
    `saved: ${saved === null ? 'nothing' : `commit ${saved.slice(0, SHORT_COMMIT)}`}`,
    `temper did: ${whatTemperDid(one)}`,
    `result: ${result ?? 'not known yet'}`,
  ].join('\n');
}

function whatTemperDid({ did, role, task, saved }: FullMemory): string {
  switch (did) {
    case 'split':
      return `asked the Tech lead to split ${taskText(task)}`;
    case 'fresh':
      return `started a fresh ${ROLE_NAMES[role]}${saved === null ? '' : ' that goes on from the saved work'}`;
    case 'carry-on':
      return `let ${partyInWords(role)} go on past the limit`;
    case 'ask-user':
      return `stopped ${partyInWords(role)}, as only you can say how to go on`;
    case 'role-had-ended':
      return 'nothing, as the role had ended';
    case 'role-was-stopped':
      return 'nothing, as the role was being stopped already';
  }
}

export function wasFullInWords(worker: string, did: 'carry-on' | 'role-had-ended'): string {
  const who = atLineStart(worker);
  return did === 'carry-on'
    ? `${who} filled its memory, and goes on past the limit`
    : `${who} had filled its memory when it ended`;
}
