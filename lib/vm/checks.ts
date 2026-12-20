// Each check asks about what the watcher's service will find, which can differ from what this shell finds.
import { accessSync, constants, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { linkedIn, listSeen } from '../board.ts';
import type { LinkedBoard, SeenWorkspace } from '../board.ts';
import { BotLoginError, withSession } from '../kaneo-auth.ts';
import { KaneoError, createClient } from '../kaneo.ts';
import { deleteHostKeys } from '../keys.ts';
import { BOT_FILE_REL, KeyFileError, readBotLogin } from '../keyfile.ts';
import type { PermissionCheck } from '../githost/github.ts';
import { isRepo } from '../paths.ts';
import { resolveWatchList, watchListText } from '../watch-list.ts';
import { readWatchSettings } from '../watch.ts';
import { GH_MIN, checkGh, checkNode } from '../preflight.cjs';
import type { SandboxType } from '../sandbox.ts';
import { boardValue, githubValue } from '../temper-md.ts';
import { isNewer, readVersion, versionText } from '../version.ts';
import type { RunResult, Vm } from './context.ts';
import { localTime } from './control.ts';
import { eventText, lastEvents } from './events.ts';
import { isInstallCut } from './install-mark.ts';
import { holderName, lockHolder } from './lock.ts';
import { isLeftBy, readPause } from './pause.ts';
import { limited, locate, readNpm, sameFile, toolFolders } from './programs.ts';
import {
  activity,
  asService,
  firstLine,
  incompleteFile,
  isEnabled,
  lastExit,
  otherCopy,
  readStatus,
  runningSince,
  stateOf,
  whyFailed,
} from './service.ts';
import type { ServiceState } from './service.ts';
import { Cancelled } from './terminal.ts';

// `found` can be several lines. `fix` is a command, a link or one sentence.
export type Check = {
  name: string;
  result: 'ok' | 'broken' | 'warning';
  found: string;
  fix?: string;
  // A repo's checks only: whether the token was shown to have access. Any token can read a public repo.
  access?: 'confirmed' | 'public' | 'none' | 'unknown';
  // Set only on a sign-in's or token's own check: it was tested and refused. Unset means the test itself failed.
  refused?: true;
  // The address is what may be wrong, not the sign-in.
  isAddress?: true;
  account?: string;
  projects?: LinkedProject[] | null;
  // What Kaneo showed, on a sign-in's own check: the watch list is read against it.
  seen?: SeenWorkspace[] | null;
};
export type LinkedProject = LinkedBoard;

const ok = (name: string, found: string): Check => ({ name, result: 'ok', found });
const broken = (name: string, found: string, fix?: string): Check => ({ name, result: 'broken', found, fix });
export const warning = (name: string, found: string, fix?: string): Check => ({ name, result: 'warning', found, fix });

// Together they end `temper status` in 20 s: the token is read while Kaneo is asked, and GitHub is asked after both.
const TOKEN_MS = 4000;
const KANEO_MS = 8000;
// For ending the session of a check that is over. One that isn't ended stays good for days.
const SIGN_OUT_MS = 2000;
// For a handful of keys, one request each.
const KEYS_MS = 15_000;
const GITHUB_MS = 10_000;
// Kaneo can ask for a minute's wait.
const KANEO_WAIT_MS = 2000;
const EXPIRES_SOON_DAYS = 14;
const DAY_MS = 86_400_000;

const NODE_FIX = 'https://nodejs.org/en/download';
const GH_FIX = 'https://github.com/cli/cli/blob/trunk/docs/install_linux.md';
const NPM_FOLDER_FIX = 'https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally';
export const TOKENS_URL = 'https://github.com/settings/personal-access-tokens';
const LINE_FIX = "correct the GitHub: line in the project's description in Kaneo";
const IDENTITY_FIX = 'git config --global user.name "Your Name"\ngit config --global user.email "you@example.com"';
export const TOKEN_PERMISSIONS =
  'Contents, Pull requests and Workflows (read and write), Actions and Commit statuses (read)';
// The watcher's exit status when it ends to start again on the installed version.
export const VERSION_CHANGED = '75';

// For one `claude plugin` command that changes something.
export const PLUGIN_MS = 2 * 60_000;
export const PLUGINS = [
  { id: 'superpowers@claude-plugins-official', label: 'Superpowers', is: 'is', isnt: "isn't" },
  { id: 'mattpocock-skills@claude-plugins-official', label: "Matt's skills", is: 'are', isnt: "aren't" },
];

class NoAnswer extends Error {}

// What `asking` gives, or NoAnswer after `ms` if there is a limit, or Cancelled at Ctrl-C, whether or not `asking` ever ends.
async function within<T>(vm: Vm, ms: number | null, asking: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  let cancel = () => {};
  const over = new Promise<never>((_, reject) => {
    cancel = () => reject(new Cancelled());
    if (ms !== null) timer = setTimeout(() => reject(new NoAnswer(`no answer in ${ms / 1000} s`)), ms);
    vm.signal.addEventListener('abort', cancel);
    if (vm.signal.aborted) cancel();
  });
  try {
    return await Promise.race([asking, over]);
  } finally {
    clearTimeout(timer);
    vm.signal.removeEventListener('abort', cancel);
  }
}

// Until `ending` has ended, however, or `ms` are over. Ctrl-C doesn't cut it short.
async function settled(ms: number, ending: Promise<unknown>): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const over = new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)));
  await Promise.race([ending.catch(() => {}), over]);
  clearTimeout(timer);
}

const majorMinor = (text: string) => /\d+\.\d+/.exec(text)?.[0] ?? 'an unknown version';

export const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

// The service starts without this shell's variables, so a sign-in that only these hold isn't the watcher's.
const CLAUDE_VARS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CONFIG_DIR',
  'CLAUDE_CODE_USE_BEDROCK',
];
const TOKEN_VARS = ['GH_TOKEN', 'GITHUB_TOKEN'];
const GITHUB_VARS = [...TOKEN_VARS, 'GH_CONFIG_DIR'];
const inShell = (vm: Vm, names: string[]) => names.find((name) => vm.env[name]);
const onlyInShell = (vm: Vm, names: string[], stored: string) => {
  const name = inShell(vm, names);
  return name ? `. ${name} is set in this shell, but temper reads ${stored}, not that variable` : '';
};

