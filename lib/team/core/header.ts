import type { About, HandoffName, Note, Party, Role, RoleContext, TaskRef } from './types.ts';

export const HEADER_KEYS = ['from', 'to', 'about'] as const;

export const STUCK_READER: Party = 'watcher';

// These notes are about someone's work, which need not be the session's own.
const REASONS_ANSWERED_ABOUT_THE_NOTE: readonly Note['reason'][] = [
  'question',
  'investigate',
  'quiet-session',
  'decision-needed',
];

export function headerLines({ from, to, about }: { from: Party; to: Party; about: About }): string[] {
  return [`from: ${from}`, toLine(to), aboutLine(about)];
}

export function toLine(to: Party): string {
  return `to: ${to}`;
}

export function aboutLine(about: About): string {
  return `about: ${aboutText(about)}`;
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
