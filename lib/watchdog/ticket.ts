// The watchdog's ticket on a board: one per board, a checklist of what is wrong. Pure.
import { COLUMN } from '../workflow.ts';
import type { Issue } from './judge.ts';

export type Move = 'create' | 'update' | 'close' | 'none';

export const WATCHDOG_TITLE = 'Watchdog: temper needs a look';

export const issueText = (issue: Issue) =>
  issue.kind === 'watcher-frozen'
    ? `The watcher has not polled since ${issue.since}.`
    : `The session on ${issue.ticket ?? 'a card'} has been quiet since ${issue.since}.`;

// Open issues are unchecked, resolved ones checked.
export function ticketText(open: Issue[], resolved: Issue[]): string {
  return [
    'The watchdog keeps this list. It closes the card itself once everything is resolved.',
    '',
    ...open.map((issue) => `- [ ] ${issueText(issue)}`),
    ...resolved.map((issue) => `- [x] ${issueText(issue)}`),
    '',
  ].join('\n');
}

// A ticket in Done is closed for good: a new issue then makes a new ticket.
export function ticketMove(existing: { column: string } | null, open: Issue[]): Move {
  const isOpen = existing !== null && existing.column !== COLUMN.done;
  if (!isOpen) return open.length ? 'create' : 'none';
  return open.length ? 'update' : 'close';
}
