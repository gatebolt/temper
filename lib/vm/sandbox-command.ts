import { mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { UsageError } from '../cli.ts';
import { SANDBOX_TYPES, isSandboxType } from '../sandbox.ts';
import type { SandboxType } from '../sandbox.ts';
import { readWatchSettings } from '../watch.ts';
import { printChecks } from './checks.ts';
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

async function setType(vm: Vm, type: SandboxType, now: boolean): Promise<number> {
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
      vm.out('Until cards can run in containers, the watcher refuses to start; temper logs says why.');
    const paused = pausedNote(vm);
    if (paused) vm.out(paused);
  } else {
    vm.out(`${done}.`);
    vm.out("The watcher isn't running: its next start uses it.");
  }
  return vm.signal.aborted ? 130 : 0;
}

const TYPES = SANDBOX_TYPES.join(' or ');

export const sandbox: Command = {
  name: 'sandbox',
  summary: `Set the sandbox, ${TYPES}, or say which is set.`,
  help: `Usage: temper sandbox [${SANDBOX_TYPES.join('|')}] [--now]

Set the sandbox cards run in, or with no argument say which is set.

  off    Cards run on the VM as the watcher's user. No checks.
  incus  Cards run in Incus containers. It first runs the same Incus checks
         as temper install, and changes nothing until they pass.

The other settings in ~/.config/temper/watch.json are kept.

A running watcher has to restart for it, after the card being built. --now
restarts it at once: the card is cut off and built again later.`,
  async run(args, vm) {
    const { values, positionals } = parseArgs({
      args,
      options: { now: { type: 'boolean', default: false } },
      allowPositionals: true,
    });
    const [which, ...more] = positionals;
    if (more.length || (which !== undefined && !isSandboxType(which))) {
      throw new UsageError(`say which: ${SANDBOX_TYPES.map((type) => `temper sandbox ${type}`).join(' or ')}`);
    }
    if (which !== undefined) return setType(vm, which, values.now);
    const current = readSetting(vm);
    if (current instanceof Error) {
      vm.err(current.message);
      return 1;
    }
    vm.out(`Sandbox: ${current}.`);
    return 0;
  },
};
