import type { CurrentCard, StatusFile } from '../watch/types.ts';
import type { Vm } from './context.ts';
import { afterCutOff } from './control.ts';
import { finishing } from './finishing.ts';
import { clearPause, readPause, takePause } from './pause.ts';
import type { Pause } from './pause.ts';
import { limited } from './programs.ts';
import {
  UNIT,
  activity,
  isEnabled,
  isWatcherUp,
  readStatus,
  serviceState,
  stateOf,
  switchService,
  unfit,
} from './service.ts';
import { atWork } from './show-stop.ts';
import { Cancelled } from './terminal.ts';

const POLL_MS = 2000;
const UP_SECONDS = 10;
const JOURNAL_LINES = 10;

const isOurs = (pause: Pause | null, by: Pause['by']) => pause?.by === by && pause.pid === process.pid;

// The pause that keeps cards from starting: the user's, or this command's own. Under the lock any other command's was left
// behind, and is replaced. It is read anew each time, since the user can make it theirs or end it meanwhile.
function hold(vm: Vm, by: Pause['by']): Pause {
  const pause = readPause(vm.home);
  if (pause && (pause.by === 'user' || isOurs(pause, by))) return pause;
  return takePause(vm.home, by, vm.now);
}

type Busy = { text: string; card: CurrentCard | null; stuckAtLimit: string | null };

// What the watcher is still at, or null when it is idle and, because of this pause, stays so.
async function busyWith(vm: Vm, { since }: Pause): Promise<Busy | null> {
  const active = await activity(limited(vm));
  // Between two restarts nothing runs, and a watcher that starts again finds the pause.
  if (!isWatcherUp(active)) return null;
  const report: (Partial<Omit<StatusFile, 'current'>> & { current?: CurrentCard | null }) | null = readStatus(vm);
  const card = report?.current;
  if (card) {
    const text = card.phase === 'land' ? `Waiting: ${atWork(card)}.` : `Waiting for ${card.ticket} to finish.`;
    return { text, card, stuckAtLimit: whatLimitHoldsUp(report?.waitsFor ?? null) };
  }
  if (report?.watcherPaused?.since === since) return null;
  const text = 'Waiting for the watcher to finish its round (up to a minute).';
  return { text, card: null, stuckAtLimit: null };
}

// A quiet role counts too: one that hangs ends only after a look, and that comes after the reset.
function whatLimitHoldsUp(waitsFor: StatusFile['waitsFor']): string | null {
  switch (waitsFor?.what) {
    case 'limit':
      return `${waitsFor.ticket} waits for your usage limit to reset`;
    case 'limit-at-look':
      return `the role at work on ${waitsFor.ticket} is quiet and can't be looked at before your usage limit resets`;
    default:
      return null;
  }
}

// Runs `fn` while no card is being built and none can start. The caller holds the lock. This command's
// pause ends with it, unless `keepPause` says that what it leaves must not run. With `now` it doesn't wait for the card at work.
// With `besideCard` a card may go on being built: it waits only until no other can start after it.
// With `givesUpAtLimit` it throws when the usage limit holds up the card, which can take a week.
export async function whileIdle<T>(
  vm: Vm,
  by: Exclude<Pause['by'], 'user'>,
  {
    now,
    besideCard = false,
    givesUpAtLimit = false,
    keepPause = () => false,
  }: { now: boolean; besideCard?: boolean; givesUpAtLimit?: boolean; keepPause?: () => boolean },
  fn: () => Promise<T>,
): Promise<T> {
  try {
    const said = new Set<string>();
    for (;;) {
      const pause = hold(vm, by);
      const found = now ? null : await busyWith(vm, pause);
      if (givesUpAtLimit && found?.stuckAtLimit) {
        throw new Error(`${found.stuckAtLimit}, and the next nightly run tries again`);
      }
      const busy = besideCard && found?.card ? null : found;
      // Once more: the user may have ended the pause and begun another meanwhile.
      if (busy === null && hold(vm, by).since === pause.since) break;
      // The round that ends after a card is not worth a line of its own.
      if (busy && !said.has(busy.text) && (busy.card || !said.size)) {
        vm.out(`${busy.text} Ctrl-C to cancel.`);
        if (busy.card) {
          vm.out(`To not wait, run it again with --now. The card is cut off: ${afterCutOff(busy.card)}.`);
        }
        said.add(busy.text);
      }
      await vm.sleep(POLL_MS);
    }
    if (vm.signal.aborted) throw new Cancelled();
    return await fn();
  } finally {
    if (isOurs(readPause(vm.home), by) && !keepPause()) clearPause(vm.home);
  }
}

// Runs `fn`, which `finishing` keeps going after Ctrl-C, and says so then: a second one would leave it undone.
export async function finishesFirst<T>(vm: Vm, fn: () => Promise<T>): Promise<T> {
  const say = () => vm.err('Finishing first. Ctrl-C once more ends this at once and can leave the watcher off.');
  vm.signal.addEventListener('abort', say);
  try {
    return await fn();
  } finally {
    vm.signal.removeEventListener('abort', say);
  }
}

// `off` is how `temper stop` leaves it.
export type Outcome = { state: 'up' | 'off' | 'missing' | 'down'; lines: string[] };

// Starts or restarts the watcher, unless it was switched off, and sees that it stays up. What systemd has now decides, as
// the user can stop it at any moment, this one included.
export async function bringUp(given: Vm, how: 'start' | 'restart'): Promise<Outcome> {
  const vm = finishing(given);
  const from = Math.floor(vm.now() / 1000);
  const lines: string[] = [];
  let wasEnabled = false;
  const isStopped = async () => wasEnabled && !(await isEnabled(vm));
  try {
    const state = await serviceState(vm);
    if (state === 'missing') return { state, lines };
    wasEnabled = await isEnabled(vm);
    if (!wasEnabled && (how === 'start' || state === 'stopped')) return { state: 'off', lines };
    const problem = unfit(vm.home);
    if (problem) return { state: 'down', lines: [problem] };
    await switchService(vm, how);
    // One that ends by itself stays `activating` for the unit's 30 s before its restart, so none is missed here.
    for (let n = 0; n < UP_SECONDS && !lines.length; n++) {
      await vm.sleep(1000);
      const active = await activity(vm);
      if (await isStopped()) {
        if (stateOf(active) === 'running') await switchService(vm, 'stop');
        return { state: 'off', lines };
      }
      if (active !== 'active') lines.push(`It ended within ${UP_SECONDS} seconds (${active}).`);
    }
  } catch (err) {
    // `temper stop` makes systemd drop a start that is still under way.
    if (await isStopped().catch(() => false)) return { state: 'off', lines: [] };
    lines.push((err as Error).message);
  }
  if (!lines.length) return { state: 'up', lines };
  const args = ['--user', '-u', UNIT, '--since', `@${from}`, '-n', String(JOURNAL_LINES), '--no-pager', '-o', 'cat'];
  const { stdout } = await vm.run('journalctl', args);
  // journalctl's own remarks, as `-- No entries --`.
  const logged = stdout.split('\n').filter((line) => line.trim() && !line.startsWith('-- '));
  return { state: 'down', lines: [...lines, ...logged] };
}

export function printDown(vm: Vm, what: string, { lines }: Outcome) {
  vm.err(`${what}, but the watcher doesn't stay up.`);
  for (const line of lines) vm.err(`  ${line}`);
  vm.err('temper logs shows more.');
}