// A program as the service finds it. `reinstall` is whether temper install would have the service find the shell's copy.
type Tool = { name: string; label: string; r: RunResult; fix: string; reinstall: boolean };

const missing = ({ name, label, reinstall, fix }: Tool, needs = '') =>
  reinstall
    ? broken(
        name,
        `The watcher can't find ${label}: its service looks in other folders than your shell`,
        'temper install',
      )
    : broken(name, `${label} isn't installed${needs}`, fix);

function program(tool: Tool, found: (printed: string) => string): Check {
  const { name, label, r, fix } = tool;
  if (r.status === 0) return ok(name, found(r.stdout));
  if (r.status === 127) return missing(tool);
  if (r.status === 124) return warning(name, `can't tell whether ${label} works: ${whyFailed(r)}`);
  return broken(name, `${label} can't be run: ${whyFailed(r)}`, fix);
}

function nodeCheck(tool: Tool): Check {
  const { r } = tool;
  const version = r.stdout.trim();
  if (r.status !== 0 || checkNode(version).ok) return program(tool, () => `Node ${majorMinor(version)}`);
  const fix = checkNode(process.version).ok ? 'temper install' : tool.fix;
  return broken('node', `Node is ${majorMinor(version)}, and temper needs 22.21+ or 24+`, fix);
}

function ghCheck(tool: Tool, shell: RunResult): Check {
  const { r, reinstall } = tool;
  const needs = `, and temper needs ${GH_MIN.slice(0, 2).join('.')} or newer`;
  if (r.status === 127) return missing(tool, needs);
  if (r.status !== 0 || checkGh(r.stdout).ok) return program(tool, () => `gh ${majorMinor(r.stdout)}`);
  const fix = reinstall && checkGh(shell.stdout).ok ? 'temper install' : tool.fix;
  return broken('gh', `gh is ${majorMinor(r.stdout)}${needs}`, fix);
}

function signInCheck(vm: Vm, r: RunResult): Check {
  if (r.status === 0) return ok('sign-in', 'signed in');
  if (r.status !== 1) return warning('sign-in', `can't tell whether Claude Code is signed in: ${whyFailed(r)}`);
  return broken(
    'sign-in',
    `Claude Code isn't signed in${onlyInShell(vm, CLAUDE_VARS, 'the sign-in Claude Code has stored')}`,
    'claude auth login',
  );
}

function identityCheck(answers: RunResult[]): Check {
  const late = answers.find((r) => r.status === 124);
  if (late) return warning('git identity', `can't read git's name and email: ${whyFailed(late)}`);
  if (answers.every((r) => r.status === 0 && r.stdout.trim())) return ok('git identity', 'git has a name and email');
  return broken('git identity', 'git has no name and email to commit with', IDENTITY_FIX);
}

function lingerCheck(vm: Vm, r: RunResult): Check {
  if (r.status === 124 || r.status === 127) {
    return warning('linger', `can't tell whether the watcher stays on when you log out: ${whyFailed(r)}`);
  }
  // loginctl fails for a user without a session, who has no lingering either.
  if (r.stdout.trim() === 'Linger=yes') return ok('linger', 'stays on after you log out');
  return broken('linger', 'The watcher would stop when you log out', `sudo loginctl enable-linger ${vm.user}`);
}

