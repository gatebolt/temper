// temper install. All that can stop it comes first, then the questions, and only then does it change anything: a Ctrl-C
// at a question leaves the VM as it was.
import { existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { keyFilePath } from '../keyfile.ts';
import { loopAlive } from '../loop-lock.ts';
import { statePaths } from '../paths.ts';
import { readVersion, versionText } from '../version.ts';
import {
  PLUGIN_MS,
  kaneoCheck,
  otherVersion,
  pluginCheck,
  printChecks,
  readPlugins,
  serviceFacts,
  storedToken,
  toolChecks,
} from './checks.ts';
import type { Check, Plugin, ServiceFacts } from './checks.ts';
import type { Vm } from './context.ts';
import { STOPPED, UNTIL_RESUME, pausedNote } from './control.ts';
import { bringUp, finishesFirst, finishing, printDown, whileIdle } from './drain.ts';
import { clearMark, readMark, writeMark } from './install-mark.ts';
import { CommandRunning, lockHolder, lockedInTurn, runningText } from './lock.ts';
import type { Command } from './main.ts';
import { isLeftBy, readPause, takePause } from './pause.ts';
import { findClaude, limited } from './programs.ts';
import { SECRETS, isInKeyring } from './secrets.ts';
import type { KaneoKey, Secret } from './secrets.ts';
import { asService, enable, firstLine, isUnitCurrent, reachSystemd, unfit, unitPath, writeUnit } from './service.ts';
import { Cancelled } from './terminal.ts';

const INSTALLING = { installing: true };
const MARKETPLACE = 'claude-plugins-official';
const PLUGINS_FINE = "  ✓ Superpowers and Matt's skills installed";

// Ends the command before anything was changed. `lines` are printed as they are.
class NotNow extends Error {
  checks: Check[];
  lines: string[];
  constructor(checks: Check[], ...lines: string[]) {
    super(lines[0]);
    this.checks = checks;
    this.lines = lines;
  }
}

const broken = (name: string, found: string, fix?: string): Check => ({ name, result: 'broken', found, fix });

// Where this copy of temper is, when that is a place it won't stay in.
function passingPlace({ pluginDir }: Vm): string | null {
  if (/\/_npx\//.test(pluginDir)) return "npx's cache, which npm clears";
  if (/\/pnpm\/(.*\/)?dlx[-/]/.test(pluginDir)) return "pnpm's cache, which pnpm clears";
  if (/\/\.claude\/plugins\//.test(pluginDir)) return "Claude's plugin folder, which each plugin update replaces";
  return null;
}

// systemd, and a watcher started by hand, which would keep the service's own from running.
async function serviceProblems(vm: Vm, { state, problem }: ServiceFacts): Promise<Check[]> {
  if (state === null) return [broken('service', problem)];
  if (state === 'missing') {
    try {
      await reachSystemd(limited(vm));
    } catch (err) {
      if (err instanceof Cancelled) throw err;
      return [broken('service', (err as Error).message)];
    }
  }
  if (state === 'running') return [];
  let pid: number;
  try {
    pid = Number(readFileSync(statePaths(vm.home).pid, 'utf8').trim());
  } catch {
    return [];
  }
  return loopAlive(pid) ? [broken('service', `A watcher runs outside its service (pid ${pid})`, `kill ${pid}`)] : [];
}

// The plugins and what systemd has, once nothing is in the way.
async function survey(vm: Vm): Promise<{ warnings: Check[]; plugins: Plugin[]; facts: ServiceFacts }> {
  const [tools, plugins, facts] = await Promise.all([
    toolChecks(vm, INSTALLING),
    readPlugins(vm, INSTALLING),
    serviceFacts(vm),
  ]);
  const checks = [...tools, ...(await serviceProblems(vm, facts))];
  if (Array.isArray(plugins)) checks.push(...plugins.filter((p) => p.state === 'failing').map(pluginCheck));
  // A claude that is missing or broken has a check that says so.
  else if (!tools.some((c) => c.name === 'claude' && c.result === 'broken'))
    checks.push({ ...plugins, result: 'broken' });
  // What was asked after Ctrl-C has no answer, and would be told as broken.
  if (vm.signal.aborted) throw new Cancelled();
  const problems = checks.filter((c) => c.result === 'broken').length;
  if (problems || !Array.isArray(plugins)) {
    const these = problems === 1 ? 'this' : `these ${problems}`;
    throw new NotNow(checks, `Nothing was changed. Fix ${these} and run temper install again.`);
  }
  return { warnings: checks.filter((c) => c.result === 'warning'), plugins, facts };
}

// What is stored already: `tested` is what its test gave, and `why` says why it can't be used.
type Stored<T> = { value: T | null; tested: Check[]; why: string };

// A secret that was tested and works, that is to be asked for, or an end to the command when it can't be told.
function judge<T>(value: T, tested: Check[], moved = ''): Stored<T> {
  const [own] = tested;
  if (own.result === 'ok') return { value, tested, why: '' };
  if (own.refused) return { value: null, tested, why: own.found };
  throw new NotNow([own], `Nothing was changed. Run temper install again when that works${moved}.`);
}

async function storedKey(vm: Vm): Promise<Stored<KaneoKey>> {
  const value = await SECRETS.kaneo.stored(vm);
  if (value) return judge(value, await SECRETS.kaneo.test(vm, value), ', or temper rotate kaneo if Kaneo has moved');
  const why = existsSync(keyFilePath(vm.home)) ? firstLine((await kaneoCheck(vm)).found) : '';
  return { value: null, tested: [], why };
}

// The token gh holds, or null.
async function heldToken(vm: Vm): Promise<string | null> {
  const held = await storedToken(vm, INSTALLING);
  if ('token' in held) return held.token;
  // Asking for another one would replace what couldn't be read.
  if (held.result === 'warning') throw new NotNow([held], 'Nothing was changed. Run temper install again.');
  return null;
}

function printStored(vm: Vm, label: string, { value, tested: [own, ...lacking], why }: Stored<unknown>) {
  if (why) vm.out(`  ✗ ${label}: ${why}`);
  if (!value) return;
  vm.out(`  ✓ ${label}: ${own.found}`);
  printChecks(vm, lacking);
}

async function askUntilItWorks<T>(vm: Vm, secret: Secret<T>, kaneo?: KaneoKey): Promise<T> {
  for (let again = false; ; again = true) {
    const value = await secret.ask(vm, { ...INSTALLING, again });
    const [own, ...lacking] = await secret.test(vm, value, kaneo);
    if (own.result !== 'ok') {
      vm.out(`    ✗ ${own.found}`);
      if (own.fix) vm.out(`      Fix: ${own.fix}`);
      continue;
    }
    vm.out(`    ✓ ${own.found}`);
    printChecks(vm, lacking);
    if (!lacking.some((c) => c.access) || (await vm.term.confirm('  Use it all the same?'))) return value;
  }
}

// Whether the watcher uses the user's own sign-in in gh, and whether gh has to store that in its file first.
async function useSignIn(vm: Vm, token: string, kaneo: KaneoKey): Promise<'as it is' | 'stored' | 'no'> {
  const [own, ...lacking] = await SECRETS.github.test(vm, token, kaneo);
  if (own.result !== 'ok') {
    vm.out(`  gh is signed in, but the watcher can't use that: ${own.found}`);
    vm.out("  The token you give takes the place of gh's sign-in.");
    return 'no';
  }
  printChecks(vm, lacking);
  vm.out('  A token just for the watcher, with only the linked repos, is safer than your own sign-in.');
  const account = own.account ?? 'an account without a name';
  if (await vm.term.confirm(`  gh is signed in as ${account}. Use this sign-in for the watcher?`)) {
    vm.out(`    ✓ ${own.found}`);
    if (!(await isInKeyring(vm))) return 'as it is';
    vm.out("    gh keeps it in a keyring, which can be closed to the watcher's service after a reboot,");
    vm.out("    so it is stored in gh's own file too.");
    return 'stored';
  }
  vm.out("  The token you give takes the place of gh's sign-in.");
  return 'no';
}

// Each is null when the one that is stored stays.
type Given = { key: KaneoKey | null; token: string | null };

// Whether the service is as temper install would leave it.
function isServiceDone(vm: Vm, claude: string, facts: ServiceFacts) {
  const isOff = facts.state === 'stopped' && !facts.enabled;
  const runsThis = facts.active === 'active' && facts.enabled && otherVersion(vm, facts) === null;
  return isUnitCurrent(vm, claude) && (isOff || runsThis);
}

// Whether a command ended before its work was done: an install, or one whose pause is still there.
function isCut({ home }: Vm) {
  const pause = readPause(home);
  return readMark(home) !== null || (pause !== null && isLeftBy(home, pause.by));
}

// Before each change, so that one that is cut off is known. `token` says that the one gh holds is the watcher's.
async function mark(vm: Vm, { token = false } = {}) {
  const before = readMark(vm.home);
  const { state, enabled, problem } = await serviceFacts(vm);
  if (state === null) throw new Error(problem);
  const on = enabled || (before?.on ?? state !== 'stopped');
  writeMark(vm.home, { on, token: token || (before?.token ?? false) });
}

// False when a plugin couldn't be put there, which is said.
async function addPlugins(vm: Vm, plugins: Plugin[]): Promise<boolean> {
  const service = asService(vm, INSTALLING);
  const change = async (what: string, args: string[]) => {
    const r = await service.run(service.claude, args, { timeoutMs: PLUGIN_MS });
    if (vm.signal.aborted) throw new Cancelled();
    if (r.status === 0) return true;
    const why = firstLine(r.stderr) || `it ended with ${r.status}`;
    printChecks(vm, [broken('plugin', `${what}: ${why}`, `claude ${args.join(' ')}`)]);
    vm.out('No key or token was saved. Once that command works, run temper install again.');
    return false;
  };
  if (plugins.some((p) => p.state === 'missing')) {
    const listed = await service.run(service.claude, ['plugin', 'marketplace', 'list', '--json']);
    const add = ['plugin', 'marketplace', 'add', `anthropics/${MARKETPLACE}`];
    const isThere = hasMarketplace(listed.stdout);
    if (!isThere && !(await change("Claude Code's official marketplace couldn't be added", add))) return false;
  }
  for (const { id, label, state } of plugins) {
    if (state === 'ok') continue;
    const [verb, done] = state === 'off' ? ['enable', 'switched on'] : ['install', 'installed'];
    if (!(await change(`${label} couldn't be ${done}`, ['plugin', verb, id, '--scope', 'user']))) return false;
  }
  vm.out(PLUGINS_FINE);
  return true;
}

function hasMarketplace(printed: string): boolean {
  try {
    return JSON.parse(printed).some((m: { name?: string }) => m.name === MARKETPLACE);
  } catch {
    return false;
  }
}

// What to say about the user's pause. This command's own ends with it.
function pauseAsAsked(vm: Vm, paused: boolean): string | null {
  if (readPause(vm.home)?.by === 'user') return pausedNote(vm);
  if (!paused) return null;
  takePause(vm.home, 'user', vm.now);
  return `Paused: ${UNTIL_RESUME}.`;
}

// Puts the service in place and has it run this version, unless the user switched it off. Returns the exit code.
async function setUpService(vm: Vm, claude: string, paused: boolean): Promise<number> {
  const before = await serviceFacts(vm);
  if (before.state === null) throw new Error(before.problem);
  await writeUnit(vm, claude);
  // Before the watcher starts, or it could take a card.
  const note = pauseAsAsked(vm, paused);
  // Read now: temper stop can have changed it since.
  const switchesOn = !before.enabled && readMark(vm.home)?.on;
  if (switchesOn) {
    try {
      await enable(vm);
    } catch (err) {
      vm.err(`temper is installed, but its watcher couldn't be switched on: ${(err as Error).message}`);
      vm.err('Once that is put right: temper install');
      return 1;
    }
  }
  const outcome = await bringUp(vm, switchesOn && before.state !== 'running' ? 'start' : 'restart');
  if (outcome.state === 'down') {
    printDown(vm, 'temper is installed', outcome);
    return 1;
  }
  clearMark(vm.home);
  const version = versionText(readVersion(vm.pluginDir));
  const started = before.state === 'running' ? `Watcher restarted, on temper ${version}` : 'Watcher started';
  vm.out(`  ${outcome.state === 'up' ? `✓ ${started}` : STOPPED}`);
  if (note) vm.out(`  ${note}`);
  return 0;
}

// All that changes anything, under the lock.
async function change(
  vm: Vm,
  plugins: Plugin[],
  { key, token }: Given,
  { claude, now, paused }: { claude: string; now: boolean; paused: boolean },
): Promise<number> {
  const wasCut = isCut(vm);
  // Before the wait for the card: a watcher from before 0.17.0 can't be kept from taking another one meanwhile.
  if (plugins.some((p) => p.state !== 'ok')) await mark(vm);
  if (!(await addPlugins(vm, plugins))) return 1;
  if (token !== null) {
    const own = finishing(vm);
    await mark(own);
    await SECRETS.github.save(own, token, INSTALLING);
    await mark(own, { token: true });
  }
  const facts = await serviceFacts(vm);
  if (vm.signal.aborted) throw new Cancelled();
  if (key === null && !wasCut && isServiceDone(vm, claude, facts)) {
    clearMark(vm.home);
    const note = pauseAsAsked(vm, paused);
    if (facts.state === 'stopped') vm.out(`  ${STOPPED}`);
    if (note) vm.out(`  ${note}`);
    return 0;
  }
  return whileIdle(vm, 'install', { now }, () =>
    finishesFirst(vm, async () => {
      const own = finishing(vm);
      await mark(own, { token: true });
      if (key !== null) await SECRETS.kaneo.save(own, key);
      return setUpService(own, claude, paused);
    }),
  );
}

async function run(vm: Vm, options: { now: boolean; paused: boolean }): Promise<number> {
  vm.out('Checking this VM…');
  const { warnings, plugins, facts } = await survey(vm);
  // The checks found one.
  const claude = findClaude(vm.env.PATH)!;
  const key = await storedKey(vm);
  const held = await heldToken(vm);
  // Until there is a service, what gh holds is the user's own sign-in, unless an install that was cut off put it there.
  const isOurs = existsSync(unitPath(vm.home)) || (readMark(vm.home)?.token ?? false);
  const tokenOf = async (kaneo: KaneoKey): Promise<Stored<string>> =>
    held !== null && isOurs
      ? judge(held, await SECRETS.github.test(vm, held, kaneo))
      : { value: null, tested: [], why: '' };
  const known = key.value && (await tokenOf(key.value));

  const isPaused = !options.paused || readPause(vm.home)?.by === 'user';
  if (
    known?.value &&
    isPaused &&
    !isCut(vm) &&
    plugins.every((p) => p.state === 'ok') &&
    isServiceDone(vm, claude, facts)
  ) {
    printChecks(vm, [...warnings.filter((c) => c.name !== 'docker'), ...known.tested.slice(1)]);
    const version = versionText(readVersion(vm.pluginDir));
    const off = facts.state === 'stopped';
    const fine = `temper ${version} runs, and all it needs works. Nothing was changed.`;
    const line = `Already set up${off ? `, and nothing was changed. ${STOPPED}` : `: ${fine}`}`;
    vm.out([line, pausedNote(vm)].filter(Boolean).join(' '));
    return 0;
  }

  if (!vm.term.isTTY) {
    const because = (why: string | undefined) => (why ? `: ${why}` : '');
    const missing = [];
    if (!key.value) missing.push(`  the Kaneo URL and key${because(key.why)}`);
    if (held !== null && !isOurs) missing.push('  a GitHub token, or your Yes to the sign-in that gh has');
    else if (held === null || known?.why) missing.push(`  a GitHub token${because(known?.why)}`);
    if (missing.length) {
      throw new NotNow([], 'Nothing was changed. Run temper install in a terminal, where it can ask for:', ...missing);
    }
  }

  vm.out('  ✓ All checks passed');
  printChecks(vm, warnings);
  printStored(vm, 'Kaneo key', key);
  const newKey = key.value ? null : await askUntilItWorks(vm, SECRETS.kaneo);
  const kaneo = (key.value ?? newKey)!;
  const token = known ?? (await tokenOf(kaneo));
  printStored(vm, 'GitHub token', token);
  let newToken: string | null = null;
  if (token.value === null) {
    const use = held !== null && !isOurs ? await useSignIn(vm, held, kaneo) : 'no';
    if (use === 'stored') newToken = held;
    if (use === 'no') newToken = await askUntilItWorks(vm, SECRETS.github, kaneo);
  }

  const code = await lockedInTurn(vm, 'install', (own) =>
    change(own, plugins, { key: newKey, token: newToken }, { claude, ...options }),
  );
  if (code === 0) {
    vm.out('');
    vm.out("Done. temper status shows how it's doing.");
  }
  return vm.signal.aborted ? 130 : code;
}

export const install: Command = {
  name: 'install',
  summary: 'Set up this VM, or check and repair that setup. Safe to run twice.',
  help: `Usage: temper install [--paused] [--now]

Set up this VM, or check and repair that setup. Safe to run twice.

It checks the tools first and changes nothing until all are right. It installs
no tools itself: it says how to. Then it asks for the Kaneo key and the GitHub
token, unless those that are stored work, and tests them. Last it adds the
plugins that are missing and starts the watcher.

A watcher that runs already finishes its card first. --now cuts the card off,
and it is built again later. One that temper stop switched off stays off.
--paused keeps the watcher from starting cards until temper resume.`,
  async run(args, vm) {
    const flag = { type: 'boolean', default: false } as const;
    const { values } = parseArgs({ args, options: { paused: flag, now: flag } });
    const place = passingPlace(vm);
    if (place) {
      vm.err(`This temper runs from ${place}, so the watcher couldn't count on it. Run:`);
      vm.err('  npm install -g @gatebolt/temper');
      vm.err('  temper install');
      return 1;
    }
    const problem = unfit(vm.home);
    if (problem) {
      vm.err(problem);
      return 1;
    }
    // Before anything is asked. It is not held at a question, which can be left open for ever.
    const holder = lockHolder(vm.home);
    if (holder) throw new CommandRunning(runningText(holder));
    try {
      return await run(vm, values);
    } catch (err) {
      if (!(err instanceof NotNow)) throw err;
      printChecks(vm, err.checks);
      err.lines.forEach(vm.out);
      return 1;
    }
  },
};
