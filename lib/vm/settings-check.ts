import { readWatchSettings } from '../watch/settings.ts';
import type { Check } from './checks.ts';
import type { Vm } from './context.ts';

// The fix is picked by the message prefix lib/watch-list.ts writes (WHERE): change them together.
export function settingsCheck(vm: Vm): Check[] {
  try {
    readWatchSettings({ home: vm.home });
    return [];
  } catch (err) {
    const found = (err as Error).message;
    const fix = found.startsWith('~/.config/temper/watch.json: watch')
      ? 'correct the watch list with temper boards'
      : 'correct ~/.config/temper/watch.json';
    return [{ name: 'settings', result: 'broken', found, fix }];
  }
}