function writable(folder: string): boolean {
  // One that isn't there yet is made by npm in the nearest folder that is.
  if (!existsSync(folder) && path.dirname(folder) !== folder) return writable(path.dirname(folder));
  try {
    accessSync(folder, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function npmFolderCheck(r: RunResult): Check {
  const prefix = r.stdout.trim();
  if (r.status !== 0 || !prefix)
    return warning('npm folder', `can't tell where npm's global folder is: ${whyFailed(r)}`);
  if ([path.join(prefix, 'lib', 'node_modules'), path.join(prefix, 'bin')].every(writable)) {
    return ok('npm folder', `npm's global folder, ${prefix}, can be written`);
  }
  const found = `You can't write to npm's global folder, ${prefix}, so temper can't be updated`;
  return broken('npm folder', found, NPM_FOLDER_FIX);
}

function dockerCheck(r: RunResult): Check {
  if (r.status === 0) return ok('docker', `Docker ${majorMinor(r.stdout)}`);
  const found = r.status === 127 ? "Docker isn't installed" : `Docker can't be run: ${whyFailed(r)}`;
  return warning('docker', `${found}. Only needed for repos whose tests use it.`);
}

// Those by which a program reaches the web, and which the watcher has only from systemd.
const WEB_VARS = [
  ['HTTP_PROXY', 'http_proxy'],
  ['HTTPS_PROXY', 'https_proxy'],
  ['NO_PROXY', 'no_proxy'],
  ['NODE_EXTRA_CA_CERTS'],
  ['NODE_USE_ENV_PROXY'],
];
// temper start has systemd read its own files again, but not the variables of a service that runs. A new login reads
// none of them: a user's systemd stays on with lingering.
const WEB_FIX =
  'put it in ~/.config/environment.d/temper.conf, then run systemctl --user daemon-reload, temper stop and temper start';

// Never prints a value: a proxy's address can hold a password.
function webVarChecks(vm: Vm, r: RunResult): Check[] {
  if (r.status !== 0) return [];
  const inService = new Map<string, string>();
  for (const [, name, quoted, bare] of r.stdout.matchAll(/^(\w+)=(?:\$'(.*)'|(.*))$/gm)) {
    inService.set(name, quoted?.replace(/\\(.)/g, '$1') ?? bare);
  }
  return WEB_VARS.flatMap((names) => {
    const name = names.find((n) => vm.env[n]);
    const theirs = names.map((n) => inService.get(n)).filter((value) => value !== undefined);
    if (!name || theirs.includes(vm.env[name]!)) return [];
    const lack = theirs.length ? 'has another value' : "doesn't see it";
    return [warning('web', `${name} is set in this shell, but the watcher's service ${lack}`, WEB_FIX)];
  });
}

// What the watcher's service finds, or with `installing` what the unit that temper install writes will. What a missing
// program would also fail is left out: its own check says it.
export async function toolChecks(
  given: Vm,
  { installing = false, sandbox = 'off' }: { installing?: boolean; sandbox?: SandboxType } = {},
): Promise<Check[]> {
  // temper update runs npm in the user's shell, and systemd is asked from there.
  const shell = limited(given);
  const service = asService(given, { installing });
  const ours = service.node === process.execPath;
  const [node, npm, prefix, git, userName, email, gh, shellGh, claude, signIn, linger, docker, env] = await Promise.all(
    [
      ours ? { status: 0, stdout: process.version, stderr: '' } : service.run(service.node, ['--version']),
      readNpm(service, ['--version']),
      readNpm(shell, ['prefix', '-g']),
      service.run('git', ['--version']),
      service.run('git', ['config', '--global', 'user.name']),
      service.run('git', ['config', '--global', 'user.email']),
      service.run('gh', ['--version']),
      service.run('gh', ['--version'], { env: { ...service.env, PATH: given.env.PATH } }),
      service.run(service.claude, ['--version']),
      service.run(service.claude, ['auth', 'status']),
      shell.run('loginctl', ['show-user', given.user, '-p', 'Linger']),
      service.run('docker', ['--version']),
      shell.run('systemctl', ['--user', 'show-environment']),
    ],
  );
  const shellClaude = locate('claude', given.env.PATH);
  const next = toolFolders(given, shellClaude).join(':');
  const tool = (name: string, label: string, r: RunResult, fix: string, now = locate(name, service.env.PATH)): Tool => {
    const there = locate(name, given.env.PATH);
    const reinstall = !installing && !sameFile(there, now) && sameFile(there, locate(name, next));
    return { name, label, r, fix, reinstall };
  };
  const claudeFix = 'curl -fsSL https://claude.ai/install.sh | bash';
  const claudeFile = path.isAbsolute(service.claude) ? service.claude : undefined;
  const installed = (r: RunResult, check: () => Check) => (r.status === 127 ? [] : [check()]);
  return [
    // This command's own node is the one that temper install would name.
    nodeCheck({ ...tool('node', 'Node', node, NODE_FIX), reinstall: !ours }),
    program(tool('npm', 'npm', npm, NODE_FIX), () => 'npm'),
    program(tool('git', 'git', git, 'sudo apt install git'), (printed) => `git ${majorMinor(printed)}`),
    ghCheck(tool('gh', 'gh', gh, GH_FIX), shellGh),
    program(
      tool('claude', 'Claude Code', claude, claudeFix, claudeFile),
      (printed) => `Claude Code ${printed.trim().split(/\s/)[0]}`,
    ),
    ...installed(claude, () => signInCheck(given, signIn)),
    ...installed(git, () => identityCheck([userName, email])),
    lingerCheck(given, linger),
    ...installed(prefix, () => npmFolderCheck(prefix)),
    // A sandbox's own checks say whether Docker may be on the VM.
    ...(sandbox === 'off' ? [dockerCheck(docker)] : []),
    ...webVarChecks(given, env),
  ];
}

type InstalledPlugin = { id?: string; scope?: string; enabled?: boolean; errors?: string[] };
export type Plugin = (typeof PLUGINS)[number] & { state: 'ok' | 'missing' | 'off' | 'failing'; error: string };

// The plugins the watcher needs, as its service finds them, or why they can't be listed.
export async function readPlugins(given: Vm, options: { installing?: boolean } = {}): Promise<Plugin[] | Check> {
  const service = asService(given, options);
  const r = await service.run(service.claude, ['plugin', 'list', '--json']);
  let all: InstalledPlugin[] | null = null;
  try {
    const listed = JSON.parse(r.stdout);
    if (r.status === 0 && Array.isArray(listed)) all = listed;
  } catch {
    // Leaves `all` null; reported below.
  }
  if (!all) {
    const reason = r.status === 0 ? "its list can't be read" : whyFailed(r);
    return warning('plugins', `can't tell which plugins Claude Code has: ${reason}`);
  }
  return PLUGINS.map((known) => {
    // One installed for a single project isn't there for the watcher's repos.
    const copies = all.filter((p) => p.id === known.id && p.scope !== 'project' && p.scope !== 'local');
    const enabled = copies.filter((p) => p.enabled);
    const error = enabled.find((p) => p.errors?.length)?.errors?.[0];
    let state: Plugin['state'] = error === undefined ? 'ok' : 'failing';
    if (!enabled.length) state = copies.length ? 'off' : 'missing';
    return { ...known, state, error: firstLine(error ?? '') };
  });
}

export function pluginCheck({ id, label, is, isnt, state, error }: Plugin): Check {
  if (state === 'missing') return broken(id, `${label} ${isnt} installed`, 'temper install');
  if (state === 'off') return broken(id, `${label} ${is} switched off`, `claude plugin enable ${id}`);
  if (state === 'ok') return ok(id, label);
  return broken(id, `${label} can't be loaded: ${error}`, `claude plugin update ${id}`);
}

export async function pluginChecks(given: Vm): Promise<Check[]> {
  const plugins = await readPlugins(given);
  return Array.isArray(plugins) ? plugins.map(pluginCheck) : [plugins];
}

// What systemd says of the service, asked once. `state` is null when it can't be asked, and `problem` says why.
export type ServiceFacts = {
  state: ServiceState | null;
  active: string | null;
  enabled: boolean;
  exit: string;
  since: string | null;
  problem: string;
};

export async function serviceFacts(given: Vm): Promise<ServiceFacts> {
  const vm = limited(given);
  try {
    const asked = [activity(vm), isEnabled(vm), lastExit(vm), runningSince(vm)] as const;
    const [active, enabled, exit, since] = await Promise.all(asked);
    return { state: stateOf(active), active, enabled, exit, since, problem: '' };
  } catch (err) {
    if (err instanceof Cancelled) throw err;
    return { state: null, active: null, enabled: false, exit: '', since: null, problem: (err as Error).message };
  }
}

// The version the running watcher reported when it isn't the installed one, null when it is, or when nothing says.
export function otherVersion(vm: Vm, { state, active }: ServiceFacts): string | null {
  const report = readStatus(vm);
  // Between two starts no version runs, and the report is an earlier one's.
  if (state !== 'running' || active === 'activating' || !report || report.version === readVersion(vm.pluginDir))
    return null;
  return oneLine(String(report.version ?? 'an older version'));
}

// Says that the service runs another copy of temper than this one, or null. This one's update can't reach that copy.
export function otherCopyCheck(vm: Vm, result: 'broken' | 'warning'): Check | null {
  const other = otherCopy(vm);
  if (other === null) return null;
  const found = `The watcher's service runs another copy of temper: ${other}`;
  return { name: 'service version', result, found, fix: updateFix(vm) };
}

// What puts right what a killed update left. temper install does nothing while files may be incomplete.
const updateFix = (vm: Vm) =>
  otherCopy(vm) && !existsSync(incompleteFile(vm.home)) ? 'temper install' : 'temper update';

// What a killed update can leave. While it is at work that is as it should be.
export function incompleteChecks(vm: Vm): Check[] {
  if (!existsSync(incompleteFile(vm.home)) || lockHolder(vm.home)?.by === 'update') return [];
  return [broken('files', "temper's files may be incomplete, as an update didn't finish", 'temper update')];
}

function restartingCheck(vm: Vm, exit: string): Check {
  if (exit === VERSION_CHANGED) {
    return warning('service', 'The watcher is restarting, on the version that was just installed');
  }
  const last = lastEvents(vm.home).findLast((line) => /^\S+ watch: stopped — /.test(line));
  const found = 'The watcher keeps failing, and systemd keeps starting it again';
  return broken('service', last ? `${found}\n${eventText(vm, last)}` : found, 'temper logs');
}

function activeCheck(vm: Vm, { state, active, enabled, exit }: ServiceFacts): Check {
  if (active === 'activating') return restartingCheck(vm, exit);
  if (state === 'running') return ok('service', 'Service on');
  // `temper stop` disables the service too, so one that is off but still enabled ended some other way.
  if (!enabled) return warning('service', 'The watcher is stopped', 'temper start');
  const holder = lockHolder(vm.home);
  if (holder) return warning('service', `The watcher is off while ${holderName(holder)} is at work`);
  const found = `The watcher is switched on but doesn't run (${active})`;
  const fix =
    isLeftBy(vm.home, 'update') || existsSync(incompleteFile(vm.home))
      ? updateFix(vm)
      : 'temper logs shows why; then temper start';
  return broken('service', found, fix);
}

function versionCheck(vm: Vm, facts: ServiceFacts): Check {
  const elsewhere = otherCopyCheck(vm, 'warning');
  if (elsewhere) return elsewhere;
  const other = otherVersion(vm, facts);
  const onDisk = readVersion(vm.pluginDir);
  const installed = versionText(onDisk);
  if (other === null) return ok('service version', installed);
  const found = `The watcher still runs ${other}, and ${installed} is installed`;
  // After going back, an update would bring the version that was left.
  if (onDisk !== null && isNewer(other, onDisk))
    return warning('service version', `${found}. It restarts on that by itself between two cards`);
  return warning('service version', found, 'temper update');
}

function pauseCheck(vm: Vm): Check {
  const pause = readPause(vm.home);
  if (!pause) return ok('pause', 'Not paused');
  if (!isLeftBy(vm.home, pause.by)) return ok('pause', 'Paused');
  // One of these that was cut off has more to put right than its pause.
  const fixes: Partial<Record<typeof pause.by, string>> = { update: updateFix(vm), install: 'temper install' };
  const fix = fixes[pause.by] ?? 'temper resume';
  return broken('pause', `Paused by a temper ${pause.by} that no longer runs, so no card starts`, fix);
}

export async function serviceChecks(vm: Vm, known?: ServiceFacts): Promise<Check[]> {
  const facts = known ?? (await serviceFacts(vm));
  const { state, enabled, problem } = facts;
  if (state === null) return [broken('service', problem), pauseCheck(vm)];
  const cut = isInstallCut(vm.home)
    ? [broken('install', "The last temper install wasn't finished", 'temper install')]
    : [];
  if (cut.length && state !== 'running') return [...cut, pauseCheck(vm)];
  if (state === 'missing') {
    return [broken('service', 'No watcher is installed on this VM', 'temper install'), pauseCheck(vm)];
  }
  const lost =
    state === 'running' && !enabled
      ? [broken('service enabled', "The watcher won't come back after a reboot", 'temper start')]
      : [];
  return [activeCheck(vm, facts), ...cut, ...lost, versionCheck(vm, facts), pauseCheck(vm)];
}

// What the running watcher says of itself in Kaneo: that it acts as nobody yet, or still as someone else than `kaneo`
// was signed in as, and the boards it leaves out.
export function watcherChecks(vm: Vm, { state, active }: ServiceFacts, kaneo: Check): Check[] {
  const report = readStatus(vm);
  if (state !== 'running' || active === 'activating' || !report) return [];
  const checks: Check[] = [];
  const { actingAs, skipped = [] } = report;
  if (kaneo.result === 'ok' && actingAs === null) {
    checks.push(warning('acting as', "The watcher isn't signed in to Kaneo", 'temper logs shows why'));
  } else if (kaneo.result === 'ok' && actingAs && actingAs.email !== kaneo.account) {
    const who = oneLine(`${actingAs.name} (${actingAs.email})`);
    checks.push(warning('acting as', `The watcher still acts as ${who}`, 'temper stop, then temper start'));
  }
  // A board skipped for the GitHub token's permissions is said by permissionChecks, with when it was checked.
  for (const { name, reason, passes, fix = 'run /temper:setup in one repo of that workspace' } of skipped.filter(
    (s) => !s.permissions,
  )) {
    const found = oneLine(`The watcher skips ${name}: ${reason}`);
    checks.push(
      passes === true ? warning('board', found) : broken('board', found, fix === null ? undefined : oneLine(fix)),
    );
  }
  return checks;
}

const TOKEN_SETTINGS = 'https://github.com/settings/personal-access-tokens';
const listed = (words: string[]) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;

// Run in its own process: the check's git and gh calls block until they end, and a GitHub that never answers would
// hold up every other check.
async function checkHere(vm: Vm, repo: string): Promise<PermissionCheck> {
  if (vm.checkPermissions) return vm.checkPermissions(repo);
  const service = asService(vm);
  const script = path.join(vm.pluginDir, 'bin', 'temper');
  const r = await service.run(service.node, [script, 'check-permissions', repo]);
  if (r.status === 0) return JSON.parse(r.stdout) as PermissionCheck;
  if (r.status === 130 && vm.signal.aborted) throw new Cancelled();
  return { missing: [], unsure: r.status === 124 ? 'GitHub gave no answer in time' : whyFailed(r) };
}

// Whether the watcher's GitHub token can push, push workflow files and open PRs on each repo: as the running watcher
// last found, or, while it is stopped, found here by the same test push and PR probe.
export async function permissionChecks(vm: Vm, { state, active }: ServiceFacts, repos: string[] | null) {
  const report = readStatus(vm);
  const running = state === 'running' && active !== 'activating' && report;
  const known = running
    ? (report.permissions ?? []).map((p) => ({ ...p, when: localTime(vm, p.checkedAt) }))
    : await Promise.all(
        (repos ?? []).map(async (repo) => {
          try {
            return { repo, when: 'now', ...(await checkHere(vm, repo)) };
          } catch (err) {
            if (err instanceof Cancelled) throw err;
            return { repo, when: 'now', missing: [], unsure: firstLine(String((err as Error)?.message ?? err)) };
          }
        }),
      );
  return known.map(({ repo, when, missing, unsure }): Check => {
    const name = `permissions ${repo}`;
    if (missing.length) {
      const names = missing.map((m) => m.permission);
      const found = oneLine(
        `The watcher's GitHub token is missing ${listed(names)} on ${repo} (checked ${when}): ` +
          missing.map((m) => m.why).join('; '),
      );
      return broken(
        name,
        found,
        `give the token ${listed(names.map((n) => `${n}: Read and write`))} for ${repo} at ` +
          `${TOKEN_SETTINGS} (a classic token needs the matching scopes); the watcher carries on by itself once it can`,
      );
    }
    if (unsure) {
      return warning(
        name,
        oneLine(`Can't tell whether the watcher's GitHub token can push to ${repo} (checked ${when}): ${unsure}`),
      );
    }
    return ok(
      name,
      `The watcher's GitHub token can push, push workflow files and open PRs on ${repo} (checked ${when})`,
    );
  });
}

// A header takes no other characters. Sending them anyway fails as the network does.
const sendable = (secret: string) => /^[!-~]+$/.test(secret);

class Busy extends Error {}

export type BotLogin = ReturnType<typeof readBotLogin>;

export function savedLogin(vm: Vm): BotLogin | Check {
  const file = `~/${BOT_FILE_REL}`;
  try {
    return readBotLogin({ home: vm.home });
  } catch (err) {
    if (err instanceof KeyFileError) {
      const found = firstLine(err.message);
      // A file that only has to be closed to others says how itself.
      return broken('kaneo', found, found.includes('chmod') ? undefined : 'temper install');
    }
    const { code, message } = err as NodeJS.ErrnoException;
    if (code !== 'EACCES') return broken('kaneo', `can't read ${file}: ${message}`);
    const fix = `sudo chown ${vm.user} ${file} && chmod 600 ${file}`;
    return broken('kaneo', `can't read ${file}: permission denied`, fix);
  }
}

// Why Kaneo didn't sign the bot in, or let it read. `saved` is whether this is the sign-in the watcher has.
function kaneoProblem({ url, email }: BotLogin, err: Error, saved: boolean): Check {
  const upFix = `check that Kaneo is up, and ${saved ? `the url in ~/${BOT_FILE_REL}` : 'its url'}`;
  const problem = (why: string) => broken('kaneo', `Kaneo at ${url} has a problem: ${why}`, upFix);
  const address = (found: string, fix = upFix): Check => ({ ...broken('kaneo', found, fix), isAddress: true });
  const notKaneo = address(`What answers at ${url} isn't Kaneo`);
  if (err instanceof NoAnswer) return address(`can't reach Kaneo at ${url}: ${err.message}`);
  if (err instanceof Busy || (err instanceof KaneoError && err.status === 429)) {
    return warning('kaneo', "can't tell whether Kaneo works: it is limiting requests");
  }
  if (err instanceof KaneoError && err.status) return problem(firstLine(err.message));
  if (err instanceof KaneoError) return address(`can't reach Kaneo at ${url}`);
  // Another site's page has no list of workspaces in it.
  if (!(err instanceof BotLoginError)) return notKaneo;

  const { code, status, reason, message } = err;
  if (status === 429) {
    const found = "can't tell whether AI Snr Dev can sign in: Kaneo is limiting sign-ins";
    return warning('kaneo', found, 'try again in 10 seconds');
  }
  if (code === 'NETWORK' && !status) return address(`can't reach Kaneo at ${url}`);
  if (code === 'NETWORK') return problem(`Kaneo answered ${status}`);
  // Kaneo always gives a code, and another site's page has no session in it.
  if (!reason) return notKaneo;
  if (code !== 'SIGN_IN') return problem(firstLine(message));
  if (reason === 'EMAIL_NOT_VERIFIED') {
    const found = `${email} isn't marked verified in Kaneo, so Kaneo won't sign it in`;
    return broken('kaneo', found, "mark it verified in Kaneo's admin panel");
  }
  const refused = (found: string, fix?: string): Check => ({ ...broken('kaneo', found, fix), refused: true });
  if (reason === 'INVALID_ORIGIN') {
    const fix = 'in temper install, give the address Kaneo is set up with (its KANEO_CLIENT_URL or KANEO_API_URL)';
    return { ...address(`Kaneo doesn't trust the address ${url}`, fix), refused: true };
  }
  const why = reason === 'INVALID_EMAIL_OR_PASSWORD' ? 'the email or the password is wrong' : oneLine(String(reason));
  const fix = saved ? 'temper rotate kaneo, or temper install if it is the email' : undefined;
  return refused(`Kaneo refused the sign-in as ${email}: ${why}`, fix);
}

// `projects` and `seen` are null when Kaneo couldn't be read, and `bot` is there once it was signed in.
export type KaneoCheck = Check & {
  projects: LinkedProject[] | null;
  seen: SeenWorkspace[] | null;
  bot?: { name: string; isMember: boolean };
};
// The boards the watcher builds from, with the checks that say so. null boards: not known, and a watch.json that can't be
// read is the `settings` check's to report; Kaneo unread gives the line alone.
export function watchedBoards(vm: Vm, kaneo: Check): { boards: LinkedProject[] | null; checks: Check[] } {
  let list;
  try {
    list = readWatchSettings({ home: vm.home }).watch;
  } catch {
    return { boards: null, checks: [] };
  }
  if (!kaneo.seen) return { boards: null, checks: [ok('boards', `Builds from: ${watchListText(list)}`)] };
  const { boards, problems } = resolveWatchList(list, kaneo.seen);
  const wrong = problems.map((problem) =>
    broken(`watch ${problem.split(': ')[0]}`, problem, 'correct the watch list with temper boards'),
  );
  return { boards, checks: [ok('boards', `Builds from: ${watchListText(list)}`), ...wrong] };
}

export const NO_BOARD = '; no board yet. Run /temper:setup in a repo to invite it';

// Signs in as the watcher does, with the saved sign-in unless one is given, and ends that session again. `whenRead` can
// go on reading Kaneo with it first: what it throws is thrown here.
export async function kaneoCheck(
  vm: Vm,
  given?: BotLogin,
  whenRead?: (
    session: { url: string; token: string },
    projects: LinkedProject[],
    seen: SeenWorkspace[],
  ) => Promise<void>,
): Promise<KaneoCheck> {
  const unread = (check: Check): KaneoCheck => ({ ...check, projects: null, seen: null });
  const login = given ?? savedLogin(vm);
  if ('result' in login) return unread(login);
  const { url, password } = login;
  vm.secrets.push(password);

  const stop = new AbortController();
  const fetch: typeof vm.fetch = (input, init) =>
    vm.fetch(input, { ...init, signal: AbortSignal.any([stop.signal, ...(init?.signal ? [init.signal] : [])]) });
  let answer: KaneoCheck | undefined;
  let answered = () => {};
  const reading = new Promise<void>((resolve) => (answered = resolve));
  // Only the reading is cut short: a sign-in that Kaneo got has to be seen through to be ended.
  const session = withSession({ ...login, fetch: vm.fetch }, async ({ user, token }) => {
    vm.secrets.push(token);
    stop.signal.throwIfAborted();
    const sleep = (ms: number) => (ms > KANEO_WAIT_MS ? Promise.reject(new Busy()) : vm.sleep(ms));
    const client = createClient({ url, token, fetch, sleep });
    const seen = await listSeen(client);
    const projects = linkedIn(seen);
    const isMember = seen.length > 0;
    const name = oneLine(String(user.name));
    // As Kaneo has it, whatever its case was when it was typed.
    const account = oneLine(String(user.email));
    const found = `Kaneo reachable, acting as ${name} (${account})${isMember ? '' : NO_BOARD}`;
    answer = { ...ok('kaneo', found), account, projects, seen, bot: { name, isMember } };
    answered();
    await whenRead?.({ url, token }, projects, seen);
  });
  try {
    await within(vm, KANEO_MS, Promise.race([reading, session]));
    if (whenRead) await within(vm, null, session);
    else await settled(SIGN_OUT_MS, session);
  } catch (err) {
    stop.abort();
    await settled(SIGN_OUT_MS, session);
    // What went wrong after the check itself is the caller's.
    if (err instanceof Cancelled || answer) throw err;
    return unread(kaneoProblem(login, err as Error, given === undefined));
  }
  if (vm.signal.aborted) throw new Cancelled();
  return answer!;
}

// Deletes the keys that this host's watcher made on the bot account, and ends the session. `problem` is why some may be left.
export async function deleteWatcherKeys(vm: Vm): Promise<{ deleted: number; problem: Check | null }> {
  const login = savedLogin(vm);
  if ('result' in login) return { deleted: 0, problem: login };
  vm.secrets.push(login.password);
  const stop = new AbortController();
  let deleted = 0;
  const session = withSession({ ...login, fetch: vm.fetch }, async (s) => {
    vm.secrets.push(s.token);
    const deleteKey = (id: string) => {
      stop.signal.throwIfAborted();
      return s.deleteKey(id);
    };
    await deleteHostKeys({ listKeys: s.listKeys, deleteKey }, os.hostname(), () => (deleted += 1));
  });
  try {
    await within(vm, KEYS_MS, session);
    return { deleted, problem: null };
  } catch (err) {
    stop.abort();
    await settled(SIGN_OUT_MS, session);
    if (err instanceof Cancelled) throw err;
    return { deleted, problem: kaneoProblem(login, err as Error, true) };
  }
}

// A token to test, with what to add to the line when it works and the fix to give when it is refused or runs out.
export type GithubToken = { token: string; note?: string; fix?: string };

// The token in gh's own storage, which is the one the watcher uses, or the check that says why there is none.
export async function storedToken(vm: Vm, options: { installing?: boolean } = {}): Promise<GithubToken | Check> {
  const args = ['auth', 'token', '--hostname', 'github.com'];
  const r = await asService(vm, options).run('gh', args, { timeoutMs: TOKEN_MS });
  const token = r.stdout.trim();
  if (token) vm.secrets.push(token);
  if (r.status === 0 && token) {
    const name = inShell(vm, TOKEN_VARS);
    const note = `. ${name} is set in this shell, where gh uses it in place of the stored one; temper reads the stored one`;
    return { token, note: name && note, fix: 'temper rotate github' };
  }
  if ([124, 126, 127].includes(r.status)) return warning('github', `can't read the GitHub token: ${whyFailed(r)}`);
  return broken(
    'github',
    `gh holds no GitHub token${onlyInShell(vm, GITHUB_VARS, 'the token gh has stored')}`,
    'temper install',
  );
}

export const LOGOUT_FIX = {
  install: 'gh auth logout, then run temper install again and give the watcher a token of its own',
  rotate: 'gh auth logout, then temper rotate github',
};

// Broken when gh keeps its active sign-in in the system's keyring, else none. temper leaves such a sign-in to the user: it
// comes before a token stored in gh's file, and storing one can delete what gh renews it with. Read from gh's text, as the
// oldest gh that temper takes has no JSON for it.
export async function keyringChecks(vm: Vm, fix: string, options: { installing?: boolean } = {}): Promise<Check[]> {
  const r = await asService(vm, options).run('gh', ['auth', 'status', '--hostname', 'github.com']);
  const inKeyring = /Logged in to \S+ account (\S+) \(keyring\)\s+- Active account: true/;
  const account = inKeyring.exec(`${r.stdout}\n${r.stderr}`)?.[1];
  if (!account) return [];
  const found = `gh keeps its sign-in as ${account} in a keyring, which the watcher's service can't rely on`;
  return [broken('keyring', found, fix)];
}

// `denied` is the token's own lack, `missing` may be too: GitHub hides what a token can't see.
type Verdict = 'ok' | 'refused' | 'denied' | 'missing' | 'unknown';
// `status` is 0 without an answer.
type Answer = { verdict: Verdict; status: number; why: string; text: string; expires: string | null };

function verdictOf({ status, ok: fine, headers }: Response, text: string): Pick<Answer, 'verdict' | 'why'> {
  const limitReached =
    headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after') || /rate limit/i.test(text);
  if (status === 429 || (status === 403 && limitReached)) {
    return { verdict: 'unknown', why: "GitHub's rate limit is reached" };
  }
  const verdicts: Record<number, Verdict> = { 401: 'refused', 403: 'denied', 404: 'missing' };
  return { verdict: fine ? 'ok' : (verdicts[status] ?? 'unknown'), why: `GitHub answered ${status}` };
}

export async function askGithub(vm: Vm, token: string, where: string, accept = 'application/vnd.github+json') {
  const asking = async (): Promise<Answer> => {
    const res = await vm.fetch(`https://api.github.com${where}`, {
      headers: { accept, authorization: `Bearer ${token}`, 'user-agent': 'temper' },
      signal: AbortSignal.any([vm.signal, AbortSignal.timeout(GITHUB_MS)]),
    });
    const expires = res.headers.get('github-authentication-token-expiration');
    const text = await res.text();
    return { ...verdictOf(res, text), status: res.status, text, expires };
  };
  try {
    return await within(vm, GITHUB_MS, asking());
  } catch (err) {
    if (err instanceof Cancelled) throw err;
    const reason = err instanceof NoAnswer ? `GitHub gave ${err.message}` : "can't reach GitHub";
    return { verdict: 'unknown', status: 0, why: reason, text: '', expires: null } satisfies Answer;
  }
}

export const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// `names` are the linked one and, for a renamed repo, GitHub's.
function temperMdProblem(names: string[], file: Answer): string | null {
  if (file.verdict === 'missing') return 'no .claude/temper.md on its default branch';
  if (!/^kaneo project \S/.test(boardValue(file.text) ?? '')) {
    return '.claude/temper.md has no Board: line on its default branch';
  }
  const named = githubValue(file.text);
  if (!named) return '.claude/temper.md has no GitHub: line on its default branch';
  if (names.some((name) => sameName(name, named))) return null;
  return "the GitHub: line of .claude/temper.md doesn't name this repo";
}

function accountOf({ text }: Answer): string | undefined {
  try {
    return JSON.parse(text).login;
  } catch {
    return undefined;
  }
}

type Repo = { full_name?: string; default_branch?: string; private?: boolean; archived?: boolean };

export function repoOf({ verdict, text }: Answer): Repo {
  try {
    return (verdict === 'ok' && JSON.parse(text)) || {};
  } catch {
    return {};
  }
}

async function repoChecks(vm: Vm, token: string, repo: string): Promise<Check[]> {
  const name = `repo ${repo}`;
  const [whole, pulls, runs, file] = await Promise.all([
    askGithub(vm, token, `/repos/${repo}`),
    askGithub(vm, token, `/repos/${repo}/pulls?per_page=1`),
    askGithub(vm, token, `/repos/${repo}/actions/runs?per_page=1`),
    askGithub(vm, token, `/repos/${repo}/contents/.claude/temper.md`, 'application/vnd.github.raw+json'),
  ]);
  const denied = ({ verdict }: Answer) => verdict === 'refused' || verdict === 'denied';
  const unreadable = (a: Answer) => denied(a) || a.verdict === 'missing';
  if (unreadable(whole)) {
    const fix = `add it to the token at ${TOKENS_URL}, with ${TOKEN_PERMISSIONS}`;
    return [{ ...broken(name, `${repo}: the GitHub token can't read this repo`, fix), access: 'none' }];
  }
  const { full_name: now = repo, private: isPrivate, archived } = repoOf(whole);
  const lacking = [
    unreadable(pulls) && 'pull requests',
    unreadable(runs) && 'Actions runs',
    denied(file) && 'files',
  ].filter((what) => what !== false);
  const unknown = [whole, pulls, runs, file].find((a) => a.verdict === 'unknown');

  let access: Check['access'] = isPrivate === false ? 'public' : 'confirmed';
  if (unknown) access = 'unknown';
  if (lacking.length) access = 'none';

  const checks: Check[] = lacking.map((what) =>
    broken(
      name,
      `${repo}: the GitHub token can't read its ${what}`,
      `edit the token at ${TOKENS_URL}: it needs ${TOKEN_PERMISSIONS}`,
    ),
  );
  if (archived) {
    const found = `${repo} is archived on GitHub, so nothing can be pushed to it`;
    checks.push(broken(name, found, `unarchive it at https://github.com/${repo}/settings`));
  }
  const problem = denied(file) || file.verdict === 'unknown' ? null : temperMdProblem([repo, now], file);
  if (problem) checks.push(broken(name, `${repo}: ${problem}`, 'run /temper:setup in that repo'));
  if (!sameName(now, repo)) checks.push(warning(name, `${repo} is now ${now} on GitHub`, LINE_FIX));
  if (unknown) {
    checks.push(warning(name, `${repo}: can't tell whether the GitHub token can read it: ${unknown.why}`));
  }
  if (!checks.length) checks.push(ok(name, `${repo}: the GitHub token can read it`));
  return checks.map((check) => ({ ...check, access }));
}

// How many linked repos the token was shown to have access to, and how many are public, where nothing can show it.
export function repoAccess(checks: Check[]): { linked: number; confirmed: number; public: number } {
  const byRepo = new Map(checks.filter((c) => c.access).map((c) => [c.name, c.access]));
  const count = (access: Check['access']) => [...byRepo.values()].filter((a) => a === access).length;
  return { linked: byRepo.size, confirmed: count('confirmed'), public: count('public') };
}

export function publicNote(checks: Check[]): string {
  const repos = [...new Set(checks.filter((c) => c.access === 'public').map((c) => c.name.replace('repo ', '')))];
  if (!repos.length) return '';
  const one = repos.length === 1;
  return `. ${repos.join(', ')} ${one ? 'is' : 'are'} public, so the token's access to ${one ? 'it' : 'them'} can't be confirmed`;
}

function expiryChecks(vm: Vm, expires: string | null, fix: string | undefined): Check[] {
  const at = new Date(expires ?? NaN);
  const left = at.getTime() - vm.now();
  if (Number.isNaN(left) || left > EXPIRES_SOON_DAYS * DAY_MS) return [];
  const days = Math.floor(left / DAY_MS);
  const when = days < 1 ? 'less than a day' : `${days} day${days === 1 ? '' : 's'}`;
  const found = `The GitHub token expires on ${at.toISOString().slice(0, 10)}, in ${when}`;
  return [warning('github expiry', found, fix)];
}

async function tokenChecks(vm: Vm, repos: string[] | null, { token, note = '', fix }: GithubToken): Promise<Check[]> {
  const refused: Check[] = [{ ...broken('github', 'GitHub refused the token', fix), refused: true }];
  if (!sendable(token)) return refused;
  const [user, ...perRepo] = await Promise.all([
    askGithub(vm, token, '/user'),
    ...(repos ?? []).map((repo) => repoChecks(vm, token, repo)),
  ]);
  if (user.verdict === 'refused') return refused;
  const checks = perRepo.flat();
  if (user.verdict !== 'ok') {
    const unsure = warning('github', `can't tell whether the GitHub token works: ${user.why}`);
    return [unsure, ...checks.filter((c) => c.result !== 'warning')];
  }
  const works = 'GitHub token works';
  const unchecked = repos ? '' : ". The linked repos weren't checked: Kaneo couldn't be read";
  const found = `${works}${note}${publicNote(checks)}${unchecked}`;
  return [{ ...ok('github', found), account: accountOf(user) }, ...expiryChecks(vm, user.expires, fix), ...checks];
}

// A GitHub: line is the user's text, and a wrong one would ask GitHub for something else.
const lineCheck = ({ name, github }: LinkedProject): Check => ({
  ...broken(
    `repo ${github}`,
    `The GitHub: line of the Kaneo project ${oneLine(name)} isn't owner/repo: ${github}`,
    LINE_FIX,
  ),
  access: 'none',
});

// `projects` is null when Kaneo couldn't be read. Without `given`, gh's stored token is tested.
export async function githubChecks(
  vm: Vm,
  projects: LinkedProject[] | null,
  given?: GithubToken | Check,
): Promise<Check[]> {
  const tested = given ?? (await storedToken(vm));
  const badLines = (projects ?? []).filter((p) => !isRepo(p.github)).map(lineCheck);
  if ('result' in tested) return [tested, ...badLines];
  vm.secrets.push(tested.token);
  const good = (projects ?? []).map((p) => p.github).filter(isRepo);
  // Two boards can be linked to one repo.
  const repos = [...new Map(good.map((repo) => [repo.toLowerCase(), repo])).values()];
  return [...(await tokenChecks(vm, projects && repos, tested)), ...badLines];
}

const INCUS_NAMES = ['kernel', 'incus', 'access', 'pool', 'image', 'docker'].map((name) => `sandbox ${name}`);

// The lines for what is fine. A check that is fine and isn't named here has no line.
function fineLines(checks: Check[]): string[] {
  const found = (name: string) => checks.find((c) => c.name === name && c.result === 'ok')?.found;
  const all = (names: string[]) => names.map(found).filter((text) => text !== undefined);
  const signIn = found('sign-in');
  const tools = all(['node', 'npm', 'git', 'gh', 'claude']).join(', ');
  const plugins = all(PLUGINS.map((p) => p.id)).join(' and ');
  const incus = all(INCUS_NAMES);
  return [
    tools && `${tools}${found('claude') && signIn ? ` (${signIn})` : ''}`,
    plugins && `${plugins} installed`,
    found('service') && all(['service', 'linger']).join(', and '),
    ...all(['kaneo', 'boards', 'github']),
    ...checks.filter((c) => c.result === 'ok' && c.name.startsWith('permissions ')).map((c) => c.found),
    incus.length === INCUS_NAMES.length ? `Sandbox incus: ${incus.join(', ')}` : found('sandbox'),
  ].filter((line): line is string => Boolean(line));
}

function printCheck(vm: Vm, mark: string, { found, fix }: Pick<Check, 'found' | 'fix'>) {
  const [first, ...more] = found.split('\n');
  vm.out(`  ${mark} ${first}`);
  for (const line of more) vm.out(line && `      ${line}`);
  if (fix) vm.out(`      Fix: ${fix.replaceAll('\n', '\n           ')}`);
}

export function printChecks(vm: Vm, checks: Check[]): void {
  for (const found of fineLines(checks)) printCheck(vm, '✓', { found });
  for (const check of checks.filter((c) => c.result === 'broken')) printCheck(vm, '✗', check);
  for (const check of checks.filter((c) => c.result === 'warning')) printCheck(vm, '!', check);
}
