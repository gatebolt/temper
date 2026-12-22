import { startingLine } from '../../lib/team/core/parties.ts';
import type { Party, Role } from '../../lib/team/core/types.ts';

type Start = { to?: Party; about?: string; summary?: string };

export function startLines(role: Role, start: Start = {}): string[] {
  const { to = 'watcher', about = 'the whole card, round 1', summary = 'Did the job.' } = start;
  return [startingLine('from', role), startingLine('to', to), startingLine('about', about), `summary: ${summary}`];
}
