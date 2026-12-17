import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, mock, test } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { githubChecks, kaneoCheck } from '../lib/vm/checks.ts';
import { main } from '../lib/vm/main.ts';
import { writePause } from '../lib/vm/pause.ts';
import { enable, unitPath, writeUnit } from '../lib/vm/service.ts';
import { CLAUDE, GH, GIT, GONE, NOON, NPM, PLUGINS, ROOT, STORED_TOKEN, fakeVm, knows } from './helpers/fake-vm.ts';

process.env.TZ = 'UTC';

const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const NODE = process.versions.node.split('.').slice(0, 2).join('.');
const KEY = 'kaneo-key-abc';
const TOKENS = 'https://github.com/settings/personal-access-tokens';
const PERMISSIONS = 'Contents and Pull requests (read and write), Actions and Commit statuses (read)';
const GITHUB_OK = "GitHub token works (read access only tested: pushing can't be tested without pushing)";
const DAY = 86_400_000;

const REPORT = {
  updatedAt: '2026-12-17T11:59:30.000Z',
  version: VERSION,
  current: { ticket: 'LINK-20', phase: 'tests', startedAt: '2026-12-17T11:48:00.000Z' },
  queue: ['LINK-21', 'LINK-22'],
  prs: [{ ticket: 'LINK-16', url: 'https://github.com/gatebolt/links/pull/7', phase: 'review' }],
  blocked: ['LINK-18'],
  paused: [],
  watcherPaused: null,
  kaneoRequestsLastMinute: 3,
};
const EVENTS = [
  '2026-12-17T10:38:00.000Z LINK-20 build: task 1/4 — passed review',
  '2026-12-17T10:41:00.000Z LINK-20 build: task 2/4 — add the export route',
];

type Reply = Response | Error | 'never';
type Route = (path: string) => Reply | undefined;
const json = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const setUp = (repo: string) =>
  new Response(`# temper\n\n- Gates: none\n- Board: kaneo project p1\n- GitHub: ${repo}\n`);

