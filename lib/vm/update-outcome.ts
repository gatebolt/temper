// How the last update ended, for the events log and for temper status. Only the nightly run saves it; both it and the hand update log theirs.
import { readFileSync } from 'node:fs';
import { appendEvent } from '../events.ts';
import { statePaths } from '../paths.ts';
import { readVersion, versionText } from '../version.ts';
import { hide } from './context.ts';
import type { Vm } from './context.ts';
import { writeWhole } from './disk.ts';
import { CommandRunning } from './lock.ts';
import { Cancelled } from './terminal.ts';

export type UpdateOutcome = {
  at: string;
  result: 'updated' | 'newest' | 'skipped' | 'failed';
  from?: string;
  to?: string;
  why?: string;
};

type Who = 'update' | 'auto-update';

const firstLine = (text: string) =>
  text
    .split('\n')
    .find((line) => line.trim())
    ?.trim() ?? '';

function lineOf(o: UpdateOutcome) {
  if (o.result === 'updated') return `updated — ${o.from} → ${o.to}`;
  if (o.result === 'newest') return `nothing to do — ${o.to} is the newest`;
  if (o.result === 'skipped') return `skipped — ${o.to} is out; run temper update to install it`;
  return `failed — ${o.why}`;
}

// Why a run that threw failed, as it is logged and saved: the first line of the message, with secrets hidden.
export function failureText(vm: Vm, err: unknown, fallback = 'it failed') {
  const text = err instanceof CommandRunning ? 'another command is at work' : firstLine((err as Error).message);
  return hide(vm.secrets, text || fallback);
}

export function logOutcome(vm: Vm, who: Who, o: UpdateOutcome) {
  appendEvent(`${who}: ${lineOf(o)}`, { home: vm.home, secrets: vm.secrets, now: () => new Date(vm.now()) });
}

export function saveOutcome(home: string, o: UpdateOutcome) {
  writeWhole(statePaths(home).autoUpdate, `${JSON.stringify(o)}\n`, { mode: 0o600 });
}

export function readOutcome(home: string): UpdateOutcome | null {
  try {
    const value = JSON.parse(readFileSync(statePaths(home).autoUpdate, 'utf8'));
    return typeof value?.at === 'string' && ['updated', 'newest', 'skipped', 'failed'].includes(value?.result)
      ? value
      : null;
  } catch {
    return null;
  }
}

// Runs `fn`, and logs how it ended. A cancel is not an ending: nothing is logged.
export async function recorded(
  vm: Vm,
  who: Who,
  fn: (vm: Vm) => Promise<number>,
): Promise<{ code: number; outcome: UpdateOutcome }> {
  // What was said last is the reason: the line under the last header that ends in a colon, as npm's is, else the last line.
  const said: string[] = [];
  const watched: Vm = {
    ...vm,
    err: (line) => {
      const text = firstLine(line);
      if (text) said.push(text);
      vm.err(line);
    },
  };
  const reason = () => {
    const header = said.findLastIndex((text, n) => text.endsWith(':') && n < said.length - 1);
    return header >= 0 ? said[header + 1] : said.at(-1);
  };
  const at = new Date(vm.now()).toISOString();
  const from = readVersion(vm.pluginDir);
  const why = (text: string) => hide(vm.secrets, text);
  const end = (outcome: UpdateOutcome) => {
    logOutcome(vm, who, outcome);
    return outcome;
  };
  let code: number;
  try {
    code = await fn(watched);
  } catch (err) {
    if (err instanceof Cancelled) throw err;
    end({ at, result: 'failed', why: failureText(vm, err) });
    throw err;
  }
  // Ctrl-C ends it with 130: that is a cancel, not a failure.
  if (code !== 0 && vm.signal.aborted) return { code, outcome: { at, result: 'failed', why: 'cancelled' } };
  if (code !== 0)
    return { code, outcome: end({ at, result: 'failed', why: why(reason() || `it ended with ${code}`) }) };
  const to = readVersion(vm.pluginDir);
  if (to !== from)
    return { code, outcome: end({ at, result: 'updated', from: versionText(from), to: versionText(to) }) };
  return { code, outcome: end({ at, result: 'newest', to: versionText(to) }) };
}
