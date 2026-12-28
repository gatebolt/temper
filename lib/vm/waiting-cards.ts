import type { WayOn } from '../team/core/decisions/ways-on.ts';
import type { StatusFile } from '../watch/types.ts';
import type { Vm } from './context.ts';
import { readStatus } from './service.ts';

const SECONDS_TO_WAIT = 30;

type Waiting = NonNullable<StatusFile['waitsForUser']>;

export function needsInWords(needs: WayOn | null): string {
  if (needs === 'answer') return 'answer its question';
  return needs === 'ready' ? 'move it to Ready' : 'see the card';
}

export const waitingInWords = ({ ticket, needs }: Waiting[number]) => `${ticket} (${needsInWords(needs)})`;

// Which cards wait for the user, in one line. `startedAt`: only a report from then on counts, as an older one is of the
// last watcher.
export async function waitingCards(vm: Vm, startedAt: number | null): Promise<string> {
  for (let waited = 0; ; waited += 1) {
    const waiting = reportedSince(vm, startedAt);
    if (waiting !== null) return listed(waiting);
    if (waited === SECONDS_TO_WAIT) {
      return "The boards aren't read yet. temper status shows soon which cards wait for you.";
    }
    await vm.sleep(1000);
  }
}

// Null until the watcher has read each board. A report of an older temper has no such list.
function reportedSince(vm: Vm, startedAt: number | null): Waiting | null {
  const report: Partial<StatusFile> | null = readStatus(vm);
  if (startedAt !== null && !(Date.parse(report?.updatedAt ?? '') >= startedAt)) return null;
  return report?.waitsForUser ?? null;
}

const listed = (waiting: Waiting) =>
  waiting.length === 0 ? 'No card waits for you.' : `Waiting for you: ${waiting.map(waitingInWords).join(', ')}.`;
