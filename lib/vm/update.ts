// temper update, and the last part of it, which the version just installed runs as `temper finish-update`.
//
// It can be killed anywhere, and nothing here depends on its own cleanup: the service stays enabled, its pause names it,
// and `update.json` says which versions were involved. From these the next update knows what is left to do.
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { statePaths } from '../paths.ts';
import { readVersion, versionText } from '../version.ts';
import type { StatusFile } from '../watch.ts';
import { PLUGINS, npmFolderCheck, otherVersion, printChecks, serviceFacts } from './checks.ts';
import type { ServiceFacts } from './checks.ts';
import type { RunResult, Vm } from './context.ts';
import { NOT_INSTALLED, STOPPED, pausedNote } from './control.ts';
import { bringUp, finishesFirst, finishing, printDown, whileIdle } from './drain.ts';
import type { Command } from './main.ts';
import { isLeftBy } from './pause.ts';
import { limited, locate, readNpm, sameFile } from './programs.ts';
import {
  asService,
  firstLine,
  isEnabled,
  readStatus,
  readUnit,
  serviceState,
  switchService,
  writeUnit,
} from './service.ts';
import { Cancelled } from './terminal.ts';

const PACKAGE = '@gatebolt/temper';
const VIEW_MS = 30_000;
const INSTALL_MS = 5 * 60_000;
const PLUGIN_MS = 2 * 60_000;
// More than all that finish-update does can take.
const FINISH_UPDATE_MS = 20 * 60_000;
// finish-update's own exit code: all is done, but the watcher doesn't stay up, and it has said why.
const DOWN = 3;

const putThere = (version: string) => `npm install -g ${PACKAGE}@${version} && temper update`;
const exitCode = (vm: Vm, code: number) => (vm.signal.aborted ? 130 : code);

// The last update. `installing`: npm hasn't said that all of `to` is in place. `installed`: it has. `failed`: `to` didn't
// work here. `back`: the same, and `from` is in place again.
type Update = { from: string | null; to: string; state: 'installing' | 'installed' | 'failed' | 'back' };
const updateFile = (vm: Vm) => path.join(statePaths(vm.home).state, 'update.json');

function readUpdate(vm: Vm): Update | null {
  try {
    const value = JSON.parse(readFileSync(updateFile(vm), 'utf8'));
    return typeof value?.to === 'string' ? value : null;
  } catch {
    return null;
  }
}

function saveUpdate(vm: Vm, update: Update | null) {
  const file = updateFile(vm);
  if (!update) return rmSync(file, { force: true });
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(update)}\n`);
  renameSync(temp, file);
}

// Numbers only: it goes into a command line, and nothing else is ever published as the newest.
const PLAIN = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;

function isNewer(version: string, than: string | null) {
  const [a, b] = [version, than ?? ''].map((v) => /^(\d+)\.(\d+)\.(\d+)/.exec(v)?.slice(1).map(Number));
  if (!b) return true;
  const n = a!.findIndex((part, i) => part !== b[i]);
  // 0.18.0 comes after 0.18.0-rc.1.
  return n < 0 ? than!.includes('-') : a![n] > b[n];
}

// The newest version, or an Error saying why there is none to give.
async function newest(vm: Vm): Promise<string | Error> {
  const r = await readNpm(limited(vm, VIEW_MS), ['view', PACKAGE, 'version']);
  if (vm.signal.aborted) throw new Cancelled();
  if (r.status !== 0) return new Error(`can't ask npm for the newest version: ${reason(r)}`);
  const version = r.stdout.trim();
  return PLAIN.test(version) ? version : new Error('npm gave no version of temper that can be installed');
}

const reason = (r: RunResult) => firstLine(r.stderr) || `it ended with ${r.status}`;

// Why npm can't replace this temper, or null.
function notGlobal(vm: Vm, prefix: string): string | null {
  const folder = path.join(prefix, 'lib', 'node_modules', PACKAGE);
  // `npm link` makes it a link to a checkout, which an update would leave behind.
  const isLink = lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink();
  if (!isLink && sameFile(path.join(folder, 'dist'), vm.pluginDir)) return null;
  return (
    `This temper runs from ${vm.pluginDir}, not from npm's global folder (${prefix}), so it can't update itself. ` +
    `To have one there: npm install -g ${PACKAGE}`
  );
}

