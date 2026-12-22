import type { About, HandoffName, Note, Party, Refusal, Role, RoleContext, TaskRef } from './types.ts';

export const HEADER_SHAPES = {
  from: '<your role>',
  to: '<who reads it>',
  about: '<the whole card or task n>, round <r>',
} as const;
export type HeaderKey = keyof typeof HEADER_SHAPES;
export const HEADER_KEYS = Object.keys(HEADER_SHAPES) as HeaderKey[];
export type StartingKey = HeaderKey | 'summary';

export const STUCK_READER: Party = 'watcher';

// These notes are about someone's work, which need not be the session's own.
const REASONS_ANSWERED_ABOUT_THE_NOTE: readonly Note['reason'][] = ['question', 'investigate', 'quiet-session'];

export function startingLine(key: StartingKey, value: string): string {
  return `${key}: ${value}`;
}

export function expectedLine(key: StartingKey, value: string): Refusal {
  return { refused: `${key}: expected "${startingLine(key, value)}"` };
}

export function headerLines(header: { from: Party; to: Party; about: About }): string[] {
  const values: Record<HeaderKey, string> = { from: header.from, to: header.to, about: aboutText(header.about) };
  return HEADER_KEYS.map((key) => startingLine(key, values[key]));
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
  return role === 'researcher' && cardType === 'spike' ? 'user' : 'watcher';
}
