// temper scheduled-update: what the nightly timer runs. It is temper update, never with --now, with its ending written down.
import { appendEvent } from '../events.ts';
import { readVersion, versionText } from '../version.ts';
import { readWatchSettings } from '../watch.ts';
import { hide } from './context.ts';
import type { Vm } from './context.ts';
import { CommandRunning } from './lock.ts';
import type { Command } from './main.ts';
import { readStatus } from './service.ts';
import { SETTINGS_SHOWN } from './settings-file.ts';
import { Cancelled } from './terminal.ts';
import { logOutcome, recorded, saveOutcome } from './update-outcome.ts';
import type { UpdateOutcome } from './update-outcome.ts';
import { newest, runUpdate } from './update.ts';

const WHO = 'auto-update';
const firstLine = (text: string) =>
  text
    .split('\n')
    .find((line) => line.trim())
    ?.trim() ?? '';
const firstNumber = (version: string) => Number(version.split('.')[0]);

function settingOn(vm: Vm): boolean | Error {
  try {
    return readWatchSettings({ home: vm.home }).autoUpdate === 'on';
  } catch (err) {
    return err as Error;
  }
}

// Says once, when the update starts to wait, which card it waits for.
function withWaitLog(vm: Vm): Vm {
  let said = false;
  return {
    ...vm,
    out: (line) => {
      const ticket = readStatus(vm)?.current?.ticket;
      if (!said && ticket && line.startsWith('Waiting')) {
        said = true;
        appendEvent(`${WHO}: waiting — ${ticket} is being built`, {
          home: vm.home,
          secrets: vm.secrets,
          now: () => new Date(vm.now()),
        });
      }
      vm.out(line);
    },
  };
}

export const scheduledUpdate: Command = {
  name: 'scheduled-update',
  summary: 'What the nightly timer runs.',
  help: `Usage: temper scheduled-update

What the nightly timer runs: temper update, which waits for the card being built, and the way it ended written down.`,
  async run(_args, vm) {
    const at = new Date(vm.now()).toISOString();
    const end = (o: UpdateOutcome) => {
      saveOutcome(vm.home, o);
      return o;
    };
    const on = settingOn(vm);
    if (on instanceof Error) {
      const why = hide(vm.secrets, firstLine(on.message) || `${SETTINGS_SHOWN} can't be read`);
      vm.err(on.message);
      logOutcome(vm, WHO, end({ at, result: 'failed', why }));
      return 1;
    }
    if (!on) {
      vm.out('Auto-update is off: nothing done.');
      return 0;
    }
    const latest = await newest(vm);
    const installed = readVersion(vm.pluginDir);
    if (typeof latest === 'string' && installed && firstNumber(latest) > firstNumber(installed)) {
      const o: UpdateOutcome = { at, result: 'skipped', from: versionText(installed), to: latest };
      logOutcome(vm, WHO, end(o));
      vm.out(`temper ${latest} is out, and this is ${installed}: run temper update to install it.`);
      return 0;
    }
    try {
      const { code, outcome } = await recorded(withWaitLog(vm), WHO, (v) => runUpdate(v, false));
      // A Ctrl-C is no ending: nothing is saved.
      if (!vm.signal.aborted) end(outcome);
      return code;
    } catch (err) {
      if (err instanceof Cancelled) throw err;
      const text = err instanceof CommandRunning ? 'another command is at work' : firstLine((err as Error).message);
      vm.err(hide(vm.secrets, (err as Error).message));
      end({ at, result: 'failed', why: hide(vm.secrets, text || 'it failed') });
      return 1;
    }
  },
};
