import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loopAlive } from '../loop-lock.ts';
import { statePaths } from '../paths.ts';
import type { StatusFile } from '../watch/options.ts';
import type { RunResult, Vm } from './context.ts';
import { findClaude, limited, locate, sameFile, toolFolders } from './programs.ts';
import { Cancelled } from './terminal.ts';

export const UNIT = 'temper-watch';
export const unitPath = (home: string) => path.join(home, '.config', 'systemd', 'user', `${UNIT}.service`);

// systemd unit quoting: double quotes, a backslash before \ and ", % doubled (specifiers), and in
// ExecStart $ doubled too (variable expansion). Environment= does no $ expansion.
const quoteValue = (s: string) => String(s).replace(/[\\"]/g, '\\$&').replace(/%/g, '%%');
const quoteEnv = (s: string) => `"${quoteValue(s)}"`;
const quoteArg = (s: string) => `"${quoteValue(s).replace(/\$/g, '$$$$')}"`;

export function unitText({
  node,
  script,
  claude,
  folders,
}: {
  node: string;
  script: string;
  claude: string;
  folders: string[];
}) {
  const exec = [node, script, 'run', '--claude', claude].map(quoteArg).join(' ');
  const PATH = folders.join(':');
  return [
    '[Unit]',
    'Description=temper watcher',
    '',
    '[Service]',
    `ExecStart=${exec}`,
    'Restart=on-failure',
    'RestartSec=30',
    // More than STOP_MS in watch/settings.ts, for what it does besides.
    'TimeoutStopSec=90',
    `Environment=${quoteEnv(`PATH=${PATH}`)}`,
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
}

// The watchdog is a service of its own beside the watcher, so a frozen watcher can't stop it: it reads what the watcher
// reports and raises a flag when the watcher or a session goes quiet.
export const WATCHDOG = 'temper-watchdog';
export const watchdogUnitPath = (home: string) => path.join(path.dirname(unitPath(home)), `${WATCHDOG}.service`);

export function watchdogUnitText({ node, script, folders }: { node: string; script: string; folders: string[] }) {
  const exec = [node, script, 'watchdog'].map(quoteArg).join(' ');
  return [
    '[Unit]',
    'Description=temper watchdog',
    '',
    '[Service]',
    `ExecStart=${exec}`,
    'Restart=on-failure',
    'RestartSec=30',
    `Environment=${quoteEnv(`PATH=${folders.join(':')}`)}`,
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
}

const unquote = (s: string) => s.replace(/\\(.)/g, '$1').replace(/%%/g, '%');

// What the unit file names, as `unitText` writes it. All null without one, and each that it doesn't name.
type Unit = { node: string | null; script: string | null; claude: string | null; folders: string | null };
export function readUnit(home: string): Unit {
  let text = '';
  try {
    text = readFileSync(unitPath(home), 'utf8');
  } catch {
    /* no unit */
  }
  const folders = /^Environment="PATH=((?:[^"\\]|\\.)*)"$/m.exec(text)?.[1];
  const quoted = /^ExecStart=(.*)$/m.exec(text)?.[1].matchAll(/"((?:[^"\\]|\\.)*)"/g);
  const exec = [...(quoted ?? [])].map((m) => unquote(m[1]).replace(/\$\$/g, '$'));
  const claude = exec.indexOf('--claude');
  return {
    node: exec[0] ?? null,
    script: exec[1] ?? null,
    claude: claude < 0 ? null : (exec[claude + 1] ?? null),
    folders: folders === undefined ? null : unquote(folders),
  };
}

// The variables systemd gives a user's services. A shell's others, which can hold a sign-in or name another config
// folder, never reach the watcher.
const SERVICE_VARS = /^(HOME|USER|LOGNAME|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|LANG|LANGUAGE|LC_[A-Z]+)$/;

// The same VM, where a program runs as it does for the watcher: the unit's PATH, the service's variables, and the home
// folder, so that no project's settings count. `node` and `claude` are the files the unit names. Without a unit, or when
// `installing`, it is as the unit that temper install writes will have it.
export function asService(vm: Vm, { installing = false } = {}): Vm & { node: string; claude: string } {
  const unit = installing ? null : readUnit(vm.home);
  const claude = findClaude(vm.env.PATH);
  const PATH = installing ? toolFolders(vm, claude).join(':') : (unit?.folders ?? vm.env.PATH);
  const kept = Object.entries(vm.env).filter(([name]) => SERVICE_VARS.test(name));
  const env: NodeJS.ProcessEnv = { ...Object.fromEntries(kept), PATH };
  return {
    ...vm,
    env,
    node: unit?.node ?? process.execPath,
    claude: unit?.claude ?? (installing ? claude : null) ?? 'claude',
    run: (cmd, args, options) => limited(vm).run(cmd, args, { env, cwd: vm.home, ...options }),
  };
}

