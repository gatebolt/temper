// temper update, and the last part of it, which the version just installed runs as `temper finish-update`.
//
// It can be killed anywhere, and nothing here depends on its own cleanup: the service stays enabled, its pause names it,
// and npm keeps the old package beside the new one until that is whole. From these the next update knows what is left.
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { appendEvent } from '../events.ts';
import { isNewer, readVersion, versionText } from '../version.ts';
import {
  PLUGINS,
  inWords,
  PLUGIN_MS,
  npmFolderCheck,
  otherCopyCheck,
  otherVersion,
  pluginCheck,
  printChecks,
  readPlugins,
  serviceFacts,
  warning,
} from './checks.ts';
import type { Check, ServiceFacts } from './checks.ts';
import type { Vm } from './context.ts';
import { NOT_INSTALLED, NOT_RENEWED, STOPPED, currentCard, pausedNote } from './control.ts';
import { isLink } from './disk.ts';
import { bringUp, finishesFirst, printDown, whileIdle } from './drain.ts';
import { finishing } from './finishing.ts';
import { isUnderLock, locked } from './lock.ts';
import type { Command } from './main.ts';
import { isLeftBy } from './pause.ts';
import { DONE, needsSetup, setUpPlugins } from './plugin-setup.ts';
import { limited, readNpm, sameFile } from './programs.ts';
import {
  activity,
  asService,
  incompleteFile,
  isEnabled,
  readStatus,
  renewUnit,
  isWatcherUp,
  serviceState,
  switchService,
  unitPath,
  whyFailed,
} from './service.ts';
import { showStop } from './show-stop.ts';
import { Cancelled } from './terminal.ts';
import { syncTimer } from './timer-sync.ts';
import { recorded } from './update-outcome.ts';

const PACKAGE = '@gatebolt/temper';
const VIEW_MS = 30_000;
const INSTALL_MS = 5 * 60_000;
// npm's own limits, for each of its few requests: it gives up and puts the old version back long before INSTALL_MS, where
// being killed would leave neither.
const NPM_LIMITS = {
  npm_config_fetch_timeout: '30000',
  npm_config_fetch_retries: '1',
  npm_config_fetch_retry_mintimeout: '2000',
  npm_config_fetch_retry_maxtimeout: '5000',
};
// A pinned plugin is never updated: it stays at the commit temper pins.
const following = PLUGINS.filter((p) => p.marketplace.ref === null);
// The most `claude plugin` commands finish-update runs that change something: setting up each plugin and its
// marketplace, then updating each one that follows its marketplace's newest commit.
const marketplacesOf = (plugins: typeof PLUGINS) => new Set(plugins.map((p) => p.marketplace.name)).size;
const MOST_PLUGIN_COMMANDS = marketplacesOf(PLUGINS) + PLUGINS.length + marketplacesOf(following) + following.length;
// Renewing the unit and the timer, and starting the watcher again.
const REST_MS = 14 * 60_000;
const FINISH_UPDATE_MS = MOST_PLUGIN_COMMANDS * PLUGIN_MS + REST_MS;
// finish-update's own exit code: all is done, but the watcher doesn't stay up, and it has said why.
const DOWN = 3;

const putThere = (version: string) => `npm install -g ${PACKAGE}@${version}`;
const exitCode = (vm: Vm, code: number) => (vm.signal.aborted ? 130 : code);

// Numbers only: it goes into a command line, and nothing else is ever published as the newest.
const PLAIN = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;

// The newest version, or an Error saying why there is none to give.
async function newest(vm: Vm): Promise<string | Error> {
  const r = await readNpm(limited(vm, VIEW_MS), ['view', PACKAGE, 'version']);
  if (vm.signal.aborted) throw new Cancelled();
  // npm's E404: the registry has no such package.
  if (r.status !== 0 && /^npm (error|ERR!) code E404$/m.test(r.stderr)) {
    return new Error(`${PACKAGE} isn't published on npm yet, so there is no version to update to (${whyFailed(r)})`);
  }
  if (r.status !== 0) return new Error(`can't ask npm for the newest version: ${whyFailed(r)}`);
  const version = r.stdout.trim();
  return PLAIN.test(version) ? version : new Error('npm gave no version of temper that can be installed');
}

