// temper install. All that can stop it comes first, then the questions, and only then does it change anything: a Ctrl-C
// at a question leaves the VM as it was.
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { BOT_FILE_REL, KEY_FILE_REL, botFilePath, keyFilePath } from '../keyfile.ts';
import { readVersion, versionText } from '../version.ts';
import {
  LOGOUT_FIX,
  PLUGIN_MS,
  keyringChecks,
  otherVersion,
  pluginCheck,
  printChecks,
  readPlugins,
  savedLogin,
  serviceFacts,
  storedToken,
  toolChecks,
  watchedBoards,
} from './checks.ts';
import type { BotLogin, Check, LinkedProject, Plugin, ServiceFacts } from './checks.ts';
import type { Vm } from './context.ts';
import { STOPPED, UNTIL_RESUME, pausedNote } from './control.ts';
import { bringUp, finishesFirst, finishing, printDown, whileIdle } from './drain.ts';
import { clearMark, readMark, writeMark } from './install-mark.ts';
import { CommandRunning, lockHolder, lockedInTurn, runningText } from './lock.ts';
import type { Command } from './main.ts';
import { isLeftBy, readPause, takePause } from './pause.ts';
import { findClaude, limited } from './programs.ts';
import { sandboxSetting, sandboxSurvey } from './sandbox-setting.ts';
import { SECRETS } from './secrets.ts';
import type { Secret } from './secrets.ts';
import {
  activityNow,
  asService,
  enable,
  isUnitCurrent,
  strayWatcher,
  unfit,
  unitPath,
  whyFailed,
  writeUnit,
} from './service.ts';
import { Cancelled } from './terminal.ts';
import { syncTimer } from './timer-sync.ts';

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

// Checks systemd, and for a hand-started watcher that would block the service's own.
async function serviceProblems(vm: Vm, { state, problem }: ServiceFacts): Promise<Check[]> {
  if (state === null) return [broken('service', problem)];
  if (state === 'missing') {
    try {
      await activityNow(limited(vm));
    } catch (err) {
      if (err instanceof Cancelled) throw err;
      return [broken('service', (err as Error).message)];
    }
  }
  if (state === 'running') return [];
  const pid = strayWatcher(vm.home);
  return pid ? [broken('service', `A watcher runs outside its service (pid ${pid})`, `kill ${pid}`)] : [];
}

