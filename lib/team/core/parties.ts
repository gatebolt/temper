import type { About, Party, TaskRef } from './types.ts';

export const HEADER_KEYS = ['from', 'to', 'about'] as const;
export type HeaderKey = (typeof HEADER_KEYS)[number];

export function headerLine(key: HeaderKey, value: string): string {
  return `${key}: ${value}`;
}

export function headerLines(header: { from: Party; to: Party; about: About }): string[] {
  const values: Record<HeaderKey, string> = { from: header.from, to: header.to, about: aboutText(header.about) };
  return HEADER_KEYS.map((key) => headerLine(key, values[key]));
}

export function aboutText({ role, task, round }: About): string {
  const work = `${taskText(task)}, round ${round}`;
  return role === null ? work : `${role}, ${work}`;
}

export function taskText(task: TaskRef): string {
  return task === 'card' ? 'the whole card' : `task ${task}`;
}