const packageIn = (prefix: string) => path.join(prefix, 'lib', 'node_modules', PACKAGE);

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

const unitText = (vm: Vm) => {
  try {
    return readFileSync(unitPath(vm.home), 'utf8');
  } catch {
    return null;
  }
};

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
    const outcome = await bringUp(vm, 'start');
    if (outcome.state === 'down') printDown(vm, `temper ${version} is installed`, outcome);
  }
  if (before) await printWayBack(vm, before);
  return exitCode(vm, 1);
}

// Whether all of the package is there, as far as the last update and npm's own traces tell.
function isWhole(vm: Vm, prefix: string) {
  try {
    return readVersion(vm.pluginDir) !== null && !leftByNpm(prefix).length && !existsSync(incompleteFile(vm.home));
  } catch {
    return false;
  }
}

const quoted = (file: string) => `'${file.replaceAll("'", `'\\''`)}'`;
const repairOf = (prefix: string, version: string) =>
  `rm -rf ${quoted(path.join(path.dirname(packageIn(prefix)), '.temper-'))}*; ${putThere(version)} && temper update`;
const incomplete = (prefix: string, version: string) =>
  `temper's files may be incomplete, so the watcher stays off. To repair it: ${repairOf(prefix, version)}`;

// `from` is null when what is there may not be whole.
async function install(given: Vm, prefix: string, from: string | null, to: string): Promise<number> {
  const vm = finishing(given);
  const canStart = () => from !== null && isWhole(vm, prefix);
  if (!(await switchOff(given, canStart()))) {
    if (!canStart()) vm.err(incomplete(prefix, to));
    throw new Cancelled();
  }
  try {
    return await replace(vm, prefix, from, to);
  } catch (err) {
    if (canStart()) await bringUp(vm, 'start');
    else vm.err(incomplete(prefix, to));
    throw err;
  }
}

// Only called with the watcher off.
async function replace(vm: Vm, prefix: string, from: string | null, to: string): Promise<number> {
  const before = from === null || from === to ? null : { version: from, unit: unitText(vm) };
  const repair = repairOf(prefix, to);
  vm.out(`Installing temper ${to}…`);
  vm.out(`If this is cut off and temper is gone: ${repair}`);
  // Also where it can be found once the screen is gone.
  const line = `update: installing temper ${to}; if temper is gone afterwards: ${repair}`;
  appendEvent(line, { home: vm.home, now: () => new Date(vm.now()) });
  // Before npm's own sign is cleared, so that there is always one.
  writeFileSync(incompleteFile(vm.home), '');
  for (const folder of leftByNpm(prefix)) rmSync(folder, { recursive: true, force: true });
  const r = await vm.run('npm', ['install', '-g', `${PACKAGE}@${to}`], {
    cwd: vm.home,
    env: { ...vm.env, npm_config_update_notifier: 'false', ...NPM_LIMITS },
    timeoutMs: INSTALL_MS,
  });
  const onDisk = readVersion(vm.pluginDir);
  const known = () => rmSync(incompleteFile(vm.home), { force: true });
  if (r.status === 0 && onDisk === to) {
    known();
    vm.out('Installed. The new version finishes the update…');
    return finish(vm, to, `Updated to temper ${to}.`, before);
  }
  vm.err(`npm couldn't install temper ${to}:`);
  for (const line of (r.stderr.trim() || `it ended with ${r.status}`).split('\n').slice(0, 5)) vm.err(`  ${line}`);
  if (from === null || onDisk !== from || leftByNpm(prefix).length) {
    vm.err(incomplete(prefix, to));
    return exitCode(vm, 1);
  }
  known();
  vm.err(`temper ${from} is still installed.`);
  const outcome = await bringUp(vm, 'start');
  if (outcome.state === 'up') vm.err('The watcher runs again.');
  if (outcome.state === 'off') vm.err(STOPPED);
  if (outcome.state === 'down') printDown(vm, 'It was started again', outcome);
  return exitCode(vm, 1);
}