// There while temper's own files may be incomplete: from before npm is run to replace them until they are known to be
// whole. It outlasts npm's own traces, and any pause.
export const incompleteFile = (home: string) => path.join(statePaths(home).state, 'temper-incomplete');

// Why the watcher must not be started now, or null.
export const unfit = (home: string) =>
  existsSync(incompleteFile(home)) ? "temper's files may be incomplete: temper update repairs them." : null;

// The group IDs the watcher's service has: those of the user's own systemd, which can lack one added since it started.
// Undefined when they can't be told.
export async function serviceGroups(vm: Vm): Promise<number[] | undefined> {
  const shell = limited(vm);
  const manager = await shell.run('systemctl', ['show', `user@${vm.uid}.service`, '-p', 'MainPID', '--value']);
  const pid = manager.stdout.trim();
  if (manager.status !== 0 || !/^[1-9]\d*$/.test(pid)) return undefined;
  const ps = await shell.run('ps', ['-o', 'egid=,supgid=', '-p', pid]);
  const groups = ps.stdout.match(/\d+/g)?.map(Number);
  return ps.status === 0 && groups?.length ? groups : undefined;
}

export type ServiceState = 'running' | 'stopped' | 'missing';

export const firstLine = (text: string) => text.trim().split('\n')[0];
export const whyFailed = (r: RunResult) => firstLine(r.stderr) || `it ended with ${r.status}`;

// Throws when it fails.
async function told(vm: Vm, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const r = await vm.run('systemctl', ['--user', ...args], env ? { env } : {});
  if (r.status === 0) return r.stdout.trim();
  if (r.status === 130 && vm.signal.aborted) throw new Cancelled();
  const why = firstLine(r.stderr) || `exit code ${r.status}`;
  throw new Error(`systemctl --user ${args.join(' ')} failed: ${why}`);
}

async function systemctl(vm: Vm, ...args: string[]) {
  await told(vm, args);
}

async function ask(
  vm: Vm,
  question: 'is-active' | 'is-enabled',
  { unit = UNIT, what = 'the watcher runs' } = {},
): Promise<string> {
  const r = await vm.run('systemctl', ['--user', question, unit]);
  if (r.status === 130 && vm.signal.aborted) throw new Cancelled();
  const said = r.stdout.trim();
  if (/^[a-z-]+$/.test(said)) return said;
  throw new Error(
    `systemd can't say whether ${what}: ${firstLine(r.stderr) || `systemctl ended with ${r.status}`}. ` +
      `Log in as ${vm.user} over ssh or with machinectl shell ${vm.user}@, ` +
      'or under su first run export XDG_RUNTIME_DIR=/run/user/$(id -u)',
  );
}

const word = async (vm: Vm, question: 'is-active' | 'is-enabled') =>
  existsSync(unitPath(vm.home)) ? ask(vm, question) : null;

// As `activity`, but asks systemd without a unit file too: it runs a service on whose file was deleted.
export const activityNow = (vm: Vm): Promise<string> => ask(vm, 'is-active');

// systemd's own word for the service, null without a unit file. Throws when systemd can't be asked: taking that for
// stopped would have files replaced under a live watcher.
export const activity = (vm: Vm): Promise<string | null> => word(vm, 'is-active');

// Throws as `activity` does.
export const isEnabled = async (vm: Vm): Promise<boolean> => (await word(vm, 'is-enabled')) === 'enabled';

const property = async (vm: Vm, name: string, env = vm.env) =>
  (await vm.run('systemctl', ['--user', 'show', UNIT, '-p', name, '--value'], { env })).stdout.trim();

// Empty when systemd doesn't say.
export const lastExit = (vm: Vm): Promise<string> => property(vm, 'ExecMainStatus');

