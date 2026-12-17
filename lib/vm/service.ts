import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { statePaths } from '../paths.ts';
import type { StatusFile } from '../watch.ts';
import type { Vm } from './context.ts';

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

function systemctl(vm: Vm, ...args: string[]) {
  const r = vm.run('systemctl', ['--user', ...args]);
  if (r.status === 0) return;
  const why = r.stderr.trim().split('\n')[0] || `exit code ${r.status}`;
  throw new Error(`systemctl --user ${args.join(' ')} failed: ${why}`);
}

// Between its automatic restarts the service is `activating`: still switched on.
export function serviceState(vm: Vm): ServiceState {
  if (!existsSync(unitPath(vm.home))) return 'missing';
  const active = vm.run('systemctl', ['--user', 'is-active', UNIT]).stdout.trim();
  return ['active', 'activating', 'reloading'].includes(active) ? 'running' : 'stopped';
}

// True when the file changed. systemd reads it again either way: an earlier run may have ended before it did.
export function writeUnit(vm: Vm, claude: string): boolean {
  const file = unitPath(vm.home);
  const text = unitText({ node: process.execPath, script: path.join(vm.pluginDir, 'bin', 'temper'), claude });
  const changed = !existsSync(file) || readFileSync(file, 'utf8') !== text;
  if (changed) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  systemctl(vm, 'daemon-reload');
  return changed;
}

export function enable(vm: Vm) {
  systemctl(vm, 'enable', '--now', UNIT);
}

export function disable(vm: Vm) {
  systemctl(vm, 'disable', '--now', UNIT);
}

export function removeUnit(vm: Vm) {
  if (serviceState(vm) === 'missing') return;
  disable(vm);
  rmSync(unitPath(vm.home), { force: true });
  systemctl(vm, 'daemon-reload');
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