// Stops the watcher, if there is one, and shows each step of it. When that fails it is started again, if it can be.
async function stopWatcher(given: Vm, canStart = true): Promise<void> {
  const vm = finishing(given);
  const active = await activity(vm);
  if (active === null) return;
  let aboutCards: string[];
  try {
    aboutCards = await showStop(vm, () => switchService(vm, 'stop'), {
      isRunning: isWatcherUp(active),
      startsAgain: true,
    });
  } catch (err) {
    if (canStart) await bringUp(vm, 'start');
    throw err;
  }
  if (!given.signal.aborted) vm.out('The watcher is off.');
  aboutCards.forEach(vm.out);
}

// False when Ctrl-C came meanwhile: then the watcher is started again, if it can be.
async function switchOff(given: Vm, canStart = true): Promise<boolean> {
  await stopWatcher(given, canStart);
  if (!given.signal.aborted) return true;
  const outcome = canStart ? await bringUp(given, 'start') : null;
  if (outcome?.state === 'down') printDown(given, 'Nothing was updated', outcome);
  return false;
}

// systemd's own restart would start the new watcher before the last steps of the old one were read.
async function restart(vm: Vm, version: string, { showsStop }: { showsStop: boolean }): Promise<number> {
  if (showsStop) await stopWatcher(vm);
  const outcome = await bringUp(vm, showsStop ? 'start' : 'restart');
  if (outcome.state === 'up') vm.out(`Restarted: the watcher runs ${version}.`);
  else if (outcome.state === 'down') printDown(vm, 'It was restarted', outcome);
  else vm.out(outcome.state === 'off' ? STOPPED : NOT_INSTALLED);
  return exitCode(vm, outcome.state === 'down' ? 1 : 0);
}

// Why the last part has to run though the newest version is installed, or null.
function unfinished(vm: Vm, { active, enabled }: ServiceFacts): string | null {
  if (isLeftBy(vm.home, 'update')) return 'The last update was cut off, so it is finished now.';
  return enabled && active !== 'active' ? "The watcher is switched on but doesn't run, so it is started again." : null;
}

export const update: Command = {
  name: 'update',
  summary: 'Install the newest temper, and its plugins with it, after the current card.',
  help: `Usage: temper update [--now]

Install the newest temper, and its plugins with it, after the current card.

It waits for the card being built, switches the watcher off and installs the new
version. It adds a plugin that is missing and switches on one that is switched
off. It never moves the Tech writer's two plugins: one at another commit than
temper pins is a warning with the commands to run. Then it updates Superpowers
and Matt's skills and switches the watcher back on. A paused or stopped watcher
stays so. When temper is the newest already, the plugins are left as they are:
temper status says what is wrong with them and how to put it right.

--now doesn't wait: a card being built is cut off and goes to Blocked, and is not
built again until you act on its NEEDS YOU comment. It shows each step of that, as
temper stop does. A pull request being opened is opened after the next start. An
update that was cut off is finished by the next one.`,
  async run(args, vm) {
    const { now } = parseArgs({ args, options: { now: { type: 'boolean', default: false } } }).values;
    return (await recorded(vm, 'update', (v) => runUpdate(v, { now }))).code;
  },
};

type Patience = { now: boolean; givesUpAtLimit?: boolean };

// Today's update, under the lock. The scheduled run goes through here too, so each run is recorded once.
export const runUpdate = (vm: Vm, patience: Patience): Promise<number> =>
  locked(vm, 'update', (own) => run(own, patience));

export { newest };