// Starts the watcher again unless `temper stop` switched it off. Empty when it stays up or is to be off.
async function startAgain(vm: Vm): Promise<string[]> {
  if ((await serviceState(vm)) === 'missing' || !(await isEnabled(vm))) return [];
  return bringUp(vm, 'start');
}

// The last part, by the code of the version that is installed now. Returns the exit code.
async function finish(given: Vm, version: string, done: string): Promise<number> {
  const vm = finishing(given);
  const script = path.join(vm.pluginDir, 'bin', 'temper');
  const r = await vm.run(process.execPath, [script, 'finish-update'], { cwd: vm.home, timeoutMs: FINISH_UPDATE_MS });
  const lines = (text: string) => text.split('\n').filter((line) => line.trim());
  lines(r.stdout).forEach(vm.out);
  lines(r.stderr).forEach(vm.err);
  const update = readUpdate(vm);
  if (r.status === 0) {
    const isBack = update?.state === 'failed' && update.to !== version;
    saveUpdate(vm, isBack ? { ...update, state: 'back' } : null);
    vm.out(done);
    return exitCode(vm, 0);
  }
  if (r.status !== DOWN) {
    vm.err("The new version didn't finish the update.");
    const down = await startAgain(vm);
    if (down.length) printDown(vm, `temper ${version} is installed`, down);
  }
  if (update?.to === version && update.from) {
    // Without it, the way back would install this version again.
    saveUpdate(vm, { ...update, state: 'failed' });
    vm.err(`To go back to ${update.from}: ${putThere(update.from)}`);
  }
  return exitCode(vm, 1);
}

// Where npm keeps this package, and beside it, while it replaces the package, the old one as `.temper-<hash>`.
const scopeFolder = (vm: Vm) => path.dirname(path.dirname(vm.pluginDir));

// An npm that was killed leaves the old one there, and every later install then fails on it (ENOTEMPTY).
function clearRetired(vm: Vm) {
  for (const name of readdirSync(scopeFolder(vm))) {
    if (/^\.temper-[A-Za-z0-9]+$/.test(name))
      rmSync(path.join(scopeFolder(vm), name), { recursive: true, force: true });
  }
}

async function install(given: Vm, from: string | null, to: string): Promise<number> {
  // Both before the watcher is off: a full disk or a folder that can't be changed must not leave it so.
  clearRetired(given);
  const before = readUpdate(given);
  saveUpdate(given, { from, to, state: 'installing' });
  if (!(await switchOff(given))) {
    saveUpdate(given, before);
    throw new Cancelled();
  }
  try {
    return await replace(finishing(given), from, to);
  } catch (err) {
    await startAgain(finishing(given));
    throw err;
  }
}

// With the watcher off.
async function replace(vm: Vm, from: string | null, to: string): Promise<number> {
  const repair = `rm -rf ${scopeFolder(vm)}/.temper-*; ${putThere(to)}`;
  vm.out(`Installing temper ${to}…`);
  vm.out(`If this is cut off and temper is gone: ${repair}`);
  const r = await vm.run('npm', ['install', '-g', `${PACKAGE}@${to}`], {
    cwd: vm.home,
    env: { ...vm.env, npm_config_update_notifier: 'false' },
    timeoutMs: INSTALL_MS,
  });
  const onDisk = readVersion(vm.pluginDir);
  if (r.status === 0 && onDisk === to) {
    saveUpdate(vm, { from, to, state: 'installed' });
    vm.out('Installed. The new version finishes the update…');
    return finish(vm, to, `Updated to temper ${to}.`);
  }
  vm.err(`npm couldn't install temper ${to}:`);
  for (const line of (r.stderr.trim() || `it ended with ${r.status}`).split('\n').slice(0, 5)) vm.err(`  ${line}`);
  if (from === null || onDisk !== from) {
    vm.err(`temper's files are incomplete. To repair it: ${repair}`);
    return exitCode(vm, 1);
  }
  saveUpdate(vm, null);
  vm.err(`temper ${from} is still installed.`);
  const down = await startAgain(vm);
  if (down.length) printDown(vm, 'It was started again', down);
  else vm.err((await serviceState(vm)) === 'running' ? 'The watcher runs again.' : 'The watcher is as it was.');
  return exitCode(vm, 1);
}

