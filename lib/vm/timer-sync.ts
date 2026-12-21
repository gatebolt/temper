import { readWatchSettings } from '../watch/settings.ts';
import type { Check } from './checks.ts';
import { hide } from './context.ts';
import type { Vm } from './context.ts';
import { removeTimer, writeTimer } from './service.ts';

// Puts the nightly update timer as `autoUpdate` says. It never throws: a timer that fails must not break an install or an update.
export async function syncTimer(vm: Vm): Promise<Check | null> {
  let setting;
  try {
    setting = readWatchSettings({ home: vm.home }).autoUpdate;
  } catch {
    return null;
  }
  try {
    if (setting === 'off') await removeTimer(vm);
    else await writeTimer(vm);
    return null;
  } catch (err) {
    const why = hide(vm.secrets, (err as Error).message);
    return {
      name: 'auto-update',
      result: 'warning',
      found: `The nightly update timer could not be set up: ${why}`,
      fix: 'temper auto-update on',
    };
  }
}