// Kaneo and GitHub in memory: every repo in `repos` is linked, readable and set up, unless a route answers first.
function web({ repos = ['gatebolt/links'], kaneo, github }: { repos?: string[]; kaneo?: Route; github?: Route } = {}) {
  const asked: { url: string; token: string | null }[] = [];
  const onKaneo: Route = (path) => {
    if (path === '/api/workspace') return json([{ id: 'ws1' }]);
    if (path === '/api/project?workspaceId=ws1') {
      return json([
        ...repos.map((repo, n) => ({ id: `p${n}`, name: repo, slug: `k${n}`, description: `GitHub: ${repo}` })),
        { id: 'other', name: 'Not linked', slug: 'other', description: null },
      ]);
    }
  };
  const onGithub: Route = (path) => {
    if (path === '/user') return json({ login: 'watcher' });
    const repo = repos.find((r) => path === `/repos/${r}` || path.startsWith(`/repos/${r}/`));
    if (repo) return path.endsWith('/contents/.claude/temper.md') ? setUp(repo) : json({});
  };
  const fetch = (async (url: string, init: RequestInit) => {
    asked.push({ url, token: new Headers(init.headers).get('authorization') });
    const { origin, pathname, search } = new URL(url);
    const path = pathname + search;
    const reply =
      origin === 'https://api.github.com'
        ? (github?.(path) ?? onGithub(path))
        : (kaneo?.(path) ?? onKaneo(path) ?? undefined);
    if (reply === 'never') return new Promise(() => {});
    if (reply instanceof Error) throw reply;
    return reply ?? json({ message: 'Not Found' }, 404);
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}

type Options = Parameters<typeof fakeVm>[0] & Parameters<typeof web>[0];

// A VM with everything in order and a card being built.
async function healthy({ repos, kaneo, github, ...options }: Options = {}) {
  const net = web({ repos, kaneo, github });
  const t = fakeVm({ fetch: net.fetch, ...options });
  await writeUnit(t.vm, join(t.vm.env.PATH!, 'claude'));
  await enable(t.vm);
  const key = join(t.home, '.config', 'temper', 'kaneo');
  mkdirSync(dirname(key), { recursive: true });
  writeFileSync(key, `url=https://kaneo.test\nkey=${KEY}\n`, { mode: 0o600 });
  t.report(REPORT);
  writeFileSync(statePaths(t.home).events, `${EVENTS.join('\n')}\n`);
  // On a busy machine even a fake program can take longer than its limit.
  const { run } = t.vm;
  t.vm.run = (cmd, args, options) => run(cmd, args, { ...options, timeoutMs: undefined });
  return { ...t, key, asked: net.asked, events: statePaths(t.home).events, run };
}

const without = <T extends object>(calls: T, changes: Partial<Record<keyof T, string>>) =>
  knows({ ...calls, ...changes } as Record<string, string>);
const plugins = (list: object[]) => ({
  programs: { claude: without(CLAUDE, { 'plugin list --json': `printf '%s' '${JSON.stringify(list)}'` }) },
});

async function status(t: Awaited<ReturnType<typeof healthy>>) {
  const code = await main(['status'], t.vm);
  return { code, text: t.output() };
}

const checksOf = (text: string) => text.split('\n\n')[1];
const nowOf = (text: string) => text.split('\n\n')[2];

test('a healthy VM with a card building', async () => {
  const { code, text } = await status(await healthy());
  assert.equal(
    text,
    `temper ${VERSION}   running since 09:12

Checks
  ✓ Node ${NODE}, git 2.43, gh 2.107, Claude Code 2.1.351 (signed in)
  ✓ Superpowers and Matt's skills installed
  ✓ Service on, and stays on after you log out
  ✓ Kaneo reachable, key works
  ✓ ${GITHUB_OK}

Now
  Building:  LINK-20 (tests), 12 min
  Next:      LINK-21, LINK-22
  Open PRs:  LINK-16, waiting for your review
  Blocked:   LINK-18

Last events
  10:41  LINK-20 build: task 2/4 — add the export route
  10:38  LINK-20 build: task 1/4 — passed review`,
  );
  assert.equal(code, 0);
});

test('what is broken comes after what is fine, with its fix, then the warnings', async () => {
  const t = await healthy({
    repos: ['gatebolt/links', 'gatebolt/new-app'],
    github: (path) => (path.startsWith('/repos/gatebolt/new-app') ? json({}, 404) : undefined),
    programs: { docker: GONE },
  });
  const { code, text } = await status(t);
  assert.equal(code, 1);
  assert.equal(
    checksOf(text),
    `Checks
  ✓ Node ${NODE}, git 2.43, gh 2.107, Claude Code 2.1.351 (signed in)
  ✓ Superpowers and Matt's skills installed
  ✓ Service on, and stays on after you log out
  ✓ Kaneo reachable, key works
  ✓ ${GITHUB_OK}
  ✗ gatebolt/new-app: the GitHub token can't read this repo
      Fix: add it to the token at ${TOKENS}, with ${PERMISSIONS}
  ! Docker isn't installed. Only needed for repos whose tests use it.`,
  );
});

// Each: what is wrong, the VM, what it changes once set up, and the lines that must follow each other.
type Fixture = Awaited<ReturnType<typeof healthy>>;
const BROKEN: [string, Options, ((t: Fixture) => unknown) | null, string][] = [
  [
    'an old gh',
    { programs: { gh: without(GH, { '--version': "echo 'gh version 2.45.0 (2024-03-04)'" }) } },
    null,
    `  ✓ Node ${NODE}, git 2.43, Claude Code 2.1.351 (signed in)
…
  ✗ gh is 2.45, and temper needs 2.50 or newer
      Fix: https://github.com/cli/cli/blob/trunk/docs/install_linux.md`,
  ],
  [
    'no gh',
    { programs: { gh: GONE } },
    null,
    `  ✗ gh isn't installed, and temper needs 2.50 or newer
      Fix: https://github.com/cli/cli/blob/trunk/docs/install_linux.md`,
  ],
  ['no git', { programs: { git: GONE } }, null, "  ✗ git isn't installed\n      Fix: sudo apt install git"],
  ['no npm', { programs: { npm: GONE } }, null, "  ✗ npm isn't installed\n      Fix: https://nodejs.org/en/download"],
  [
    'no claude',
    { programs: { claude: GONE } },
    null,
    "  ✗ Claude Code isn't installed\n      Fix: curl -fsSL https://claude.ai/install.sh | bash",
  ],
  [
    'claude signed out',
    { programs: { claude: without(CLAUDE, { 'auth status': 'exit 1' }) } },
    null,
    "  ✗ Claude Code isn't signed in\n      Fix: claude auth login",
  ],
  [
    'claude signed in only by a key in this shell',
    {
      env: { ANTHROPIC_API_KEY: 'sk-shell' },
      programs: { claude: without(CLAUDE, { 'auth status': '[ -n "$ANTHROPIC_API_KEY" ] || exit 1' }) },
    },
    null,
    "  ✗ Claude Code isn't signed in. ANTHROPIC_API_KEY is set in this shell, where the watcher doesn't see it\n" +
      '      Fix: claude auth login',
  ],
  [
    'no git identity',
    { programs: { git: without(GIT, { 'config --global user.email': 'exit 1' }) } },
    null,
    `  ✗ git has no name and email to commit with
      Fix: git config --global user.name "Your Name"
           git config --global user.email "you@example.com"`,
  ],
  [
    'lingering off',
    { programs: { loginctl: 'echo Linger=no' } },
    null,
    '  ✓ Service on\n…\n  ✗ The watcher would stop when you log out\n      Fix: sudo loginctl enable-linger watcher',
  ],
  [
    'a plugin missing',
    plugins([PLUGINS[0]]),
    null,
    "  ✓ Superpowers installed\n…\n  ✗ Matt's skills aren't installed\n      Fix: temper install",
  ],
  [
    'a plugin installed for one project only',
    plugins([{ ...PLUGINS[0], scope: 'project' }, PLUGINS[1]]),
    null,
    "  ✗ Superpowers isn't installed\n      Fix: temper install",
  ],
  [
    'a plugin switched off',
    plugins([{ ...PLUGINS[0], enabled: false }, PLUGINS[1]]),
    null,
    '  ✗ Superpowers is switched off\n      Fix: claude plugin enable superpowers@claude-plugins-official',
  ],
  [
    'a plugin that does not load',
    plugins([PLUGINS[0], { ...PLUGINS[1], errors: ['bad manifest\nmore'] }]),
    null,
    "  ✗ Matt's skills can't be loaded: bad manifest\n" +
      '      Fix: claude plugin update mattpocock-skills@claude-plugins-official',
  ],
  [
    'a service that would not come back after a reboot',
    {},
    (t) => void (t.state.enabled = false),
    "  ✗ The watcher won't come back after a reboot\n      Fix: temper start",
  ],
  [
    'a service that failed',
    {},
    (t) => void (t.state.active = 'failed'),
    "  ✗ The watcher is switched on but doesn't run (failed)\n      Fix: temper logs shows why; then temper start",
  ],
  [
    'a service that is switched on but not running',
    {},
    (t) => void (t.state.active = 'inactive'),
    "  ✗ The watcher is switched on but doesn't run (inactive)\n      Fix: temper logs shows why; then temper start",
  ],
  [
    'a service that keeps failing',
    {},
    (t) => {
      Object.assign(t.state, { active: 'activating', exit: '1' });
      const stopped = '2026-12-17T10:55:00.000Z watch: stopped — Kaneo rejected the token';
      writeFileSync(t.events, `2026-12-17T10:50:00.000Z watch: stopped — older\n${stopped}\n${EVENTS[0]}\n`);
    },
    '  ✗ The watcher keeps failing, and systemd keeps starting it again\n' +
      '      10:55  watch: stopped — Kaneo rejected the token\n      Fix: temper logs\n',
  ],
  [
    'a service that keeps failing without a word',
    {},
    (t) => void Object.assign(t.state, { active: 'activating', exit: '1' }),
    '  ✗ The watcher keeps failing, and systemd keeps starting it again\n      Fix: temper logs\n',
  ],
  [
    'systemd not answering',
    {},
    (t) => void (t.state.fail = 'Failed to connect to bus'),
    "  ✗ systemd can't say whether the watcher runs: Failed to connect to bus. Log in as watcher",
  ],
  [
    "a tool that is not on the service's PATH",
    {},
    (t) => writeFileSync(unitPath(t.home), '[Service]\nEnvironment="PATH=/nowhere/50%%:/no\\"where"\n'),
    "  ✗ The watcher can't find git, gh, npm, claude: its service looks in other folders than your shell\n" +
      '      Fix: temper install',
  ],
  [
    'a pause whose command is gone',
    {},
    (t) => {
      const file = statePaths(t.home).pause;
      writePause(t.home, 'update', () => NOON);
      writeFileSync(file, readFileSync(file, 'utf8').replace(/"pid":\d+/, '"pid":0'));
    },
    '  ✗ Paused by a temper update that no longer runs, so no card starts\n      Fix: temper resume',
  ],
  [
    'a key file others can read',
    {},
    (t) => chmodSync(t.key, 0o644),
    '  ✗ ~/.config/temper/kaneo is mode 0644, and anyone else on this machine could read the key. ' +
      'Run: chmod 600 ~/.config/temper/kaneo',
  ],
  [
    'a malformed key file',
    {},
    (t) => writeFileSync(t.key, 'url=https://kaneo.test\n'),
    '  ✗ ~/.config/temper/kaneo has no key= line.\n      Create it in a shell',
  ],
  ['a refused key', { kaneo: () => json({}, 401) }, null, '  ✗ Kaneo refused the key\n      Fix: temper rotate kaneo'],
  [
    'no Kaneo',
    { kaneo: () => new TypeError('fetch failed') },
    null,
    "  ✗ can't reach Kaneo at https://kaneo.test\n" +
      '      Fix: check that Kaneo is up, and the url in ~/.config/temper/kaneo',
  ],
  [
    'Kaneo failing',
    { kaneo: () => new Response('bad gateway', { status: 502 }) },
    null,
    '  ✗ Kaneo at https://kaneo.test has a problem: Kaneo answered 502 for GET /workspace',
  ],
  [
    "a url that isn't Kaneo's",
    { kaneo: () => new Response('<html>') },
    null,
    "  ✗ What answers at https://kaneo.test isn't Kaneo",
  ],
  [
    'no GitHub token',
    { programs: { gh: without(GH, { 'auth token --hostname github.com': 'echo no oauth token >&2; exit 1' }) } },
    null,
    '  ✗ gh holds no GitHub token\n      Fix: temper install',
  ],
  [
    'a GitHub token only in this shell',
    {
      env: { GH_TOKEN: 'shell-token' },
      programs: {
        gh: without(GH, { 'auth token --hostname github.com': '[ -n "$GH_TOKEN" ] && echo "$GH_TOKEN" || exit 1' }),
      },
    },
    null,
    "  ✗ gh holds no GitHub token. GH_TOKEN is set in this shell, where the watcher doesn't see it\n" +
      '      Fix: temper install',
  ],
  [
    'a refused GitHub token',
    { github: () => json({}, 401) },
    null,
    '  ✗ GitHub refused the token\n      Fix: temper rotate github',
  ],
  [
    'a repo without temper.md',
    { github: (path) => (path.includes('/contents/') ? json({}, 404) : undefined) },
    null,
    '  ✗ gatebolt/links: no .claude/temper.md on its default branch\n      Fix: run /temper:setup in that repo',
  ],
  [
    'a temper.md without its Board: line',
    {
      github: (path) =>
        path.includes('/contents/') ? new Response('- Board:\n- GitHub: gatebolt/links\n') : undefined,
    },
    null,
    '  ✗ gatebolt/links: .claude/temper.md has no Board: line on its default branch\n' +
      '      Fix: run /temper:setup in that repo',
  ],
  [
    'a temper.md that names another repo',
    { github: (path) => (path.includes('/contents/') ? setUp('gatebolt/old') : undefined) },
    null,
    "  ✗ gatebolt/links: the GitHub: line of .claude/temper.md doesn't name this repo\n" +
      '      Fix: run /temper:setup in that repo',
  ],
  [
    'a token without Actions',
    { github: (path) => (path.includes('/actions/') ? json({}, 403) : undefined) },
    null,
    "  ✗ gatebolt/links: the GitHub token can't read its Actions runs\n" +
      `      Fix: edit the token at ${TOKENS}: it needs ${PERMISSIONS}`,
  ],
];

describe('broken', { concurrency: true }, () => {
  for (const [name, options, change, expected] of BROKEN) {
    test(name, async () => {
      const t = await healthy(options);
      await change?.(t);
      const { code, text } = await status(t);
      for (const part of expected.split('\n…\n')) assert.ok(text.includes(part), `${part}\n--- not in ---\n${text}`);
      assert.equal(code, 1);
      assert.ok(text.includes('\nLast events\n'), text);
      assert.ok(!text.includes(KEY) && !text.includes(STORED_TOKEN) && !text.includes('shell-token'), text);
    });
  }
});

test('an unsupported Node is broken', async () => {
  const real = Object.getOwnPropertyDescriptor(process, 'version')!;
  const t = await healthy();
  Object.defineProperty(process, 'version', { ...real, value: 'v20.18.1' });
  try {
    const { code, text } = await status(t);
    assert.match(text, /✗ Node is 20\.18, and temper needs 22\.21\+ or 24\+\n {6}Fix: https:\/\/nodejs\.org/);
    assert.equal(code, 1);
  } finally {
    Object.defineProperty(process, 'version', real);
  }
});

test("npm's global folder must be writable", { skip: process.getuid?.() === 0 }, async () => {
  const prefix = mkdtempSync(join(tmpdir(), 'temper-prefix-'));
  mkdirSync(join(prefix, 'lib', 'node_modules'), { recursive: true });
  chmodSync(join(prefix, 'lib', 'node_modules'), 0o555);
  const t = await healthy({ programs: { npm: without(NPM, { 'prefix -g': `echo '${prefix}'` }) } });
  const { code, text } = await status(t);
  assert.ok(
    text.includes(
      `  ✗ You can't write to npm's global folder, ${prefix}, so temper can't be updated\n` +
        '      Fix: https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally',
    ),
    text,
  );
  assert.equal(code, 1);
});

test('a VM with nothing on it: everything broken is listed, and nothing crashes', async () => {
  const gone = Object.fromEntries(['npm', 'git', 'gh', 'claude', 'docker', 'systemctl'].map((name) => [name, GONE]));
  const t = fakeVm({ programs: gone });
  assert.equal(await main(['status'], t.vm), 1);
  const text = t.output();
  assert.match(text, new RegExp(`^temper ${VERSION.replaceAll('.', '\\.')} {3}not installed\n`));
  assert.match(text, /✗ No watcher is installed on this VM\n {6}Fix: temper install/);
  assert.match(
    text,
    /✗ temper needs the Kaneo key file ~\/\.config\/temper\/kaneo, and it is missing\.\n {6}Create it/,
  );
  assert.match(text, /\nNow\n {2}no report from the watcher yet\n\nLast events\n {2}none yet$/);
});

const WARNINGS: [string, Options, RegExp][] = [
  [
    'GitHub out of reach',
    { github: () => new TypeError('fetch failed') },
    /! can't tell whether the GitHub token works: can't reach GitHub\n/,
  ],
  [
    'GitHub failing for one repo',
    { github: (path) => (path === '/repos/gatebolt/links' ? json({}, 502) : undefined) },
    /✓ GitHub token works \(read .*\)\n {2}! gatebolt\/links: can't tell whether the GitHub token can read it: GitHub answered 502\n/,
  ],
  [
    'the rate limit reached',
    {
      github: (path) =>
        path === '/repos/gatebolt/links' ? json({}, 403, { 'x-ratelimit-remaining': '0' }) : undefined,
    },
    /! gatebolt\/links: can't tell whether the GitHub token can read it: GitHub's rate limit is reached\n/,
  ],
  [
    'a secondary rate limit',
    { github: (path) => (path === '/repos/gatebolt/links' ? json({}, 403, { 'retry-after': '60' }) : undefined) },
    /! gatebolt\/links: can't tell .*: GitHub's rate limit is reached\n/,
  ],
  [
    'Kaneo limiting requests',
    { kaneo: () => json({}, 429, { 'retry-after': '60' }) },
    /! can't tell whether the Kaneo key works: Kaneo is limiting requests\n/,
  ],
  [
    'a token about to expire',
    {
      github: (path) =>
        path === '/user'
          ? json({}, 200, { 'github-authentication-token-expiration': '2026-12-30 12:00:00 UTC' })
          : undefined,
    },
    /✓ GitHub token works \(read .*\)\n {2}! The GitHub token expires on 2026-12-30, in 13 days\n {6}Fix: temper rotate github\n/,
  ],
];

describe('only a warning', { concurrency: true }, () => {
  for (const [name, options, expected] of WARNINGS) {
    test(name, async () => {
      const { code, text } = await status(await healthy(options));
      assert.match(text, expected);
      assert.doesNotMatch(text, /✗/);
      assert.equal(code, 0);
    });
  }
});

test('the expiry is told from 14 days before', async () => {
  const at = async (ms: number) => {
    const expires = new Date(NOON + ms).toISOString().replace('T', ' ').replace('.000Z', ' UTC');
    const t = await healthy({
      github: (path) =>
        path === '/user' ? json({}, 200, { 'github-authentication-token-expiration': expires }) : undefined,
    });
    return (await status(t)).text;
  };
  assert.match(await at(14 * DAY), /expires on 2026-12-31, in 14 days/);
  assert.doesNotMatch(await at(14 * DAY + 60_000), /expires on/);
  assert.match(await at(DAY), /in 1 day\n/);
  assert.match(await at(60_000), /in less than a day\n/);
});

test('the stored GitHub token is the one tested, and one in the shell is named', async () => {
  const t = await healthy({ env: { GITHUB_TOKEN: 'shell-token' } });
  const { code, text } = await status(t);
  assert.match(
    text,
    /✓ GitHub token works \(read .*\)\. GITHUB_TOKEN is set in this shell, where gh uses it in place of the stored one; the watcher doesn't see it\n/,
  );
  assert.equal(code, 0);
  const github = t.asked.filter((a) => a.url.startsWith('https://api.github.com'));
  assert.deepEqual([...new Set(github.map((a) => a.token))], [`Bearer ${STORED_TOKEN}`]);
});

test('without a list of repos the token itself is still tested', async () => {
  const { text } = await status(await healthy({ kaneo: () => json({}, 500) }));
  assert.match(text, /✓ GitHub token works \(read .*\)\. The linked repos weren't checked: Kaneo couldn't be read\n/);
});

test('a repo linked to two boards is checked once, whatever its case', async () => {
  const t = await healthy({ repos: ['gatebolt/links', 'Gatebolt/Links'] });
  assert.equal((await status(t)).code, 0);
  assert.equal(t.asked.filter((a) => a.url.endsWith('/contents/.claude/temper.md')).length, 1);
});

test('a key and a token given by the caller are the ones tested', async () => {
  const net = web();
  const t = fakeVm({ fetch: net.fetch, programs: { gh: GONE } });
  const kaneo = await kaneoCheck(t.vm, { url: 'https://kaneo.test', key: 'new-key' });
  assert.deepEqual([kaneo.result, kaneo.projects?.map((p) => p.github)], ['ok', ['gatebolt/links']]);
  const checks = await githubChecks(t.vm, kaneo.projects, 'new-token');
  assert.deepEqual(
    checks.map((c) => [c.name, c.result]),
    [
      ['github', 'ok'],
      ['repo gatebolt/links', 'ok'],
    ],
  );
  assert.deepEqual([...new Set(net.asked.map((a) => a.token))], ['Bearer new-key', 'Bearer new-token']);
  assert.deepEqual(t.vm.secrets, ['new-key', 'new-token']);
});

test('a token or key that can not be sent is refused, not a network failure', async () => {
  const t = fakeVm({ fetch: web().fetch });
  assert.match((await kaneoCheck(t.vm, { url: 'https://kaneo.test', key: 'a\nb' })).found, /refused the key/);
  assert.match((await githubChecks(t.vm, [], 'tøken'))[0].found, /refused the token/);
});

test('paused, by the user and by a command at work', async () => {
  const t = await healthy();
  writePause(t.home, 'user', () => NOON - 60_000);
  const { code, text } = await status(t);
  assert.equal(text.split('\n')[0], `temper ${VERSION}   paused since 11:59`);
  assert.equal(code, 0);
  assert.match(text, /Building: {2}LINK-20/);
});

test('stopped on purpose: only a warning, and what the watcher last reported is not passed off as now', async () => {
  const t = await healthy();
  t.state.active = 'inactive';
  t.state.enabled = false;
  const { code, text } = await status(t);
  assert.equal(text.split('\n')[0], `temper ${VERSION}   stopped`);
  assert.match(text, /! The watcher is stopped\n {6}Fix: temper start\n/);
  assert.doesNotMatch(text, /reboot/);
  assert.equal(
    nowOf(text),
    `Now, as the watcher last reported at 11:59
  Building:  nothing; LINK-20 is picked up again after temper start
  Next:      LINK-21, LINK-22
  Open PRs:  LINK-16, waiting for your review
  Blocked:   LINK-18`,
  );
  assert.equal(code, 0);
  writePause(t.home, 'user', () => NOON);
  t.vm.out('--');
  await main(['status'], t.vm);
  assert.ok(t.output().includes(`--\ntemper ${VERSION}   stopped, and paused since 12:00\n`));
});

test('restarting after a version change is only a warning', async () => {
  const t = await healthy();
  Object.assign(t.state, { active: 'activating', exit: '75' });
  const { code, text } = await status(t);
  assert.match(text, /! The watcher is restarting, on the version that was just installed\n/);
  assert.doesNotMatch(text, /✗/);
  assert.equal(code, 0);
});

test('both versions when the watcher runs another one', async () => {
  const t = await healthy();
  t.report({ ...REPORT, version: '0.16.9' });
  const { code, text } = await status(t);
  assert.equal(text.split('\n')[0], `temper ${VERSION} installed, 0.16.9 in use   running since 09:12`);
  assert.ok(
    text.includes(`  ! The watcher still runs 0.16.9, and ${VERSION} is installed\n      Fix: temper update`),
    text,
  );
  assert.equal(code, 0);
});

test('a report from before 0.17.0 has no version, start time or paused list', async () => {
  const t = await healthy();
  t.report({ current: { ticket: 'LINK-20' }, queue: [] });
  const { text } = await status(t);
  assert.match(text, new RegExp(`! The watcher still runs an older version, and ${VERSION} is installed`));
  assert.equal(nowOf(text), 'Now\n  Building:  LINK-20\n  Next:      nothing\n  Open PRs:  none\n  Blocked:   none');
});

test('no report and one cut short both say so', async () => {
  for (const content of [null, '{"current": {"tick', 'null', '[]']) {
    const t = await healthy();
    const file = statePaths(t.home).status;
    if (content === null) rmSync(file);
    else writeFileSync(file, content);
    const { code, text } = await status(t);
    assert.equal(nowOf(text), 'Now\n  no report from the watcher yet');
    assert.equal(code, 0);
  }
});

test('what is open, in plain words', async () => {
  const t = await healthy();
  const pr = (ticket: string | null, phase: string) => ({ ticket, url: 'https://github.com/a/b/pull/3', phase });
  t.report({
    ...REPORT,
    current: { ticket: 'LINK-20', phase: 'land', startedAt: '2026-12-17T10:30:00.000Z' },
    prs: [pr('LINK-1', 'ci'), pr('LINK-2', 'fixing'), pr('LINK-3', 'blocked'), pr(null, 'review')],
    blocked: [],
    paused: ['LINK-9'],
  });
  assert.equal(
    nowOf((await status(t)).text),
    `Now
  Building:  LINK-20 (opening its pull request), 1 h 30 min
  Next:      LINK-21, LINK-22
  Open PRs:  LINK-1, waiting for CI
             LINK-2, being fixed
             LINK-3, needs you: its card is Blocked
             https://github.com/a/b/pull/3, waiting for your review
  Blocked:   none
  Paused:    LINK-9`,
  );
});

test('the last ten events, newest first, without control characters', async () => {
  const t = await healthy();
  const many = Array.from({ length: 3000 }, (_, n) => `2026-12-16T09:00:00.000Z LINK-1 build: line ${n} \x1b[2J…`);
  writeFileSync(t.events, `${many.join('\n')}\n${EVENTS.join('\n')}\n`);
  const lines = (await status(t)).text.split('Last events\n')[1].split('\n');
  assert.equal(lines.length, 10);
  assert.equal(lines[0], '  10:41  LINK-20 build: task 2/4 — add the export route');
  assert.equal(lines[2], '  2026-12-16 09:00  LINK-1 build: line 2999 [2J…');
});

test('requests that never answer end it in 18 seconds', async () => {
  const t = await healthy({ kaneo: () => 'never', github: () => 'never' });
  const until = async (ready: () => boolean) => {
    while (!ready()) await new Promise((resolve) => setImmediate(resolve));
  };
  const github = () => t.asked.some((a) => a.url.startsWith('https://api.github.com'));
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let code: number | undefined;
    const done = main(['status'], t.vm).then((c) => void (code = c));
    await until(() => t.asked.length > 0);
    // The other checks' programs end by themselves.
    await until(() => t.calls('docker').length > 0 && t.calls('claude').length === 3);
    mock.timers.tick(8000);
    await until(github);
    mock.timers.tick(10_000);
    await done;
    assert.equal(code, 1);
  } finally {
    mock.timers.reset();
  }
  assert.match(t.output(), /✗ can't reach Kaneo at https:\/\/kaneo\.test: no answer in 8 s\n/);
  assert.match(t.output(), /! can't tell whether the GitHub token works: GitHub gave no answer in 10 s\n/);
});

test('programs that never answer are cut off, and each says so', async () => {
  const hang = 'exec /bin/sleep 60';
  const names = ['npm', 'git', 'gh', 'claude', 'docker', 'loginctl', 'systemctl'];
  const t = await healthy();
  for (const name of names) {
    rmSync(join(t.vm.env.PATH!, name));
    writeFileSync(join(t.vm.env.PATH!, name), `#!/bin/sh\n${hang}\n`, { mode: 0o755 });
  }
  const limits: (number | undefined)[] = [];
  t.vm.run = (cmd, args, options) => {
    limits.push(options?.timeoutMs);
    return t.run(cmd, args, { ...options, timeoutMs: 200 });
  };
  const { code, text } = await status(t);
  assert.equal(code, 1);
  assert.ok(
    limits.every((ms) => ms !== undefined && ms <= 8000),
    String(limits),
  );
  assert.match(text, /✗ systemd can't say whether the watcher runs: systemctl gave no answer/);
  assert.match(text, /! can't tell whether the watcher stays on when you log out: loginctl gave no answer/);
  assert.match(text, /! can't read the GitHub token: gh gave no answer/);
});

test('Ctrl-C ends it without a report', async () => {
  const t = await healthy({ kaneo: () => 'never' });
  const done = main(['status'], t.vm);
  t.cancel();
  assert.equal(await done, 130);
  assert.equal(t.output(), 'Cancelled.');
});

test('it writes nothing, asks nothing, and prints no secret', async () => {
  const t = await healthy({ env: { GH_TOKEN: 'shell-token' } });
  writeFileSync(t.events, `2026-12-17T10:38:00.000Z watch: note — ${KEY} ${STORED_TOKEN}\n`);
  const tree = () =>
    (readdirSync(t.home, { recursive: true }) as string[]).sort().map((name) => {
      const { mtimeMs, size, mode } = statSync(join(t.home, name));
      return [name, mtimeMs, size, mode];
    });
  const before = tree();
  const { text } = await status(t);
  assert.deepEqual(tree(), before);
  assert.match(text, /watch: note — \*\*\* \*\*\*/);
  for (const secret of [KEY, STORED_TOKEN, 'shell-token']) assert.ok(!text.includes(secret));
  for (const name of ['gh', 'claude', 'git', 'npm', 'systemctl']) {
    assert.ok(t.calls(name).every((c) => !c.args.join(' ').includes('token=') && c.input === ''));
  }
});

test('it takes no arguments', async () => {
  const t = await healthy();
  assert.equal(await main(['status', '--json'], t.vm), 2);
});