// A time systemd printed with TZ=UTC, as an ISO string, or null. It prints a time in its own time zone, by a name Date
// can't always read: `Thu 2026-12-17 09:12:00 UTC`.
function utcTime(printed: string): string | null {
  const at = new Date(printed.replace(/^\w+ /, ''));
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

export const runningSince = async (vm: Vm): Promise<string | null> =>
  utcTime(await property(vm, 'ActiveEnterTimestamp', { ...vm.env, TZ: 'UTC' }));

// Between its automatic restarts the service is `activating`: still switched on.
export function stateOf(active: string | null): ServiceState {
  if (active === null) return 'missing';
  return ['active', 'activating', 'reloading', 'refreshing'].includes(active) ? 'running' : 'stopped';
}

export const serviceState = async (vm: Vm): Promise<ServiceState> => stateOf(await activity(vm));

const scriptOf = (vm: Vm) => path.join(vm.pluginDir, 'bin', 'temper');

const newUnit = (vm: Vm, claude: string) =>
  unitText({ node: process.execPath, script: scriptOf(vm), claude, folders: toolFolders(vm, claude) });

const newWatchdogUnit = (vm: Vm, claude: string) =>
  watchdogUnitText({ node: process.execPath, script: scriptOf(vm), folders: toolFolders(vm, claude) });

const same = (file: string, text: string) => existsSync(file) && readFileSync(file, 'utf8') === text;

// Whether the unit files there are the ones that `writeUnit` would write.
export const isUnitCurrent = (vm: Vm, claude: string): boolean =>
  same(unitPath(vm.home), newUnit(vm, claude)) && same(watchdogUnitPath(vm.home), newWatchdogUnit(vm, claude));

// What the service runs when that is in another copy of temper than this one, or null.
export function otherCopy(vm: Vm): string | null {
  const { script } = readUnit(vm.home);
  return script === null || sameFile(path.dirname(path.dirname(script)), vm.pluginDir) ? null : script;
}

// True when the file changed. systemd reads it again either way: an earlier run may have ended before it did.
export async function writeUnit(vm: Vm, claude: string): Promise<boolean> {
  const file = unitPath(vm.home);
  const changed = !isUnitCurrent(vm, claude);
  if (changed) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, newUnit(vm, claude));
    writeFileSync(watchdogUnitPath(vm.home), newWatchdogUnit(vm, claude));
  }
  await systemctl(vm, 'daemon-reload');
  return changed;
}

// Writes this version's unit over the one there, as `writeUnit` does, with that one's claude and folders: this shell may
// know fewer.
export async function renewUnit(vm: Vm): Promise<boolean> {
  const { claude, folders } = readUnit(vm.home);
  const PATH = [folders, vm.env.PATH].filter(Boolean).join(':');
  const file = (claude && locate(path.basename(claude), path.dirname(claude))) ?? findClaude(PATH);
  if (!file) throw new Error("Claude Code isn't installed");
  return writeUnit({ ...vm, env: { ...vm.env, PATH } }, file);
}

// `missing` without its file, as on a VM installed before the watchdog existed.
export async function watchdogState(vm: Vm): Promise<ServiceState> {
  if (!hasWatchdog(vm)) return 'missing';
  return stateOf(await ask(vm, 'is-active', { unit: WATCHDOG, what: 'the watchdog runs' }));
}

// A unit file from before the watchdog existed has none to switch.
const hasWatchdog = (vm: Vm) => existsSync(watchdogUnitPath(vm.home));

export const enableWatchdog = async (vm: Vm): Promise<void> => {
  if (hasWatchdog(vm)) await systemctl(vm, 'enable', '--now', WATCHDOG);
};

// Where the watcher is started or restarted, so is its watchdog: switched on if it never was, and restarted so that it
// runs the code now on disk.
export async function bringWatchdog(vm: Vm, how: 'start' | 'restart'): Promise<void> {
  if (!hasWatchdog(vm)) return;
  if (how === 'start') return systemctl(vm, 'enable', '--now', WATCHDOG);
  await systemctl(vm, 'enable', WATCHDOG);
  await systemctl(vm, 'restart', WATCHDOG);
}

// The watchdog goes with the watcher: left on, it would call a stopped watcher frozen.
export const disableWatchdog = async (vm: Vm): Promise<void> => {
  if (hasWatchdog(vm)) await systemctl(vm, 'disable', '--now', WATCHDOG);
};

export async function enable(vm: Vm): Promise<void> {
  await systemctl(vm, 'enable', '--now', UNIT);
  await enableWatchdog(vm);
}

export async function disable(vm: Vm): Promise<void> {
  await systemctl(vm, 'disable', '--now', UNIT);
  await disableWatchdog(vm);
}