async function survey(vm: Vm): Promise<{ warnings: Check[]; plugins: Plugin[]; facts: ServiceFacts }> {
  const { sandbox, problem } = sandboxSetting(vm);
  const [tools, plugins, facts, keyring, isolation] = await Promise.all([
    toolChecks(vm, { ...INSTALLING, sandbox }),
    readPlugins(vm, INSTALLING),
    serviceFacts(vm),
    keyringChecks(vm, LOGOUT_FIX.install, INSTALLING),
    sandboxSurvey(vm, sandbox, INSTALLING),
  ]);
  const checks = [...problem, ...tools, ...isolation, ...keyring, ...(await serviceProblems(vm, facts))];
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

// What is stored already: `tested` is what its test gave, and `why` says why it can't be used. `refused` is one that was
// tested and no longer works.
type Stored<T> = { value: T | null; tested: Check[]; why: string; refused?: T };

// A secret that was tested and works, that is to be asked for, or an end to the command when it can't be told.
function judge<T>(value: T, tested: Check[], moved = ''): Stored<T> {
  const [own] = tested;
  if (own.result === 'ok') return { value, tested, why: '' };
  if (own.refused) return { value: null, tested, why: own.found, refused: value };
  throw new NotNow([own], `Nothing was changed. Run temper install again when that works${moved}.`);
}

async function storedLogin(vm: Vm): Promise<Stored<BotLogin>> {
  const value = await SECRETS.kaneo.stored(vm);
  if (value) {
    const tested = await SECRETS.kaneo.test(vm, value);
    return judge(value, tested, `, or after rm ~/${BOT_FILE_REL} if Kaneo has moved`);
  }
  const saved = existsSync(botFilePath(vm.home)) ? savedLogin(vm) : null;
  return { value: null, tested: [], why: saved && 'result' in saved ? saved.found : '' };
}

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

async function askUntilItWorks<T>(
  vm: Vm,
  secret: Secret<T>,
  { linked, last, problem }: { linked?: LinkedProject[] | null; last?: T; problem?: Check } = {},
): Promise<{ value: T; projects?: LinkedProject[] | null }> {
  for (;;) {
    const value = await secret.ask(vm, { ...INSTALLING, last, problem });
    const [own, ...lacking] = await secret.test(vm, value, linked);
    last = value;
    problem = own;
    if (own.result !== 'ok') {
      vm.out(`    ✗ ${own.found}`);
      if (own.fix) vm.out(`      Fix: ${own.fix}`);
      continue;
    }
    vm.out(`    ✓ ${own.found}`);
    printChecks(vm, lacking);
    if (!lacking.some((c) => c.access) || (await vm.term.confirm('  Use it all the same?'))) {
      const watched = watchedBoards(vm, own);
      printChecks(vm, brokenOf(watched.checks));
      return { value, projects: watched.boards };
    }
  }
}

const brokenOf = (checks: Check[]) => checks.filter((c) => c.result === 'broken');

async function maySignIn(vm: Vm, token: string, linked: LinkedProject[] | null): Promise<boolean> {
  const [own, ...lacking] = await SECRETS.github.test(vm, token, linked);
  if (own.result !== 'ok') {
    vm.out(`  gh is signed in, but the watcher can't use that: ${own.found}`);
    vm.out("  The token you give takes the place of gh's sign-in.");
    return false;
  }
  printChecks(vm, lacking);
  vm.out('  A token just for the watcher, with only the linked repos, is safer than your own sign-in.');
  const account = own.account ?? 'an account without a name';
  if (await vm.term.confirm(`  gh is signed in as ${account}. Use this sign-in for the watcher?`)) {
    vm.out(`    ✓ ${own.found}`);
    return true;
  }
  vm.out("  The token you give takes the place of gh's sign-in.");
  return false;
}

// Each is null when the one that is stored stays.
type Given = { login: BotLogin | null; token: string | null };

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

// Before each change, so that one that is cut off is known. `token` says that the one gh holds is the watcher's. The pause
// asked for is written here too: the next install may be run without --paused.
async function mark(vm: Vm, paused: boolean, { token = false } = {}) {
  const before = readMark(vm.home);
  const { state, enabled, problem } = await serviceFacts(vm);
  if (state === null) throw new Error(problem);
  const on = enabled || (before?.on ?? state !== 'stopped');
  writeMark(vm.home, { on, token: token || (before?.token ?? false) });
  pauseIfAsked(vm, paused);
}

// False when a plugin couldn't be put there, which is said.
async function addPlugins(vm: Vm, plugins: Plugin[]): Promise<boolean> {
  const service = asService(vm, INSTALLING);
  const change = async (what: string, args: string[]) => {
    const r = await service.run(service.claude, args, { timeoutMs: PLUGIN_MS });
    if (vm.signal.aborted) throw new Cancelled();
    if (r.status === 0) return true;
    printChecks(vm, [broken('plugin', `${what}: ${whyFailed(r)}`, `claude ${args.join(' ')}`)]);
    vm.out('No password or token was saved. Once that command works, run temper install again.');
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

function pauseIfAsked({ home, now }: Vm, paused: boolean) {
  if (paused && readPause(home)?.by !== 'user') takePause(home, 'user', now);
}

// Puts the service in place and has it run this version, unless the user switched it off. Returns the exit code.
async function setUpService(vm: Vm, claude: string): Promise<number> {
  const before = await serviceFacts(vm);
  if (before.state === null) throw new Error(before.problem);
  await writeUnit(vm, claude);
  const warning = await syncTimer(vm);
  if (warning) printChecks(vm, [warning]);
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
  return 0;
}

// The first time, the user's own key file is named: it is theirs, and other temper commands may use it.
async function saveLogin(vm: Vm, login: BotLogin) {
  const isFirst = !existsSync(botFilePath(vm.home));
  await SECRETS.kaneo.save(vm, login);
  if (!isFirst || !existsSync(keyFilePath(vm.home))) return;
  vm.out('  The watcher no longer uses your own Kaneo key. If nothing else on this VM does:');
  vm.out(`    rm ~/${KEY_FILE_REL}`);
}

async function change(
  vm: Vm,
  plugins: Plugin[],
  { login, token }: Given,
  { claude, now, paused }: { claude: string; now: boolean; paused: boolean },
): Promise<number> {
  const wasCut = isCut(vm);
  // Before the wait for the card: a watcher from before 0.19.0 can't be kept from taking another one meanwhile.
  if (plugins.some((p) => p.state !== 'ok')) await mark(vm, paused);
  if (!(await addPlugins(vm, plugins))) return 1;
  if (token !== null) {
    const own = finishing(vm);
    await mark(own, paused);
    await SECRETS.github.save(own, token, INSTALLING);
    await mark(own, paused, { token: true });
  }
  const facts = await serviceFacts(vm);
  if (vm.signal.aborted) throw new Cancelled();
  if (login === null && !wasCut && isServiceDone(vm, claude, facts)) {
    clearMark(vm.home);
    pauseIfAsked(vm, paused);
    if (facts.state === 'stopped') vm.out(`  ${STOPPED}`);
    return 0;
  }
  return whileIdle(vm, 'install', { now }, () =>
    finishesFirst(vm, async () => {
      const own = finishing(vm);
      await mark(own, paused, { token: true });
      if (login !== null) await saveLogin(own, login);
      return setUpService(own, claude);
    }),
  );
}

async function run(vm: Vm, options: { now: boolean; paused: boolean }): Promise<number> {
  vm.out('Checking this VM…');
  const { warnings, plugins, facts } = await survey(vm);
  // The checks found one.
  const claude = findClaude(vm.env.PATH)!;
  const login = await storedLogin(vm);
  const held = await heldToken(vm);
  // Until there is a service, what gh holds is the user's own sign-in, unless an install that was cut off put it there.
  const isOurs = existsSync(unitPath(vm.home)) || (readMark(vm.home)?.token ?? false);
  const tokenOf = async (linked: LinkedProject[] | null): Promise<Stored<string>> =>
    held !== null && isOurs
      ? judge(held, await SECRETS.github.test(vm, held, linked))
      : { value: null, tested: [], why: '' };
  const watched = login.value ? watchedBoards(vm, login.tested[0]) : null;
  const known = login.value && (await tokenOf(watched!.boards));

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
    if (!login.value) missing.push(`  the Kaneo URL, and AI Snr Dev's email and password${because(login.why)}`);
    if (held !== null && !isOurs) missing.push('  a GitHub token, or your Yes to the sign-in that gh has');
    else if (held === null || known?.why) missing.push(`  a GitHub token${because(known?.why)}`);
    if (missing.length) {
      throw new NotNow([], 'Nothing was changed. Run temper install in a terminal, where it can ask for:', ...missing);
    }
  }

  vm.out('  ✓ All checks passed');
  printChecks(vm, warnings);
  printStored(vm, 'Kaneo', login);
  if (watched) printChecks(vm, brokenOf(watched.checks));
  const newLogin = login.value
    ? null
    : await askUntilItWorks(vm, SECRETS.kaneo, { last: login.refused, problem: login.tested[0] });
  const linked = newLogin ? (newLogin.projects ?? null) : watched!.boards;
  const token = known ?? (await tokenOf(linked));
  printStored(vm, 'GitHub token', token);
  const keeps = token.value !== null || (held !== null && !isOurs && (await maySignIn(vm, held, linked)));
  const newToken = keeps ? null : await askUntilItWorks(vm, SECRETS.github, { linked });

  const wasPaused = readPause(vm.home)?.by === 'user';
  const code = await lockedInTurn(vm, 'install', (own) =>
    change(own, plugins, { login: newLogin?.value ?? null, token: newToken?.value ?? null }, { claude, ...options }),
  );
  if (code === 0) {
    const note = options.paused && !wasPaused ? `Paused: ${UNTIL_RESUME}.` : pausedNote(vm);
    if (note) vm.out(`  ${note}`);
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
no tools itself: it says how to. Then it asks for the email and password of
AI Snr Dev, the Kaneo account the watcher acts as, and for the GitHub token,
unless those that are stored work, and tests them. Last it adds the plugins
that are missing, saves what you gave and starts the watcher.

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
