// The health checks that status, install and rotate share. Each is asked about what the watcher's service will find,
// which can differ from what this shell finds.
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { listLinkedProjects } from '../board.ts';
import { KaneoError, createClient } from '../kaneo.ts';
import { KeyFileError, readKaneoKey } from '../keyfile.ts';
import { GH_MIN, checkGh, checkNode } from '../preflight.cjs';
import { boardValue, githubValue } from '../temper-md.ts';
import { readVersion, versionText } from '../version.ts';
import type { RunResult, Vm } from './context.ts';
import { eventText, lastEvents } from './events.ts';
import { heldBy, readPause } from './pause.ts';
import { activity, firstLine, isEnabled, lastExit, readStatus, servicePath, stateOf } from './service.ts';
import { Cancelled } from './terminal.ts';

// `found` can be several lines. `fix` is a command, a link or one sentence.
export type Check = { name: string; result: 'ok' | 'broken' | 'warning'; found: string; fix?: string };
export type LinkedProject = Awaited<ReturnType<typeof listLinkedProjects>>[number];

const ok = (name: string, found: string): Check => ({ name, result: 'ok', found });
const broken = (name: string, found: string, fix?: string): Check => ({ name, result: 'broken', found, fix });
const warning = (name: string, found: string, fix?: string): Check => ({ name, result: 'warning', found, fix });

// Together they keep `temper status` under 20 s: the token is read while Kaneo is asked, and GitHub is asked after both.
// A program gets up to 4 s more to end.
const PROGRAM_MS = 8000;
const TOKEN_MS = 4000;
const KANEO_MS = 8000;
const GITHUB_MS = 10_000;
// Kaneo can ask for a minute's wait.
const KANEO_WAIT_MS = 2000;
const EXPIRES_SOON_DAYS = 14;
const DAY_MS = 86_400_000;

const NODE_FIX = 'https://nodejs.org/en/download';
const GH_FIX = 'https://github.com/cli/cli/blob/trunk/docs/install_linux.md';
const NPM_FOLDER_FIX = 'https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally';
const TOKENS_URL = 'https://github.com/settings/personal-access-tokens';
const IDENTITY_FIX = 'git config --global user.name "Your Name"\ngit config --global user.email "you@example.com"';
// What the watcher needs of a GitHub token.
export const TOKEN_PERMISSIONS = 'Contents and Pull requests (read and write), Actions and Commit statuses (read)';
// The watcher's exit status when it ends to start again on the installed version.
const VERSION_CHANGED = '75';

const PLUGINS = [
  { id: 'superpowers@claude-plugins-official', label: 'Superpowers', is: 'is', isnt: "isn't" },
  { id: 'mattpocock-skills@claude-plugins-official', label: "Matt's skills", is: 'are', isnt: "aren't" },
];

// The same VM, with a time limit on every program that has none of its own.
export const limited = (vm: Vm): Vm => ({
  ...vm,
  run: (cmd, args, options) => vm.run(cmd, args, { timeoutMs: PROGRAM_MS, ...options }),
});

class NoAnswer extends Error {}

