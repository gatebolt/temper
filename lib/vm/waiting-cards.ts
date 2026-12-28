import { loopAlive } from '../loop-lock.ts';
import type { WayOn } from '../team/core/decisions/ways-on.ts';
import { oneLine } from '../watch/text.ts';
import type { StatusFile } from '../watch/types.ts';
import type { Vm } from './context.ts';
import { isOlder, lockedWatcher } from './running-watcher.ts';
import { readStatus } from './service.ts';

const SECONDS_TO_WAIT = 30;
const NONE_ON_THOSE_READ = 'No card waits for you on the boards that temper could read.';

type Waiting = NonNullable<StatusFile['waitsForUser']>;

export function needsInWords(needs: WayOn | null): string {
  if (needs === 'answer') return 'answer its question';
  return needs === 'ready' ? 'move it to Ready' : 'see the card';
}

export const waitingInWords = ({ ticket, needs }: Waiting[number]) => `${ticket} (${needsInWords(needs)})`;

// Which cards wait for the user, in one line, and then a line for each board that was not read.
export async function waitingCards(vm: Vm): Promise<string[]> {
  for (let waited = 0; ; waited += 1) {
    const report = reportOfRunningWatcher(vm);
    if (report?.waitsForUser) return listed(report.waitsForUser, report.skipped ?? []);
    if (waited === SECONDS_TO_WAIT) {
      return ["The boards aren't read yet. temper status shows soon which cards wait for you."];
    }
    await vm.sleep(1000);
  }
}

// The last watcher's list lacks the card that its own stop Blocked.
function reportOfRunningWatcher(vm: Vm): Partial<StatusFile> | null {
  const watcher = lockedWatcher(vm.home);
  if (watcher === null || !loopAlive(watcher.pid)) return null;
  const report = readStatus(vm);
  return isOlder(report, watcher) ? null : report;
}

function listed(waiting: Waiting, notRead: StatusFile['skipped']): string[] {
  const boards = notRead.map(({ name, reason }) => oneLine(`Not read: ${name}: ${reason}`));
  if (waiting.length > 0) return [`Waiting for you: ${waiting.map(waitingInWords).join(', ')}.`, ...boards];
  return [boards.length === 0 ? 'No card waits for you.' : NONE_ON_THOSE_READ, ...boards];
}
