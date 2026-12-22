import type { About, HandoffName, Note, Party, Role, RoleContext, TaskRef } from './types.ts';

export const HEADER_KEYS = ['from', 'to', 'about'] as const;
export type HeaderKey = (typeof HEADER_KEYS)[number];

export const STUCK_READER: Party = 'watcher';

// These notes are about someone's work, which need not be the session's own.
const REASONS_ANSWERED_ABOUT_THE_NOTE: readonly Note['reason'][] = [
  'question',
  'investigate',
  'quiet-session',
  'decision-needed',
];

export function headerLines({ from, to, about }: { from: Party; to: Party; about: About }): string[] {
  const values: Record<HeaderKey, string> = { from, to, about: aboutText(about) };
  return HEADER_KEYS.map((key) => headerLine(key, values[key]));
}

export function headerLine(key: HeaderKey, value: string): string {
  return `${key}: ${value}`;
}

export function aboutText({ role, task, round }: About): string {
  const work = `${taskText(task)}, round ${round}`;
  return role === null ? work : `${role}, ${work}`;
}

export function taskText(task: TaskRef): string {
  return task === 'card' ? 'the whole card' : `task ${task}`;
}

export function expectedAbout({ task, round }: Pick<HandoffName, 'task' | 'round'>, note: Note | null): About {
  return note !== null && REASONS_ANSWERED_ABOUT_THE_NOTE.includes(note.reason)
    ? note.about
    : { role: null, task, round };
}

export function replyTo(role: Role, { cardType, note }: RoleContext): Party {
  if (note?.reason === 'question') return note.from;
  return role === 'researcher' && cardType === 'spike' && note === null ? 'user' : 'watcher';
}
