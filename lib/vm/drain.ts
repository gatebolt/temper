// Waiting until no card is being built, and switching the watcher off and back on: what install, update and rotate share.
import path from 'node:path';
import type { CurrentCard, StatusFile } from '../watch.ts';
import type { Vm } from './context.ts';
import { atWork } from './control.ts';
import { clearPause, readPause, takePause } from './pause.ts';
import type { Pause } from './pause.ts';
import { limited } from './programs.ts';
import {
  UNIT,
  activity,
  isEnabled,
  readStatus,
  readUnit,
  serviceState,
  stateOf,
  switchService,
  unfit,
} from './service.ts';
import { Cancelled } from './terminal.ts';

// What the service ran before 0.18.0.
const OLD_SCRIPT = 'temper-watch';
const POLL_MS = 2000;
// A stop alone can take the 90 s systemd gives a service to end.
const FINISH_MS = 120_000;
const UP_SECONDS = 10;
const JOURNAL_LINES = 10;

// The same VM for what must be finished once the watcher is off: Ctrl-C ends none of it, so everything has a limit.
export const finishing = (vm: Vm): Vm => ({
  ...vm,
  run: (cmd, args, options) => vm.run(cmd, args, { timeoutMs: FINISH_MS, ...options, evenCancelled: true }),
  sleep: (ms) => vm.sleep(ms, { evenCancelled: true }),
});

const isOurs = (pause: Pause | null, by: Pause['by']) => pause?.by === by && pause.pid === process.pid;

// The pause that keeps cards from starting: the user's, or this command's own. Under the lock any other command's was left
// behind, and is replaced. It is read anew each time, since the user can make it theirs or end it meanwhile.
function hold(vm: Vm, by: Pause['by']): Pause {
  const pause = readPause(vm.home);
  if (pause && (pause.by === 'user' || isOurs(pause, by))) return pause;
  return takePause(vm.home, by, vm.now);
}

// Whether the watcher is from before 0.18.0, which writes no version and knows no pause.
export function isOld(vm: Vm): boolean {
  const report: Partial<StatusFile> | null = readStatus(vm);
  return report ? report.version === undefined : path.basename(readUnit(vm.home).script ?? '') === OLD_SCRIPT;
}

// What the watcher is still at, or null when it is idle and, because of this pause, stays so.
async function busyWith(vm: Vm, { since }: Pause): Promise<{ text: string; isCard: boolean } | null> {
  const active = await activity(limited(vm));
  // Between two restarts nothing runs, and a watcher that starts again finds the pause.
  if (stateOf(active) !== 'running' || active === 'activating') return null;
  const report: (Partial<Omit<StatusFile, 'current'>> & { current?: CurrentCard | null }) | null = readStatus(vm);
  const card = report?.current;
  if (card) {
    const text = card.phase === 'land' ? `Waiting: ${atWork(card)}.` : `Waiting for ${card.ticket} to finish.`;
    return { text, isCard: true };
  }
  if (isOld(vm) || report?.watcherPaused?.since === since) return null;
  return { text: 'Waiting for the watcher to finish its round (up to a minute).', isCard: false };
}

// Runs `fn` while no card is being built and none can start. The caller holds the lock. This command's
// pause ends with it, unless `keepPause` says that what it leaves must not run. With `now` it doesn't wait for the card at work.
// With `besideCard` a card may go on being built: it waits only until no other can start after it.
export async function whileIdle<T>(
  vm: Vm,
  by: Exclude<Pause['by'], 'user'>,
  {
    now,
    besideCard = false,
    keepPause = () => false,
  }: { now: boolean; besideCard?: boolean; keepPause?: () => boolean },
  fn: () => Promise<T>,
): Promise<T> {
  try {
    const said = new Set<string>();
    let isHinted = false;
    for (;;) {
      const pause = hold(vm, by);
      const found = now ? null : await busyWith(vm, pause);
      const busy = besideCard && found?.isCard ? null : found;
      // Once more: the user may have ended the pause and begun another meanwhile.
      if (busy === null && hold(vm, by).since === pause.since) break;
      // The round that ends after a card is not worth a line of its own.
      if (busy && !said.has(busy.text) && (busy.isCard || !said.size)) {
        vm.out(`${busy.text} Ctrl-C to cancel.`);
        if (busy.isCard && !isHinted) {
          vm.out('To not wait, run it again with --now: the card is cut off and built again later.');
          isHinted = true;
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

// `off` is how `temper stop` leaves it. `lines` say why it is down.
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

// Says why the watcher doesn't stay up, after `what` was done.
export function printDown(vm: Vm, what: string, { lines }: Outcome) {
  vm.err(`${what}, but the watcher doesn't stay up.`);
  for (const line of lines) vm.err(`  ${line}`);
  vm.err('temper logs shows more.');
}
