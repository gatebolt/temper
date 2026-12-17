// temper update, and the last part of it, which the version just installed runs as `temper finish-update`.
//
// It can be killed anywhere, and nothing here depends on its own cleanup: the service stays enabled, its pause names it,
// and npm keeps the old package beside the new one until that is whole. From these the next update knows what is left.
import { lstatSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { appendEvent } from '../events.ts';
import { readVersion, versionText } from '../version.ts';
import type { StatusFile } from '../watch.ts';
import { PLUGINS, npmFolderCheck, otherVersion, printChecks, serviceFacts } from './checks.ts';
import type { ServiceFacts } from './checks.ts';
import type { RunResult, Vm } from './context.ts';
import { NOT_INSTALLED, NOT_RENEWED, STOPPED, pausedNote } from './control.ts';
import { bringUp, finishesFirst, finishing, printDown, whileIdle } from './drain.ts';
import type { Command } from './main.ts';
import { isLeftBy } from './pause.ts';
import { limited, readNpm, sameFile } from './programs.ts';
import {
  activity,
  asService,
  firstLine,
  isEnabled,
  readStatus,
  renewUnit,
  serviceState,
  switchService,
  unitPath,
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

const putThere = (version: string) => `npm install -g ${PACKAGE}@${version}`;
const exitCode = (vm: Vm, code: number) => (vm.signal.aborted ? 130 : code);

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

// Where npm keeps this package.
const packageIn = (prefix: string) => path.join(prefix, 'lib', 'node_modules', PACKAGE);
const isLink = (file: string) => lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;

// Why npm can't replace this temper, or null.
function notGlobal(vm: Vm, prefix: string): string | null {
  const folder = packageIn(prefix);
  // `npm link` makes it a link to a checkout, which an update would leave behind.
  if (!isLink(folder) && sameFile(path.join(folder, 'dist'), vm.pluginDir)) return null;
  return (
    `This temper runs from ${vm.pluginDir}, not from npm's global folder (${prefix}), so it can't update itself. ` +
    `To have one there: npm install -g ${PACKAGE}`
  );
}

// While npm replaces a package it keeps the old one beside it, as `.temper-` and 8 letters or digits. It is still there
// when npm was killed: then the package may not be whole, and every later install fails on it (ENOTEMPTY).
function leftByNpm(prefix: string): string[] {
  const scope = path.dirname(packageIn(prefix));
  if (isLink(scope)) return [];
  return readdirSync(scope, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\.temper-[A-Za-z0-9]{8}$/.test(entry.name))
    .map((entry) => path.join(scope, entry.name));
}

// Starts the watcher again unless `temper stop` switched it off. Empty when it stays up or is to be off.
async function startAgain(vm: Vm): Promise<string[]> {
  if ((await serviceState(vm)) === 'missing' || !(await isEnabled(vm))) return [];
  return bringUp(vm, 'start');
}

const unitText = (vm: Vm) => {
  try {
    return readFileSync(unitPath(vm.home), 'utf8');
  } catch {
    return null;
  }
};

// The version that was there before, and its service file.
type Before = { version: string; unit: string | null };

// After a new version failed. The service is still enabled, so systemd starts whatever version is on disk.
async function printWayBack(vm: Vm, { version, unit }: Before) {
  const back = `To go back to ${version}: ${putThere(version)}`;
  const isOn = (await serviceState(vm)) !== 'missing' && (await isEnabled(vm));
  if (!isOn) return vm.err(back);
  const active = await activity(vm);
  // systemd leaves one alone that ended without an error, and only `temper start` writes the old service file again.
  if (unitText(vm) !== unit || (active !== 'active' && active !== 'activating'))
    return vm.err(`${back} && temper start`);
  vm.err(back);
  const when =
    active === 'active' ? 'restarts on it by itself between two cards' : 'comes up on it by itself within a minute';
  vm.err(`The watcher ${when}: temper status shows it.`);
}

// The last part, by the code of the version that is installed now. Returns the exit code.
async function finish(given: Vm, version: string, done: string, before: Before | null): Promise<number> {
  const vm = finishing(given);
  const script = path.join(vm.pluginDir, 'bin', 'temper');
  const r = await vm.run(process.execPath, [script, 'finish-update'], { cwd: vm.home, timeoutMs: FINISH_UPDATE_MS });
  const lines = (text: string) => text.split('\n').filter((line) => line.trim());
  lines(r.stdout).forEach(vm.out);
  lines(r.stderr).forEach(vm.err);
  if (r.status === 0) {
    vm.out(done);
    // A watcher writes its first report as it starts. One that hangs doesn't see that its files change, either.
    if ((await serviceState(vm)) === 'running' && readStatus(vm)?.version !== version) {
      vm.out("The watcher runs, but hasn't reported yet: temper status shows whether it does.");
      if (before) {
        vm.out(
          `If it doesn't: to go back to ${before.version}: ${putThere(before.version)} && temper stop && temper start`,
        );
      }
    }
    return exitCode(vm, 0);
  }
  if (r.status !== DOWN) {
    vm.err("The new version didn't finish the update.");
    const down = await startAgain(vm);
    if (down.length) printDown(vm, `temper ${version} is installed`, down);
  }
  if (before) await printWayBack(vm, before);
  return exitCode(vm, 1);
}

// `from` is null when what is there may not be whole.
async function install(given: Vm, prefix: string, from: string | null, to: string): Promise<number> {
  if (!(await switchOff(given))) throw new Cancelled();
  const vm = finishing(given);
  try {
    return await replace(vm, prefix, from, to);
  } catch (err) {
    await startAgain(vm);
    throw err;
  }
}

// With the watcher off.
async function replace(vm: Vm, prefix: string, from: string | null, to: string): Promise<number> {
  const before = from === null || from === to ? null : { version: from, unit: unitText(vm) };
  const repair = `rm -rf ${path.dirname(packageIn(prefix))}/.temper-*; ${putThere(to)} && temper update`;
  vm.out(`Installing temper ${to}…`);
  vm.out(`If this is cut off and temper is gone: ${repair}`);
  // Also where it can be found once the screen is gone.
  const line = `update: installing temper ${to}; if temper is gone afterwards: ${repair}`;
  appendEvent(line, { home: vm.home, now: () => new Date(vm.now()) });
  for (const folder of leftByNpm(prefix)) rmSync(folder, { recursive: true, force: true });
  const r = await vm.run('npm', ['install', '-g', `${PACKAGE}@${to}`], {
    cwd: vm.home,
    env: { ...vm.env, npm_config_update_notifier: 'false' },
    timeoutMs: INSTALL_MS,
  });
  const onDisk = readVersion(vm.pluginDir);
  if (r.status === 0 && onDisk === to) {
    vm.out('Installed. The new version finishes the update…');
    return finish(vm, to, `Updated to temper ${to}.`, before);
  }
  vm.err(`npm couldn't install temper ${to}:`);
  for (const line of (r.stderr.trim() || `it ended with ${r.status}`).split('\n').slice(0, 5)) vm.err(`  ${line}`);
  if (from === null || onDisk !== from) {
    vm.err(`temper's files are incomplete. To repair it: ${repair}`);
    return exitCode(vm, 1);
  }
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

// Why the last part has to run though the newest version is installed, or null.
function unfinished(vm: Vm, version: string, { state, active, enabled }: ServiceFacts): string | null {
  if (isLeftBy(vm.home, 'update')) return 'The last update was cut off, so it is finished now.';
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
    const asked = await readNpm(limited(vm), ['prefix', '-g']);
    if (vm.signal.aborted) throw new Cancelled();
    const prefix = asked.stdout.trim();
    if (asked.status !== 0 || !prefix) throw new Error(`can't tell where npm's global folder is: ${reason(asked)}`);
    const elsewhere = notGlobal(vm, prefix);
    if (elsewhere) {
      vm.err(elsewhere);
      return 1;
    }

    const installed = readVersion(vm.pluginDir);
    const latest = await newest(vm);
    const facts = await serviceFacts(vm);
    if (facts.state === null) throw new Error(facts.problem);
    const idle = async (fn: () => Promise<number>) => {
      const code = await whileIdle(vm, 'update', { now }, () => finishesFirst(vm, fn));
      const paused = code !== 1 && pausedNote(vm);
      if (paused) vm.out(paused);
      return code;
    };

    const version = versionText(installed);
    const isCut = leftByNpm(prefix).length > 0;
    const isNew = typeof latest === 'string' && isNewer(latest, installed);
    // After an update that was cut off, npm is the one to say that the package is whole.
    const isAgain = !isNew && PLAIN.test(version) && (isCut || isLeftBy(vm.home, 'update'));
    if (typeof latest === 'string' && (isNew || isAgain)) {
      const folder = npmFolderCheck(asked);
      if (folder.result !== 'ok') {
        printChecks(vm, [folder]);
        return 1;
      }
      if (isNew) vm.out(`temper ${latest} is out, and this is ${version}.`);
      else vm.out(`The last update was cut off, so temper ${version} is installed again.`);
      return idle(() => install(vm, prefix, isCut ? null : installed, isNew ? latest : version));
    }

    const left = isCut ? null : unfinished(vm, version, facts);
    if (latest instanceof Error) {
      if (!left) throw latest;
      vm.err(`${latest.message}.`);
    }
    if (left) {
      vm.out(left);
      return idle(async () => {
        if (!(await switchOff(vm))) throw new Cancelled();
        return finish(vm, version, `temper ${version} is in place.`, null);
      });
    }
    const other = otherVersion(vm, facts);
    if (other === null) {
      const runs = facts.state === 'running' ? ', and the watcher runs it' : '';
      vm.out(`temper ${version} is the newest${runs}: nothing to update.`);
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
      const found = `${NOT_RENEWED}: ${(err as Error).message}`;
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
