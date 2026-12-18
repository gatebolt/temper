import { readWatchSettings } from '../watch.ts';
import type { Check } from './checks.ts';
import { sandboxChecks } from '../sandbox.ts';
import type { Vm } from './context.ts';
import { asService, serviceGroups } from './service.ts';

// A watch.json that can't be read is a broken check, and sandboxing is taken as off.
export function sandboxSetting(vm: Vm): { sandbox: boolean; problem: Check[] } {
  try {
    return { sandbox: readWatchSettings({ home: vm.home }).sandbox, problem: [] };
  } catch (err) {
    const found = (err as Error).message;
    return {
      sandbox: false,
      problem: [{ name: 'settings', result: 'broken', found, fix: 'correct ~/.config/temper/watch.json' }],
    };
  }
}

// The sandbox checks, run as the watcher's service user.
export async function sandboxSurvey(vm: Vm, { installing = false } = {}) {
  const groups = await serviceGroups(vm);
  return sandboxChecks(asService(vm, { installing }).run, vm.env, groups);
}
