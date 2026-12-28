// temper scheduled-update: what the nightly timer runs. It is temper update, never with --now and never
// through a usage limit, with its ending written down.
import { appendEvent } from '../events.ts';
import { readVersion, versionText } from '../version.ts';
import { readWatchSettings } from '../watch/settings.ts';
import { hide } from './context.ts';
import type { Vm } from './context.ts';
import type { Command } from './main.ts';
import { readStatus } from './service.ts';
import { WATCH_SHOWN } from './watch-file.ts';
import { Cancelled } from './terminal.ts';
import { failureText, logOutcome, recorded, saveOutcome } from './update-outcome.ts';
import type { UpdateOutcome } from './update-outcome.ts';
import { newest, runUpdate } from './update.ts';

const WHO = 'auto-update';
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

What the nightly timer runs: temper update, which waits for the card being built, and the way it ended written down.
When that card waits for your usage limit to reset, it gives up, and the next night tries again.`,
  async run(_args, vm) {
    const at = new Date(vm.now()).toISOString();
    const end = (o: UpdateOutcome) => {
      saveOutcome(vm.home, o);
      return o;
    };
    const on = settingOn(vm);
    if (on instanceof Error) {
      const why = failureText(vm, on, `${WATCH_SHOWN} can't be read`);
      vm.err(hide(vm.secrets, on.message));
      logOutcome(vm, WHO, end({ at, result: 'failed', why }));
      return 1;
    }
    if (!on) {
      vm.out('Auto-update is off: nothing done.');
      return 0;
    }
    const installed = readVersion(vm.pluginDir);
    if (!installed) {
      logOutcome(vm, WHO, end({ at, result: 'failed', why: "the installed version can't be read" }));
      return 1;
    }
    const latest = await newest(vm);
    if (typeof latest === 'string' && firstNumber(latest) > firstNumber(installed)) {
      const o: UpdateOutcome = { at, result: 'skipped', from: versionText(installed), to: latest };
      logOutcome(vm, WHO, end(o));
      vm.out(`temper ${latest} is out, and this is ${installed}: run temper update to install it.`);
      return 0;
    }
    try {
      const { code, outcome } = await recorded(withWaitLog(vm), WHO, (v) =>
        runUpdate(v, { now: false, givesUpAtLimit: true }),
      );
      // A Ctrl-C is no ending: nothing is saved.
      if (!vm.signal.aborted) end(outcome);
      return code;
    } catch (err) {
      if (err instanceof Cancelled) throw err;
      vm.err(hide(vm.secrets, (err as Error).message));
      end({ at, result: 'failed', why: failureText(vm, err) });
      return 1;
    }
  },
};
