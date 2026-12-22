import type { About, Party, TaskRef } from './types.ts';

export function headerLines({ from, to, about }: { from: Party; to: Party; about: About }): string[] {
  return [`from: ${from}`, `to: ${to}`, `about: ${aboutText(about)}`];
}

export function aboutText({ role, task, round }: About): string {
  const work = `${taskText(task)}, round ${round}`;
  return role === null ? work : `${role}, ${work}`;
}

export function taskText(task: TaskRef): string {
  return task === 'card' ? 'the whole card' : `task ${task}`;
}