// What `asking` gives, or NoAnswer after `ms`, or Cancelled at Ctrl-C, whether or not `asking` ever ends.
async function within<T>(vm: Vm, ms: number, asking: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  let cancel = () => {};
  const over = new Promise<never>((_, reject) => {
    cancel = () => reject(new Cancelled());
    timer = setTimeout(() => reject(new NoAnswer(`no answer in ${ms / 1000} s`)), ms);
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

const why = (r: RunResult) => firstLine(r.stderr) || `it ended with ${r.status}`;
const majorMinor = (text: string) => /\d+\.\d+/.exec(text)?.[0] ?? 'an unknown version';

// The service starts without this shell's environment, so a sign-in that only these variables hold isn't the watcher's.
const CLAUDE_VARS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'];
const GITHUB_VARS = ['GH_TOKEN', 'GITHUB_TOKEN'];
const unset = (names: string[]) => Object.fromEntries(names.map((name) => [name, undefined]));
const inShell = (vm: Vm, names: string[]) => names.find((name) => vm.env[name]);
const onlyInShell = (vm: Vm, names: string[]) => {
  const name = inShell(vm, names);
  return name ? `. ${name} is set in this shell, where the watcher doesn't see it` : '';
};

function program(name: string, label: string, r: RunResult, fix: string, found: (printed: string) => string): Check {
  if (r.status === 0) return ok(name, found(r.stdout));
  if (r.status === 127) return broken(name, `${label} isn't installed`, fix);
  if (r.status === 124) return warning(name, `can't tell whether ${label} works: ${why(r)}`);
  return broken(name, `${label} can't be run: ${why(r)}`, fix);
}

function nodeCheck(): Check {
  const found = majorMinor(process.version);
  if (checkNode(process.version).ok) return ok('node', `Node ${found}`);
  return broken('node', `Node is ${found}, and temper needs 22.21+ or 24+`, NODE_FIX);
}

function ghCheck(r: RunResult): Check {
  const needs = `, and temper needs ${GH_MIN.slice(0, 2).join('.')} or newer`;
  if (r.status === 127) return broken('gh', `gh isn't installed${needs}`, GH_FIX);
  const found = majorMinor(r.stdout);
  if (r.status === 0 && !checkGh(r.stdout).ok) return broken('gh', `gh is ${found}${needs}`, GH_FIX);
  return program('gh', 'gh', r, GH_FIX, () => `gh ${found}`);
}

function signInCheck(vm: Vm, r: RunResult): Check {
  if (r.status === 0) return ok('sign-in', 'signed in');
  if (r.status !== 1) return warning('sign-in', `can't tell whether Claude Code is signed in: ${why(r)}`);
  return broken('sign-in', `Claude Code isn't signed in${onlyInShell(vm, CLAUDE_VARS)}`, 'claude auth login');
}

function identityCheck(answers: RunResult[]): Check {
  const late = answers.find((r) => r.status === 124);
  if (late) return warning('git identity', `can't read git's name and email: ${why(late)}`);
  if (answers.every((r) => r.status === 0 && r.stdout.trim())) return ok('git identity', 'git has a name and email');
  return broken('git identity', 'git has no name and email to commit with', IDENTITY_FIX);
}

function lingerCheck(vm: Vm, r: RunResult): Check {
  if (r.status === 124 || r.status === 127) {
    return warning('linger', `can't tell whether the watcher stays on when you log out: ${why(r)}`);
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

function npmFolderCheck(r: RunResult): Check {
  const prefix = r.stdout.trim();
  if (r.status !== 0 || !prefix) return warning('npm folder', `can't tell where npm's global folder is: ${why(r)}`);
  if ([path.join(prefix, 'lib', 'node_modules'), path.join(prefix, 'bin')].every(writable)) {
    return ok('npm folder', `npm's global folder, ${prefix}, can be written`);
  }
  const found = `You can't write to npm's global folder, ${prefix}, so temper can't be updated`;
  return broken('npm folder', found, NPM_FOLDER_FIX);
}

function dockerCheck(r: RunResult): Check {
  if (r.status === 0) return ok('docker', `Docker ${majorMinor(r.stdout)}`);
  const found = r.status === 127 ? "Docker isn't installed" : `Docker can't be run: ${why(r)}`;
  return warning('docker', `${found}. Only needed for repos whose tests use it.`);
}

// What a missing program would also fail is left out: its own check says it.
export async function toolChecks(given: Vm): Promise<Check[]> {
  const vm = limited(given);
  const [npm, prefix, git, userName, email, gh, claude, signIn, linger, docker] = await Promise.all([
    vm.run('npm', ['--version']),
    vm.run('npm', ['prefix', '-g']),
    vm.run('git', ['--version']),
    vm.run('git', ['config', '--global', 'user.name']),
    vm.run('git', ['config', '--global', 'user.email']),
    vm.run('gh', ['--version']),
    vm.run('claude', ['--version']),
    vm.run('claude', ['auth', 'status'], { env: unset(CLAUDE_VARS) }),
    vm.run('loginctl', ['show-user', vm.user, '-p', 'Linger']),
    vm.run('docker', ['--version']),
  ]);
  const claudeFix = 'curl -fsSL https://claude.ai/install.sh | bash';
  const installed = (r: RunResult, check: () => Check) => (r.status === 127 ? [] : [check()]);
  return [
    nodeCheck(),
    program('npm', 'npm', npm, NODE_FIX, () => 'npm'),
    program('git', 'git', git, 'sudo apt install git', (printed) => `git ${majorMinor(printed)}`),
    ghCheck(gh),
    program('claude', 'Claude Code', claude, claudeFix, (printed) => `Claude Code ${printed.trim().split(' ')[0]}`),
    ...installed(claude, () => signInCheck(vm, signIn)),
    ...installed(git, () => identityCheck([userName, email])),
    lingerCheck(vm, linger),
    ...installed(npm, () => npmFolderCheck(prefix)),
    dockerCheck(docker),
  ];
}

type InstalledPlugin = { id?: string; scope?: string; enabled?: boolean; errors?: string[] };

export async function pluginChecks(given: Vm): Promise<Check[]> {
  const r = await limited(given).run('claude', ['plugin', 'list', '--json']);
  let all: InstalledPlugin[] | null = null;
  try {
    const listed = JSON.parse(r.stdout);
    if (r.status === 0 && Array.isArray(listed)) all = listed;
  } catch {
    /* said below */
  }
  if (!all) {
    const reason = r.status === 0 ? "its list can't be read" : why(r);
    return [warning('plugins', `can't tell which plugins Claude Code has: ${reason}`)];
  }
  return PLUGINS.map(({ id, label, is, isnt }) => {
    // One installed for a single project isn't there for the watcher's repos.
    const copies = all.filter((p) => p.id === id && p.scope !== 'project' && p.scope !== 'local');
    if (!copies.length) return broken(id, `${label} ${isnt} installed`, 'temper install');
    const enabled = copies.filter((p) => p.enabled);
    if (!enabled.length) return broken(id, `${label} ${is} switched off`, `claude plugin enable ${id}`);
    const error = enabled.find((p) => p.errors?.length)?.errors?.[0];
    if (error === undefined) return ok(id, label);
    return broken(id, `${label} can't be loaded: ${firstLine(error)}`, `claude plugin update ${id}`);
  });
}

// The version the running watcher reported when it isn't the installed one, null when it is, or when nothing says.
export function otherVersion(vm: Vm): string | null {
  const report = readStatus(vm);
  if (!report || report.version === readVersion(vm.pluginDir)) return null;
  return report.version ?? 'an older version';
}

function restartingCheck(vm: Vm, exit: string): Check {
  if (exit === VERSION_CHANGED) {
    return warning('service', 'The watcher is restarting, on the version that was just installed');
  }
  const last = lastEvents(vm.home).findLast((line) => /^\S+ watch: stopped — /.test(line));
  const found = 'The watcher keeps failing, and systemd keeps starting it again';
  return broken('service', last ? `${found}\n${eventText(vm, last)}` : found, 'temper logs');
}

function activeCheck(vm: Vm, active: string, enabled: boolean, exit: string): Check {
  if (active === 'activating') return restartingCheck(vm, exit);
  if (stateOf(active) === 'running') return ok('service', 'Service on');
  // `temper stop` disables the service too, so one that is off but still enabled ended some other way.
  if (!enabled) return warning('service', 'The watcher is stopped', 'temper start');
  const found = `The watcher is switched on but doesn't run (${active})`;
  return broken('service', found, 'temper logs shows why; then temper start');
}

function versionCheck(vm: Vm): Check {
  const other = otherVersion(vm);
  const installed = versionText(readVersion(vm.pluginDir));
  if (other === null) return ok('service version', installed);
  return warning('service version', `The watcher still runs ${other}, and ${installed} is installed`, 'temper update');
}

const onPath = (name: string, folders: string | undefined) =>
  (folders ?? '').split(':').some((folder) => {
    const file = path.join(folder, name);
    try {
      accessSync(file, constants.X_OK);
      return path.isAbsolute(file) && statSync(file).isFile();
    } catch {
      return false;
    }
  });

function serviceToolsCheck(vm: Vm): Check {
  const folders = servicePath(vm.home);
  const lost = ['git', 'gh', 'npm', 'claude'].filter(
    (name) => folders !== null && onPath(name, vm.env.PATH) && !onPath(name, folders),
  );
  if (!lost.length) return ok('service tools', 'The watcher finds its tools');
  const found = `The watcher can't find ${lost.join(', ')}: its service looks in other folders than your shell`;
  return broken('service tools', found, 'temper install');
}

function pauseCheck(vm: Vm): Check {
  const pause = readPause(vm.home);
  if (!pause) return ok('pause', 'Not paused');
  if (heldBy(vm.home)) return ok('pause', 'Paused');
  return broken('pause', `Paused by a temper ${pause.by} that no longer runs, so no card starts`, 'temper resume');
}

export async function serviceChecks(given: Vm): Promise<Check[]> {
  const vm = limited(given);
  let active: string | null;
  let enabled: boolean;
  let exit: string;
  try {
    [active, enabled, exit] = await Promise.all([activity(vm), isEnabled(vm), lastExit(vm)]);
  } catch (err) {
    if (err instanceof Cancelled) throw err;
    return [broken('service', (err as Error).message), pauseCheck(vm)];
  }
  if (active === null) {
    return [broken('service', 'No watcher is installed on this VM', 'temper install'), pauseCheck(vm)];
  }
  const running = stateOf(active) === 'running';
  return [
    activeCheck(vm, active, enabled, exit),
    ...(running && !enabled
      ? [broken('service enabled', "The watcher won't come back after a reboot", 'temper start')]
      : []),
    ...(running ? [versionCheck(vm)] : []),
    serviceToolsCheck(vm),
    pauseCheck(vm),
  ];
}

// A header takes no other characters. Sending them anyway fails as the network does.
const sendable = (secret: string) => /^[!-~]+$/.test(secret);

class Busy extends Error {}

// `given` is a key to test before it is saved. `projects` is null when Kaneo couldn't be read.
export async function kaneoCheck(
  vm: Vm,
  given?: { url: string; key: string },
): Promise<Check & { projects: LinkedProject[] | null }> {
  const unread = (check: Check) => ({ ...check, projects: null });
  const refused = broken('kaneo', 'Kaneo refused the key', 'temper rotate kaneo');
  let url = '';
  try {
    const stored = given ?? readKaneoKey({ home: vm.home });
    vm.secrets.push(stored.key);
    url = stored.url;
    if (!sendable(stored.key)) return unread(refused);
    const sleep = (ms: number) => (ms > KANEO_WAIT_MS ? Promise.reject(new Busy()) : vm.sleep(ms));
    const client = createClient({ url, token: stored.key, fetch: vm.fetch, sleep });
    const projects = await within(vm, KANEO_MS, listLinkedProjects(client));
    return { ...ok('kaneo', 'Kaneo reachable, key works'), projects };
  } catch (err) {
    if (err instanceof Cancelled) throw err;
    if (err instanceof KeyFileError) return unread(broken('kaneo', err.message));
    const { status, message } = err as KaneoError;
    if (status === 401) return unread(refused);
    if (err instanceof Busy || status === 429) {
      return unread(warning('kaneo', "can't tell whether the Kaneo key works: Kaneo is limiting requests"));
    }
    const fix = 'check that Kaneo is up, and the url in ~/.config/temper/kaneo';
    if (err instanceof NoAnswer) return unread(broken('kaneo', `can't reach Kaneo at ${url}: ${message}`, fix));
    if (status === 0) return unread(broken('kaneo', `can't reach Kaneo at ${url}`, fix));
    if (err instanceof KaneoError) {
      return unread(broken('kaneo', `Kaneo at ${url} has a problem: ${firstLine(message)}`, fix));
    }
    // Another site's page has no list of workspaces in it.
    return unread(broken('kaneo', `What answers at ${url} isn't Kaneo`, fix));
  }
}

type GithubToken = { token: string; note: string } | { problem: Check };

// The token in gh's own storage, which is the one the watcher uses.
export async function storedToken(vm: Vm): Promise<GithubToken> {
  const r = await vm.run('gh', ['auth', 'token', '--hostname', 'github.com'], {
    env: unset(GITHUB_VARS),
    timeoutMs: TOKEN_MS,
  });
  const token = r.stdout.trim();
  if (token) vm.secrets.push(token);
  if (r.status === 0 && token) {
    const name = inShell(vm, GITHUB_VARS);
    const note = `. ${name} is set in this shell, where gh uses it in place of the stored one; the watcher doesn't see it`;
    return { token, note: name ? note : '' };
  }
  if ([124, 126, 127].includes(r.status)) {
    return { problem: warning('github', `can't read the GitHub token: ${why(r)}`) };
  }
  return { problem: broken('github', `gh holds no GitHub token${onlyInShell(vm, GITHUB_VARS)}`, 'temper install') };
}

// `denied` is the token's own lack, `missing` may be too: GitHub hides what a token can't see.
type Verdict = 'ok' | 'refused' | 'denied' | 'missing' | 'unknown';
type Answer = { verdict: Verdict; why: string; text: string; expires: string | null };

function verdictOf({ status, ok: fine, headers }: Response): Pick<Answer, 'verdict' | 'why'> {
  const limitReached = headers.get('x-ratelimit-remaining') === '0' || headers.has('retry-after');
  if (status === 429 || (status === 403 && limitReached)) {
    return { verdict: 'unknown', why: "GitHub's rate limit is reached" };
  }
  const verdicts: Record<number, Verdict> = { 401: 'refused', 403: 'denied', 404: 'missing' };
  return { verdict: fine ? 'ok' : (verdicts[status] ?? 'unknown'), why: `GitHub answered ${status}` };
}

async function askGithub(vm: Vm, token: string, where: string, accept = 'application/vnd.github+json') {
  const asking = async (): Promise<Answer> => {
    const res = await vm.fetch(`https://api.github.com${where}`, {
      headers: { accept, authorization: `Bearer ${token}`, 'user-agent': 'temper' },
      signal: AbortSignal.any([vm.signal, AbortSignal.timeout(GITHUB_MS)]),
    });
    const expires = res.headers.get('github-authentication-token-expiration');
    return { ...verdictOf(res), text: await res.text(), expires };
  };
  try {
    return await within(vm, GITHUB_MS, asking());
  } catch (err) {
    if (err instanceof Cancelled) throw err;
    const reason = err instanceof NoAnswer ? `GitHub gave ${err.message}` : "can't reach GitHub";
    return { verdict: 'unknown', why: reason, text: '', expires: null } satisfies Answer;
  }
}

function temperMdProblem(repo: string, file: Answer): string | null {
  if (file.verdict === 'missing') return 'no .claude/temper.md on its default branch';
  if (!/^kaneo project \S/.test(boardValue(file.text) ?? '')) {
    return '.claude/temper.md has no Board: line on its default branch';
  }
  const named = githubValue(file.text);
  if (!named) return '.claude/temper.md has no GitHub: line on its default branch';
  if (named.toLowerCase() === repo.toLowerCase()) return null;
  return "the GitHub: line of .claude/temper.md doesn't name this repo";
}

async function repoChecks(vm: Vm, token: string, repo: string): Promise<Check[]> {
  const name = `repo ${repo}`;
  const at = `/repos/${repo.split('/').map(encodeURIComponent).join('/')}`;
  const [whole, pulls, runs, file] = await Promise.all([
    askGithub(vm, token, at),
    askGithub(vm, token, `${at}/pulls?per_page=1`),
    askGithub(vm, token, `${at}/actions/runs?per_page=1`),
    askGithub(vm, token, `${at}/contents/.claude/temper.md`, 'application/vnd.github.raw+json'),
  ]);
  const unreadable = ({ verdict }: Answer) => ['refused', 'denied', 'missing'].includes(verdict);
  if (unreadable(whole)) {
    return [
      broken(
        name,
        `${repo}: the GitHub token can't read this repo`,
        `add it to the token at ${TOKENS_URL}, with ${TOKEN_PERMISSIONS}`,
      ),
    ];
  }
  const lacks = (what: string) =>
    broken(
      name,
      `${repo}: the GitHub token can't read its ${what}`,
      `edit the token at ${TOKENS_URL}: it needs ${TOKEN_PERMISSIONS}`,
    );
  const checks: Check[] = [];
  if (unreadable(pulls)) checks.push(lacks('pull requests'));
  if (unreadable(runs)) checks.push(lacks('Actions runs'));
  if (file.verdict === 'refused' || file.verdict === 'denied') {
    checks.push(lacks('files'));
  } else if (file.verdict !== 'unknown') {
    const problem = temperMdProblem(repo, file);
    if (problem) checks.push(broken(name, `${repo}: ${problem}`, 'run /temper:setup in that repo'));
  }
  const unknown = [whole, pulls, runs, file].find((a) => a.verdict === 'unknown');
  if (unknown) {
    checks.push(warning(name, `${repo}: can't tell whether the GitHub token can read it: ${unknown.why}`));
  }
  return checks.length ? checks : [ok(name, `${repo}: the GitHub token can read it`)];
}

function expiryChecks(vm: Vm, expires: string | null): Check[] {
  const at = new Date(expires ?? NaN);
  const left = at.getTime() - vm.now();
  if (Number.isNaN(left) || left > EXPIRES_SOON_DAYS * DAY_MS) return [];
  const days = Math.floor(left / DAY_MS);
  const when = days < 1 ? 'less than a day' : `${days} day${days === 1 ? '' : 's'}`;
  const found = `The GitHub token expires on ${at.toISOString().slice(0, 10)}, in ${when}`;
  return [warning('github expiry', found, 'temper rotate github')];
}

async function tokenChecks(vm: Vm, projects: LinkedProject[] | null, token: string, note: string): Promise<Check[]> {
  const refused = [broken('github', 'GitHub refused the token', 'temper rotate github')];
  if (!sendable(token)) return refused;
  // Two boards can be linked to one repo.
  const repos = new Map((projects ?? []).map(({ github }) => [github.toLowerCase(), github]));
  const [user, ...perRepo] = await Promise.all([
    askGithub(vm, token, '/user'),
    ...[...repos.values()].map((repo) => repoChecks(vm, token, repo)),
  ]);
  if (user.verdict === 'refused') return refused;
  const checks = perRepo.flat();
  if (user.verdict !== 'ok') {
    const unsure = warning('github', `can't tell whether the GitHub token works: ${user.why}`);
    return [unsure, ...checks.filter((c) => c.result !== 'warning')];
  }
  const works = "GitHub token works (read access only tested: pushing can't be tested without pushing)";
  const unchecked = projects ? '' : ". The linked repos weren't checked: Kaneo couldn't be read";
  return [ok('github', `${works}${note}${unchecked}`), ...expiryChecks(vm, user.expires), ...checks];
}

// `projects` is null when Kaneo couldn't be read. Without a `token`, gh's stored one is tested.
export async function githubChecks(
  vm: Vm,
  projects: LinkedProject[] | null,
  token?: string | GithubToken,
): Promise<Check[]> {
  const given = typeof token === 'string' ? { token, note: '' } : (token ?? (await storedToken(vm)));
  if ('token' in given) vm.secrets.push(given.token);
  return 'problem' in given ? [given.problem] : tokenChecks(vm, projects, given.token, given.note);
}

// The lines for what is fine. A check that is fine and isn't named here has no line.
function fineLines(checks: Check[]): string[] {
  const found = (name: string) => checks.find((c) => c.name === name && c.result === 'ok')?.found;
  const all = (names: string[]) => names.map(found).filter((text) => text !== undefined);
  const signIn = found('sign-in');
  const tools = all(['node', 'npm', 'git', 'gh', 'claude']).join(', ');
  const plugins = all(PLUGINS.map((p) => p.id)).join(' and ');
  return [
    tools && `${tools}${found('claude') && signIn ? ` (${signIn})` : ''}`,
    plugins && `${plugins} installed`,
    found('service') && all(['service', 'linger']).join(', and '),
    ...all(['kaneo', 'github']),
  ].filter((line): line is string => Boolean(line));
}

function printCheck(vm: Vm, mark: string, { found, fix }: Pick<Check, 'found' | 'fix'>) {
  const [first, ...more] = found.split('\n');
  vm.out(`  ${mark} ${first}`);
  for (const line of more) vm.out(line && `      ${line}`);
  if (fix) vm.out(`      Fix: ${fix.replaceAll('\n', '\n           ')}`);
}

// What is fine first, then what is broken, then the warnings.
export function printChecks(vm: Vm, checks: Check[]): void {
  for (const found of fineLines(checks)) printCheck(vm, '✓', { found });
  for (const check of checks.filter((c) => c.result === 'broken')) printCheck(vm, '✗', check);
  for (const check of checks.filter((c) => c.result === 'warning')) printCheck(vm, '!', check);
}
