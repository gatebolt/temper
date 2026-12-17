import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { statePaths } from '../paths.ts';
import type { StatusFile } from '../watch.ts';
import type { Vm } from './context.ts';
import { Cancelled } from './terminal.ts';

export const UNIT = 'temper-watch';
export const unitPath = (home: string) => path.join(home, '.config', 'systemd', 'user', `${UNIT}.service`);

// systemd unit quoting: double quotes, a backslash before \ and ", % doubled (specifiers), and in
// ExecStart $ doubled too (variable expansion). Environment= does no $ expansion.
const quoteValue = (s: string) => String(s).replace(/[\\"]/g, '\\$&').replace(/%/g, '%%');
const quoteEnv = (s: string) => `"${quoteValue(s)}"`;
const quoteArg = (s: string) => `"${quoteValue(s).replace(/\$/g, '$$$$')}"`;

// node's own folder goes first: with nvm, fnm or volta it is the only place npm, and so every gate, lives.
export function unitText({ node, script, claude }: { node: string; script: string; claude: string }) {
  const exec = [node, script, 'run', '--claude', claude].map(quoteArg).join(' ');
  const PATH = [path.dirname(node), path.dirname(claude), '/usr/local/bin', '/usr/bin', '/bin'].join(':');
  return [
    '[Unit]',
    'Description=temper watcher',
    '',
    '[Service]',
    `ExecStart=${exec}`,
    'Restart=on-failure',
    'RestartSec=30',
    `Environment=${quoteEnv(`PATH=${PATH}`)}`,
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
}

export type ServiceState = 'running' | 'stopped' | 'missing';

const firstLine = (text: string) => text.trim().split('\n')[0];

async function systemctl(vm: Vm, ...args: string[]) {
  const r = await vm.run('systemctl', ['--user', ...args]);
  if (r.status === 0) return;
  if (r.status === 130 && vm.signal.aborted) throw new Cancelled();
  const why = firstLine(r.stderr) || `exit code ${r.status}`;
  throw new Error(`systemctl --user ${args.join(' ')} failed: ${why}`);
}

// systemd's own word for the service, null without a unit file. Throws when systemd can't be asked: taking that for
// stopped would have files replaced under a live watcher.
export async function activity(vm: Vm): Promise<string | null> {
  if (!existsSync(unitPath(vm.home))) return null;
  const r = await vm.run('systemctl', ['--user', 'is-active', UNIT]);
  if (r.status === 130 && vm.signal.aborted) throw new Cancelled();
  const word = r.stdout.trim();
  if (/^[a-z-]+$/.test(word)) return word;
  throw new Error(
    `systemd can't say whether the watcher runs: ${firstLine(r.stderr) || `systemctl ended with ${r.status}`}. ` +
      `Log in as ${vm.user} over ssh or with machinectl shell ${vm.user}@, ` +
      'or under su first run export XDG_RUNTIME_DIR=/run/user/$(id -u)',
  );
}

// Between its automatic restarts the service is `activating`: still switched on.
export function stateOf(active: string | null): ServiceState {
  if (active === null) return 'missing';
  return ['active', 'activating', 'reloading', 'refreshing'].includes(active) ? 'running' : 'stopped';
}

export const serviceState = async (vm: Vm): Promise<ServiceState> => stateOf(await activity(vm));

// True when the file changed. systemd reads it again either way: an earlier run may have ended before it did.
export async function writeUnit(vm: Vm, claude: string): Promise<boolean> {
  const file = unitPath(vm.home);
  const text = unitText({ node: process.execPath, script: path.join(vm.pluginDir, 'bin', 'temper'), claude });
  const changed = !existsSync(file) || readFileSync(file, 'utf8') !== text;
  if (changed) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  await systemctl(vm, 'daemon-reload');
  return changed;
}

export const enable = (vm: Vm): Promise<void> => systemctl(vm, 'enable', '--now', UNIT);

export const disable = (vm: Vm): Promise<void> => systemctl(vm, 'disable', '--now', UNIT);

export async function removeUnit(vm: Vm): Promise<void> {
  if (!existsSync(unitPath(vm.home))) return;
  await disable(vm);
  rmSync(unitPath(vm.home), { force: true });
  await systemctl(vm, 'daemon-reload');
}

// What the watcher last reported; a stopped watcher's report is old. One from before 0.17.0 has no `version`,
// `watcherPaused` or `current.startedAt`.
export function readStatus(vm: Vm): StatusFile | null {
  try {
    const value = JSON.parse(readFileSync(statePaths(vm.home).status, 'utf8'));
    return typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
