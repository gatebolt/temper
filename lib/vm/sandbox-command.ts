import { mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { UsageError } from '../cli.ts';
import { SANDBOX_TYPES, isSandboxType } from '../sandbox.ts';
import type { SandboxType } from '../sandbox.ts';
import { readWatchSettings } from '../watch.ts';
import { printChecks } from './checks.ts';
import type { Check } from './checks.ts';
import type { Vm } from './context.ts';
import { pausedNote } from './control.ts';
import { isLink, writeWhole } from './disk.ts';
import { bringUp, finishesFirst, printDown, whileIdle } from './drain.ts';
import type { Outcome } from './drain.ts';
import { lockedInTurn } from './lock.ts';
import type { Command } from './main.ts';
import { sandboxSurvey } from './sandbox-setting.ts';
import { serviceState } from './service.ts';
import { Cancelled } from './terminal.ts';

const SHOWN = '~/.config/temper/watch.json';
const NOT_RUNNING = "The watcher isn't running: its next start uses it.";
const settingsFile = (home: string) => path.join(home, '.config', 'temper', 'watch.json');

// Every other key is kept as written. A file that isn't there is made, for the watcher's user alone.
function writeSetting(home: string, sandbox: SandboxType) {
  const file = settingsFile(home);
  let given: Record<string, unknown> = {};
  let mode = 0o600;
  try {
    given = JSON.parse(readFileSync(file, 'utf8'));
    mode = statSync(file).mode & 0o777;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  writeWhole(file, `${JSON.stringify({ ...given, sandbox }, null, 2)}\n`, { mode });
}

function readSetting(vm: Vm): SandboxType | Error {
  try {
    return readWatchSettings({ home: vm.home }).sandbox;
  } catch (err) {
    return err as Error;
  }
}

// Shows what was found and what changes, then asks. Nothing is written before it says yes.
async function agreed(
  vm: Vm,
  current: SandboxType,
  checks: Check[],
  o: { running: boolean; now: boolean; yes: boolean },
) {
  vm.out('Checking the sandbox…');
  printChecks(vm, checks);
  vm.out(`sandbox: ${current} → incus`);
  if (!o.running) vm.out(NOT_RUNNING);
  else
    vm.out(o.now ? 'The watcher restarts with it now.' : "The watcher restarts with it after the card it's building.");
  if (o.yes) return true;
  if (!vm.term.isTTY) {
    vm.err("There's no terminal to ask in: run it in a terminal, or pass --yes.");
    return false;
  }
  if (await vm.term.confirm('Use Incus sandboxing?')) return true;
  vm.err('Nothing was changed.');
  return false;
}

async function setType(vm: Vm, type: SandboxType, now: boolean, yes: boolean): Promise<number> {
  const current = readSetting(vm);
  if (current instanceof Error) {
    vm.err(current.message);
    vm.err('Nothing was changed.');
    return 1;
  }
  if (current === type) {
    vm.out(`The sandbox is already ${type}.`);
    return 0;
  }
  // A card session may have left it.
  if (isLink(settingsFile(vm.home))) {
    vm.err(`${SHOWN} is a link; nothing was changed.`);
    return 1;
  }
  const checks = await sandboxSurvey(vm, type);
  if (vm.signal.aborted) throw new Cancelled();
  const problems = checks.filter((c) => c.result === 'broken').length;
  if (problems) {
    vm.out('Checking the sandbox…');
    printChecks(vm, checks);
    const these = problems === 1 ? 'this' : `these ${problems}`;
    vm.err(`Nothing was changed. Fix ${these} and run temper sandbox ${type} again.`);
    return 1;
  }
  let saidStopped = false;
  if (type === 'incus') {
    const running = (await serviceState(vm)) === 'running';
    if (!(await agreed(vm, current, checks, { running, now, yes }))) return 1;
    saidStopped = !running;
  }

  const outcome = await lockedInTurn(vm, 'sandbox', async (own): Promise<Outcome | null> => {
    const write = () => writeSetting(own.home, type);
    if ((await serviceState(own)) !== 'running') {
      if (own.signal.aborted) throw new Cancelled();
      write();
      return null;
    }
    return whileIdle(own, 'sandbox', { now }, () =>
      finishesFirst(own, async () => {
        write();
        return bringUp(own, 'restart');
      }),
    );
  });
  const done = `Sandbox set to ${type}`;
  if (outcome?.state === 'down') {
    printDown(vm, done, outcome);
    return vm.signal.aborted ? 130 : 1;
  }
  if (outcome?.state === 'up') {
    vm.out(`${done}. The watcher restarted with it.`);
    if (type !== 'off')
      vm.out('Until the network wall and login proxy are built, the watcher refuses to start; temper logs says why.');
    const paused = pausedNote(vm);
    if (paused) vm.out(paused);
  } else {
    vm.out(`${done}.`);
    if (!saidStopped) vm.out(NOT_RUNNING);
  }
  return vm.signal.aborted ? 130 : 0;
}

const TYPES = SANDBOX_TYPES.join(' or ');

export const sandbox: Command = {
  name: 'sandbox',
  summary: `Set the sandbox, ${TYPES}, or say which is set.`,
  help: `Usage: temper sandbox [${SANDBOX_TYPES.join('|')}] [--now] [--yes]

Set the sandbox cards run in, or with no argument say which is set.

  off    Cards run on the VM as the watcher's user. No checks.
  incus  Cards run in Incus containers. It first runs the same Incus checks
         as temper install, changes nothing until they pass, and then asks
         before switching.

The other settings in ~/.config/temper/watch.json are kept.

A running watcher has to restart for it, after the card being built. --now
restarts it at once: the card is cut off and built again later.

--yes answers the question for incus, for when there is no terminal.`,
  async run(args, vm) {
    const { values, positionals } = parseArgs({
      args,
      options: { now: { type: 'boolean', default: false }, yes: { type: 'boolean', default: false } },
      allowPositionals: true,
    });
    const [which, ...more] = positionals;
    if (more.length || (which !== undefined && !isSandboxType(which))) {
      throw new UsageError(`say which: ${SANDBOX_TYPES.map((type) => `temper sandbox ${type}`).join(' or ')}`);
    }
    if (which !== undefined) return setType(vm, which, values.now, values.yes);
    const current = readSetting(vm);
    if (current instanceof Error) {
      vm.err(current.message);
      return 1;
    }
    vm.out(`Sandbox: ${current}.`);
    return 0;
  },
};