async function run(vm: Vm, { now, givesUpAtLimit }: Patience): Promise<number> {
  const asked = await readNpm(limited(vm), ['prefix', '-g']);
  if (vm.signal.aborted) throw new Cancelled();
  const prefix = asked.stdout.trim();
  if (asked.status !== 0 || !prefix) throw new Error(`can't tell where npm's global folder is: ${whyFailed(asked)}`);
  const elsewhere = notGlobal(vm, prefix);
  if (elsewhere) {
    vm.err(elsewhere);
    return 1;
  }
  // A copy that may be incomplete is repaired first, which moves the service to it too.
  const other = isWhole(vm, prefix) ? otherCopyCheck(vm, 'broken') : null;
  if (other) {
    printChecks(vm, [other]);
    return 1;
  }

  const installed = readVersion(vm.pluginDir);
  const latest = await newest(vm);
  const facts = await serviceFacts(vm);
  if (facts.state === null) throw new Error(facts.problem);
  const idle = async (fn: () => Promise<number>) => {
    const code = await whileIdle(vm, 'update', { now, givesUpAtLimit, keepPause: () => !isWhole(vm, prefix) }, () =>
      finishesFirst(vm, fn),
    );
    const paused = code !== 1 && pausedNote(vm);
    if (paused) vm.out(paused);
    return code;
  };

  const version = versionText(installed);
  const isCut = !isWhole(vm, prefix);
  const isNew = typeof latest === 'string' && isNewer(latest, version);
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

  const left = isCut ? null : unfinished(vm, facts);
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
  const running = otherVersion(vm, facts);
  if (running === null) {
    const runs = facts.state === 'running' ? ', and the watcher runs it' : '';
    vm.out(`temper ${version} is the newest${runs}: nothing to update.`);
    return 0;
  }
  vm.out(`temper ${version} is installed, but the watcher still runs ${running}.`);
  return idle(async () => restart(vm, version, { showsStop: now && currentCard(vm, await serviceState(vm)) !== null }));
}

// A newer temper can need plugins the VM doesn't have yet.
async function setUpMissing(vm: Vm): Promise<Check[]> {
  const plugins = await readPlugins(vm);
  if (!Array.isArray(plugins)) return [{ ...plugins, fix: 'temper install' }];
  // A pinned plugin at another commit is left for the user: moving it would remove its marketplace.
  const stale = plugins
    .filter((p) => p.state === 'unpinned')
    .map((p): Check => ({ ...pluginCheck(p), result: 'warning' }));
  const unset = needsSetup(plugins);
  if (!unset.length) return stale;
  const problem = await setUpPlugins(asService(vm), plugins);
  if (problem) return [...stale, warning('plugin', problem.found, problem.fix)];
  for (const [state, done] of Object.entries(DONE)) {
    const these = unset.filter((p) => p.state === state);
    if (these.length) vm.out(`  ✓ ${inWords(these.map((p) => p.label))} ${done}`);
  }
  return stale;
}

async function updatePlugins(vm: Vm) {
  const service = asService(vm);
  const setupProblems = await setUpMissing(vm);
  const failedUpdates: Check[] = [];
  const claude = async (what: string, args: string[]) => {
    const r = await service.run(service.claude, args, { timeoutMs: PLUGIN_MS });
    if (r.status !== 0)
      failedUpdates.push(warning('plugin', `${what} couldn't be updated: ${whyFailed(r)}`, `claude ${args.join(' ')}`));
  };
  for (const name of new Set(following.map((p) => p.marketplace.name))) {
    await claude(`The marketplace ${name}`, ['plugin', 'marketplace', 'update', name]);
  }
  for (const { id } of following) await claude(`The plugin ${id}`, ['plugin', 'update', id, '--scope', 'user']);
  if (!failedUpdates.length) vm.out(`  ✓ ${inWords(following.map((p) => p.label))} are up to date`);
  printChecks(vm, [...setupProblems, ...failedUpdates]);
}

// Left out of the help. The service is off when it runs, and an earlier version waits for it and holds the pause.
export const finishUpdate: Command = {
  name: 'finish-update',
  summary: 'The last part of temper update, which runs it.',
  help: `Usage: temper finish-update

The last part of temper update, which runs it.`,
  async run(args, given) {
    parseArgs({ args, options: {} });
    return isUnderLock(given.home) ? lastPart(given) : locked(given, 'update', lastPart);
  },
};

async function lastPart(given: Vm): Promise<number> {
  const vm = finishing(given);
  const state = await serviceState(vm);
  if (state === 'running') {
    vm.err('The watcher is running, so nothing was changed: temper update stops it first.');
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
  const warning = await syncTimer(vm);
  if (warning) printChecks(vm, [warning]);
  const outcome = await bringUp(vm, 'start');
  if (outcome.state !== 'down') {
    vm.out(`  ${outcome.state === 'up' ? '✓ The watcher runs' : STOPPED}`);
    return 0;
  }
  printDown(vm, `temper ${versionText(readVersion(vm.pluginDir))} is installed`, outcome);
  return DOWN;
}
