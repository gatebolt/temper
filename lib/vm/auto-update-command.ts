import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { UsageError } from '../cli.ts';
import { appendEvent } from '../events.ts';
import { isAutoUpdate, readWatchSettings } from '../watch.ts';
import type { AutoUpdate } from '../watch.ts';
import type { Vm } from './context.ts';
import { isLink } from './disk.ts';
import { locked } from './lock.ts';
import type { Command } from './main.ts';
import { removeTimer, timerFacts, unitPath, writeTimer } from './service.ts';
import { SETTINGS_SHOWN, settingsFile, writeWatchSetting } from './settings-file.ts';

function readSetting(vm: Vm): AutoUpdate | Error {
  try {
    return readWatchSettings({ home: vm.home }).autoUpdate;
  } catch (err) {
    return err as Error;
  }
}

// Whether the timer is as the setting says. With no watcher unit to run the update as, `on` has nothing to match.
async function timerMatches(vm: Vm, which: AutoUpdate): Promise<boolean> {
  const { installed, enabled } = await timerFacts(vm);
  if (which === 'off') return !installed;
  return (installed && enabled) || !existsSync(unitPath(vm.home));
}

async function setAutoUpdate(vm: Vm, which: AutoUpdate): Promise<number> {
  const current = readSetting(vm);
  if (current instanceof Error) {
    vm.err(current.message);
    vm.err('Nothing was changed.');
    return 1;
  }
  if (isLink(settingsFile(vm.home))) {
    vm.err(`${SETTINGS_SHOWN} is a link; nothing was changed.`);
    return 1;
  }
  if (current === which && (await timerMatches(vm, which))) {
    vm.out(`Auto-update is already ${which}.`);
    return 0;
  }
  await locked(vm, 'auto-update', async (own) => {
    writeWatchSetting(own.home, 'autoUpdate', which);
    if (which === 'off') await removeTimer(own);
    else if (existsSync(unitPath(own.home))) await writeTimer(own);
    else own.out('No watcher is installed: temper install sets up the timer.');
    appendEvent(`auto-update: ${which} — switched ${which} by temper auto-update ${which}`, {
      home: own.home,
      now: () => new Date(own.now()),
    });
  });
  vm.out(
    which === 'on'
      ? 'Auto-update switched on: temper updates itself each night after 03:00.'
      : 'Auto-update switched off: run temper update to update.',
  );
  return 0;
}

export const autoUpdate: Command = {
  name: 'auto-update',
  summary: 'Switch the nightly self-update on or off, or say which is set.',
  help: `Usage: temper auto-update [on|off]

Switch the nightly self-update on or off, or with no argument say which is set.

  on   Installs the timer that runs temper update each night after 03:00.
  off  Removes the timer. Run temper update to update by hand.

The other settings in ~/.config/temper/watch.json are kept.

The watcher needs no restart. A new first number waits for temper update.`,
  async run(args, vm) {
    const { positionals } = parseArgs({ args, allowPositionals: true });
    const [which, ...more] = positionals;
    if (more.length || (which !== undefined && !isAutoUpdate(which))) {
      throw new UsageError('say which: temper auto-update on or temper auto-update off');
    }
    if (which !== undefined) return setAutoUpdate(vm, which);
    const current = readSetting(vm);
    if (current instanceof Error) {
      vm.err(current.message);
      return 1;
    }
    vm.out(`Auto-update: ${current}.`);
    return 0;
  },
};
