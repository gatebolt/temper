import { readWatchSettings } from '../watch/settings.ts';
import type { Check } from './checks.ts';
import { checksFor } from '../sandbox.ts';
import type { SandboxType } from '../sandbox.ts';
import type { Vm } from './context.ts';
import { asService, serviceGroups } from './service.ts';

// A watch.json that can't be read is a broken check, and the sandbox is taken as off.
export function sandboxSetting(vm: Vm): { sandbox: SandboxType; problem: Check[] } {
  try {
    return { sandbox: readWatchSettings({ home: vm.home }).sandbox, problem: [] };
  } catch (err) {
    const found = (err as Error).message;
    const fix = found.startsWith('~/.config/temper/watch.json: watch')
      ? 'correct the watch list with temper boards'
      : 'correct ~/.config/temper/watch.json';
    return {
      sandbox: 'off',
      problem: [{ name: 'settings', result: 'broken', found, fix }],
    };
  }
}

export async function sandboxSurvey(vm: Vm, type: SandboxType, { installing = false } = {}) {
  if (type === 'off') return [];
  const groups = await serviceGroups(vm);
  return checksFor(type, asService(vm, { installing }).run, vm.env, groups);
}
