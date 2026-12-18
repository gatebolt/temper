import { mkdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { UsageError } from '../cli.ts';
import { readWatchSettings } from '../watch.ts';
import { printChecks } from './checks.ts';
import type { Vm } from './context.ts';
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
function writeSetting(home: string, sandbox: boolean) {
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

function readSetting(vm: Vm): boolean | Error {
  try {
    return readWatchSettings({ home: vm.home }).sandbox;
  } catch (err) {
    return err as Error;
  }
}

async function turn(vm: Vm, on: boolean, now: boolean): Promise<number> {
  const word = on ? 'on' : 'off';
  const current = readSetting(vm);
  if (current instanceof Error) {
    vm.err(current.message);
    vm.err('Nothing was changed.');
    return 1;
  }
  if (current === on) {
    vm.out(`Sandboxing is already ${word}.`);
    return 0;
  }
  // A card session may have left it.
  if (isLink(settingsFile(vm.home))) {
    vm.err(`${SHOWN} is a link; nothing was changed.`);
    return 1;
  }
  if (on) {
    const checks = await sandboxSurvey(vm);
    if (vm.signal.aborted) throw new Cancelled();
    const problems = checks.filter((c) => c.result === 'broken').length;
    if (problems) {
      vm.out('Checking the sandbox…');
      printChecks(vm, checks);
      const these = problems === 1 ? 'this' : `these ${problems}`;
      vm.err(`Nothing was changed. Fix ${these} and run temper sandbox on again.`);
      return 1;
    }
  }

  const outcome = await lockedInTurn(vm, 'sandbox', async (own): Promise<Outcome | null> => {
    const write = () => writeSetting(own.home, on);
    if ((await serviceState(own)) !== 'running') {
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
  const done = `Sandboxing is ${word}`;
  if (outcome?.state === 'down') {
    printDown(vm, done, outcome);
    return vm.signal.aborted ? 130 : 1;
  }
  if (outcome?.state === 'up') {
    vm.out(`${done}. The watcher restarted with it.`);
    if (on) vm.out('Until cards can run in containers, the watcher refuses to start; temper logs says why.');
  } else {
    vm.out(`${done}.`);
    vm.out("The watcher isn't running: its next start uses it.");
  }
  return vm.signal.aborted ? 130 : 0;
}

export const sandbox: Command = {
  name: 'sandbox',
  summary: 'Turn sandboxing on or off, or say which it is.',
  help: `Usage: temper sandbox [on|off] [--now]

Turn sandboxing on or off, or say which it is.

on first runs the same sandbox checks as temper install, and changes nothing
until they pass. Either way the other settings in ~/.config/temper/watch.json
are kept.

A running watcher has to restart for it, after the card being built. --now
restarts it at once: the card is cut off and built again later.`,
  async run(args, vm) {
    const { values, positionals } = parseArgs({
      args,
      options: { now: { type: 'boolean', default: false } },
      allowPositionals: true,
    });
    const [which, ...more] = positionals;
    if (more.length || (which !== undefined && which !== 'on' && which !== 'off')) {
      throw new UsageError('say on or off: temper sandbox on or temper sandbox off');
    }
    if (which !== undefined) return turn(vm, which === 'on', values.now);
    const current = readSetting(vm);
    if (current instanceof Error) {
      vm.err(current.message);
      return 1;
    }
    vm.out(`Sandboxing is ${current ? 'on' : 'off'}.`);
    return 0;
  },
};