// Stops the watcher, if there is one. False when Ctrl-C came meanwhile, and the watcher is as it was.
async function switchOff(given: Vm): Promise<boolean> {
  const vm = finishing(given);
  if ((await serviceState(vm)) !== 'missing') {
    try {
      await switchService(vm, 'stop');
    } catch (err) {
      await startAgain(vm);
      throw err;
    }
    if (!given.signal.aborted) vm.out('The watcher is off.');
  }
  if (!given.signal.aborted) return true;
  const down = await startAgain(vm);
  if (down.length) printDown(vm, 'Nothing was updated', down);
  return false;
}

async function restart(vm: Vm, version: string): Promise<number> {
  const down = await bringUp(vm, 'restart');
  if (down.length) printDown(vm, 'It was restarted', down);
  else vm.out(`Restarted: the watcher runs ${version}.`);
  return exitCode(vm, down.length ? 1 : 0);
}

// What is left to do when the newest version that works is installed: why, or null for nothing.
function unfinished(vm: Vm, version: string, { state, active, enabled }: ServiceFacts): string | null {
  const last = readUpdate(vm);
  if (last?.to === version || isLeftBy(vm.home, 'update')) {
    return 'The last update was cut off or failed, so it is finished now.';
  }
  if (last?.state === 'failed' && last.from === version) return `temper ${version} is put back in place.`;
  // Its service file may name other files than this temper's, so a restart alone could bring the same one back.
  const report: Partial<StatusFile> | null = readStatus(vm);
  if (state === 'running' && report && report.version === undefined) {
    return `The watcher still runs a version from before temper update, so it is moved to ${version}.`;
  }
  return enabled && active !== 'active' ? "The watcher is switched on but doesn't run, so it is started again." : null;
}

export const update: Command = {
  name: 'update',
  summary: 'Install the newest temper and plugins, after the current card.',
  help: `Usage: temper update [--now]

Install the newest temper and plugins, after the current card.

It waits for the card being built, switches the watcher off, installs the new
version and switches the watcher back on. A paused or stopped watcher stays so.
--now doesn't wait: the card is cut off and built again later. An update that
was cut off is finished by the next one.`,
  async run(args, vm) {
    const { now } = parseArgs({ args, options: { now: { type: 'boolean', default: false } } }).values;
    const prefix = await readNpm(limited(vm), ['prefix', '-g']);
    if (vm.signal.aborted) throw new Cancelled();
    if (prefix.status !== 0) throw new Error(`can't tell where npm's global folder is: ${reason(prefix)}`);
    const elsewhere = notGlobal(vm, prefix.stdout.trim());
    if (elsewhere) {
      vm.err(elsewhere);
      return 1;
    }

    const installed = readVersion(vm.pluginDir);
    const latest = await newest(vm);
    const facts = await serviceFacts(vm);
    if (facts.state === null) throw new Error(facts.problem);
    const last = readUpdate(vm);
    const idle = async (fn: () => Promise<number>) => {
      const code = await whileIdle(vm, 'update', { now }, () => finishesFirst(vm, fn));
      const paused = code !== 1 && pausedNote(vm);
      if (paused) vm.out(paused);
      return code;
    };

    if (typeof latest === 'string' && isNewer(latest, installed)) {
      if (last?.to !== latest || !['failed', 'back'].includes(last.state)) {
        const folder = npmFolderCheck(prefix);
        if (folder.result !== 'ok') {
          printChecks(vm, [folder]);
          return 1;
        }
        vm.out(`temper ${latest} is out, and this is ${versionText(installed)}.`);
        return idle(() => install(vm, installed, latest));
      }
      vm.out(
        `temper ${latest} is out, but it didn't work here, so it isn't installed again. ` +
          `To try it again: ${putThere(latest)}`,
      );
    }

    const version = versionText(installed);
    if (last?.to === version && last.state === 'installing') {
      vm.out(`The last update was cut off while npm was at work, so temper ${version} is installed again.`);
      return idle(() => install(vm, last.from, version));
    }
    const left = unfinished(vm, version, facts);
    if (latest instanceof Error) {
      if (!left) throw latest;
      vm.err(`${latest.message}.`);
    }
    if (left) {
      vm.out(left);
      return idle(async () => {
        if (!(await switchOff(vm))) throw new Cancelled();
        return finish(
          vm,
          version,
          last?.to === version ? `Updated to temper ${version}.` : `temper ${version} is in place.`,
        );
      });
    }
    const other = otherVersion(vm, facts);
    if (other === null) {
      const runs = facts.state === 'running';
      if (latest === installed || !last) {
        vm.out(`temper ${version} is the newest${runs ? ', and the watcher runs it' : ''}: nothing to update.`);
      } else vm.out(runs ? `The watcher runs ${version}: nothing to update.` : 'Nothing to update.');
      return 0;
    }
    vm.out(`temper ${version} is installed, but the watcher still runs ${other}.`);
    return idle(() => restart(vm, version));
  },
};