// The pid of a watcher that somebody started by hand, or null. Only when the service doesn't run: it writes the same file.
export function strayWatcher(home: string): number | null {
  try {
    const pid = Number(readFileSync(statePaths(home).pid, 'utf8').trim());
    return loopAlive(pid) ? pid : null;
  } catch {
    return null;
  }
}

// For a while only: unlike `disable`, the service still comes back after a reboot.
export const switchService = (vm: Vm, how: 'start' | 'stop' | 'restart'): Promise<void> => systemctl(vm, how, UNIT);

// The watcher's unit and its watchdog's, either of which may be there without the other: a watchdog left on alone
// would call the stopped watcher frozen on every board.
export async function removeUnit(vm: Vm): Promise<void> {
  const hasWatcher = existsSync(unitPath(vm.home));
  if (!hasWatcher && !hasWatchdog(vm)) return;
  if (hasWatcher) await systemctl(vm, 'disable', '--now', UNIT);
  await disableWatchdog(vm);
  rmSync(unitPath(vm.home), { force: true });
  rmSync(watchdogUnitPath(vm.home), { force: true });
  await systemctl(vm, 'daemon-reload');
}

// The nightly update: a timer that starts a oneshot service, which runs temper as the watcher's own unit does.
export const TIMER = 'temper-update';
export const timerPath = (home: string) => path.join(path.dirname(unitPath(home)), `${TIMER}.timer`);
export const updateUnitPath = (home: string) => path.join(path.dirname(unitPath(home)), `${TIMER}.service`);

export const timerText = () =>
  [
    '[Unit]',
    'Description=temper nightly update',
    '',
    '[Timer]',
    'OnCalendar=*-*-* 03:00:00',
    'RandomizedDelaySec=1h',
    'Persistent=true',
    '',
    '[Install]',
    'WantedBy=timers.target',
    '',
  ].join('\n');

// `folders` is the PATH, as `readUnit` gives it.
export function updateUnitText({ node, script, folders }: { node: string; script: string; folders: string }) {
  const exec = [node, script, 'scheduled-update'].map(quoteArg).join(' ');
  return [
    '[Unit]',
    'Description=temper update, started by its timer',
    '',
    '[Service]',
    'Type=oneshot',
    `ExecStart=${exec}`,
    'TimeoutStartSec=infinity',
    `Environment=${quoteEnv(`PATH=${folders}`)}`,
    '',
  ].join('\n');
}

export async function writeTimer(vm: Vm): Promise<void> {
  const { node, script, folders } = readUnit(vm.home);
  if (!node || !script || folders === null) throw new Error('no watcher service to run the update as');
  mkdirSync(path.dirname(timerPath(vm.home)), { recursive: true });
  writeFileSync(updateUnitPath(vm.home), updateUnitText({ node, script, folders }));
  writeFileSync(timerPath(vm.home), timerText());
  await systemctl(vm, 'daemon-reload');
  await systemctl(vm, 'enable', '--now', `${TIMER}.timer`);
}

// systemd refuses to disable a timer whose file is gone, so a service left on its own is only deleted.
export async function removeTimer(vm: Vm): Promise<void> {
  const timer = existsSync(timerPath(vm.home));
  if (!timer && !existsSync(updateUnitPath(vm.home))) return;
  if (timer) await systemctl(vm, 'disable', '--now', `${TIMER}.timer`);
  rmSync(timerPath(vm.home), { force: true });
  rmSync(updateUnitPath(vm.home), { force: true });
  await systemctl(vm, 'daemon-reload');
}

export async function timerFacts(vm: Vm): Promise<{ installed: boolean; enabled: boolean; next: string | null }> {
  if (!existsSync(timerPath(vm.home))) return { installed: false, enabled: false, next: null };
  const unit = `${TIMER}.timer`;
  const enabled = (await ask(vm, 'is-enabled', { unit, what: 'the nightly update is on' })) === 'enabled';
  const next = await told(vm, ['show', unit, '-p', 'NextElapseUSecRealtime', '--value'], { ...vm.env, TZ: 'UTC' });
  return { installed: true, enabled, next: utcTime(next) };
}

// What the watcher last reported; a stopped watcher's report is old.
export function readStatus(vm: Vm): StatusFile | null {
  try {
    const value = JSON.parse(readFileSync(statePaths(vm.home).status, 'utf8'));
    return typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}