async function updatePlugins(vm: Vm) {
  const service = asService(vm);
  const problems: string[][] = [];
  const claude = async (what: string, args: string[]) => {
    const r = await service.run(service.claude, args, { timeoutMs: PLUGIN_MS });
    if (r.status !== 0) problems.push([`${what} couldn't be updated: ${reason(r)}`, `claude ${args.join(' ')}`]);
  };
  await claude("Claude Code's list of plugins", ['plugin', 'marketplace', 'update', 'claude-plugins-official']);
  for (const { id } of PLUGINS) await claude(`The plugin ${id}`, ['plugin', 'update', id, '--scope', 'user']);
  if (!problems.length) vm.out("  ✓ Superpowers and Matt's skills are up to date");
  printChecks(
    vm,
    problems.map(([found, fix]) => ({ name: 'plugin', result: 'warning', found, fix })),
  );
}

// This version's service file. It keeps the claude and the folders of the one there, as this shell may know fewer.
async function renewUnit(vm: Vm) {
  const { claude, folders } = readUnit(vm.home);
  const PATH = [folders, vm.env.PATH].filter(Boolean).join(':');
  const file = (claude && locate(path.basename(claude), path.dirname(claude))) ?? locate('claude', PATH);
  if (!file) throw new Error("Claude Code isn't installed");
  await writeUnit({ ...vm, env: { ...vm.env, PATH } }, file);
}

// Left out of the help. The service is off when it runs, and an earlier version waits for it and holds the pause.
export const finishUpdate: Command = {
  name: 'finish-update',
  summary: 'The last part of temper update, which runs it.',
  help: `Usage: temper finish-update

The last part of temper update, which runs it.`,
  async run(args, given) {
    parseArgs({ args, options: {} });
    const vm = finishing(given);
    const state = await serviceState(vm);
    if (state === 'running') {
      given.err('The watcher is running, so nothing was changed: temper update stops it first.');
      return 1;
    }
    await updatePlugins(vm);
    if (state === 'missing') {
      vm.out(`  ${NOT_INSTALLED}`);
      return 0;
    }
    try {
      await renewUnit(vm);
    } catch (err) {
      // The old one still starts this version: npm's folder keeps its place.
      const found = `The service file couldn't be renewed: ${(err as Error).message}`;
      printChecks(vm, [{ name: 'unit', result: 'warning', found, fix: 'temper install' }]);
    }
    if (!(await isEnabled(vm))) {
      vm.out(`  ${STOPPED}`);
      return 0;
    }
    const down = await bringUp(vm, 'start');
    if (!down.length) {
      vm.out('  ✓ The watcher runs');
      return 0;
    }
    printDown(vm, `temper ${versionText(readVersion(vm.pluginDir))} is installed`, down);
    return DOWN;
  },
};
