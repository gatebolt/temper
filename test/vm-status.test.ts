import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { describe, mock, test } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { githubChecks, kaneoCheck, repoAccess, toolChecks } from '../lib/vm/checks.ts';
import { main } from '../lib/vm/main.ts';
import { writePause } from '../lib/vm/pause.ts';
import { enable, incompleteFile, writeTimer, writeUnit } from '../lib/vm/service.ts';
import { writeWatchKey } from '../lib/vm/watch-file.ts';
import { Cancelled } from '../lib/vm/terminal.ts';
import {
  CLAUDE,
  GH,
  GIT,
  GONE,
  IN_KEYRING,
  MARKETPLACES,
  NOON,
  NPM,
  PLUGINS,
  ROOT,
  STORED_TOKEN,
  fakeVm,
  installed,
  knows,
  putPrograms,
} from './helpers/fake-vm.ts';
import { BOT, SESSION, SIGN_IN, json, refusal, repoBody, saveBot, setUp, web } from './helpers/fake-web.ts';
import type { Route, Space } from './helpers/fake-web.ts';
import { holdLock, temperProcess } from './helpers/temper-process.ts';
import { tempDir } from './helpers/temp-dir.ts';

const { waitFor } = await import(new URL('./helpers/wait-for.mjs', import.meta.url).href);
process.env.TZ = 'UTC';

const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const NODE = process.versions.node.split('.').slice(0, 2).join('.');
const { password: PASSWORD, email: EMAIL } = BOT;
const KANEO_OK = `Kaneo reachable, acting as AI Snr Dev (${EMAIL})`;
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
  actingAs: { name: 'AI Snr Dev', email: BOT.email },
  skipped: [] as { name: string; reason: string }[],
};
const EVENTS = [
  '2026-12-17T10:38:00.000Z LINK-20 build: task 1/4 — passed review',
  '2026-12-17T10:41:00.000Z LINK-20 build: task 2/4 — add the export route',
];

type Options = Parameters<typeof fakeVm>[0] & Parameters<typeof web>[0];

// A VM with everything in order and a card being built.
async function healthy({ repos, spaces, kaneo, github, wrong, ...options }: Options = {}) {
  const net = web({ repos, spaces, kaneo, github, wrong });
  const t = fakeVm({ fetch: net.fetch, ...options });
  await writeUnit(t.vm, join(t.vm.env.PATH!, 'claude'));
  await enable(t.vm);
  await writeTimer(t.vm);
  installed(t.home);
  const bot = saveBot(t.home);
  t.report(REPORT);
  writeFileSync(statePaths(t.home).events, `${EVENTS.join('\n')}\n`);
  return { ...t, bot, asked: net.asked, open: net.open, events: statePaths(t.home).events };
}

const without = <T extends object>(calls: T, changes: Partial<Record<keyof T, string>>) =>
  knows({ ...calls, ...changes } as Record<string, string>);
const plugins = (list: object[]) => ({
  programs: { claude: without(CLAUDE, { 'plugin list --json': `printf '%s' '${JSON.stringify(list)}'` }) },
});
const marketplaces = (list: object[]) => ({
  programs: { claude: without(CLAUDE, { 'plugin marketplace list --json': `printf '%s' '${JSON.stringify(list)}'` }) },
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
Auto-update: on — hasn't run yet; next run tomorrow 03:22
Limits: stall 15 min, cost off, context 200,000 tokens — temper limits changes them

Checks
  ✓ Node ${NODE}, git 2.43, gh 2.107, Claude Code 2.1.351 (signed in)
  ✓ Superpowers, Matt's skills, Plain English, and Avoid AI writing installed
  ✓ Service on, and stays on after you log out
  ✓ ${KANEO_OK}
  ✓ Builds from: all boards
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

const ran = (t: Awaited<ReturnType<typeof healthy>>, outcome: object) =>
  writeFileSync(statePaths(t.home).autoUpdate, JSON.stringify({ at: '2026-12-17T03:41:00.000Z', ...outcome }));
const autoUpdateLine = async (t: Awaited<ReturnType<typeof healthy>>) =>
  (await status(t)).text.split('\n').find((line) => line.startsWith('Auto-update:'));
const NEXT = 'next run tomorrow 03:22';

describe('the Limits line', { concurrency: 4 }, () => {
  const limitsLine = async (t: Awaited<ReturnType<typeof healthy>>) =>
    (await status(t)).text.split('\n').find((line) => line.startsWith('Limits:'));

  test('status shows the stall time in use when nothing is set', async () => {
    assert.equal(
      await limitsLine(await healthy()),
      'Limits: stall 15 min, cost off, context 200,000 tokens — temper limits changes them',
    );
  });

  test('status shows the values when set', async () => {
    const t = await healthy();
    writeWatchKey(t.home, 'stallMinutes', 30);
    writeWatchKey(t.home, 'cardCostLimitUsd', 40);
    writeWatchKey(t.home, 'contextTokens', 150_000);
    const limits = 'stall 30 min, cost $40.00, context 150,000 tokens';
    assert.equal(await limitsLine(t), `Limits: ${limits} — temper limits changes them`);
  });

  test('status shows a stall time shorter than the default as it is', async () => {
    const t = await healthy();
    writeWatchKey(t.home, 'stallMinutes', 5);
    assert.equal(
      await limitsLine(t),
      'Limits: stall 5 min, cost off, context 200,000 tokens — temper limits changes them',
    );
  });

  test("status says unknown when watch.json can't be read", async () => {
    const t = await healthy();
    writeFileSync(join(t.home, '.config', 'temper', 'watch.json'), '{ nope');
    assert.equal(await limitsLine(t), "Limits: unknown — ~/.config/temper/watch.json can't be read");
  });
});

describe('the Auto-update line', { concurrency: 4 }, () => {
  test('status shows the last update and the next run', async () => {
    const t = await healthy();
    ran(t, { result: 'updated', from: '0.19.0', to: '0.20.0' });
    assert.equal(await autoUpdateLine(t), `Auto-update: on — last ran 03:41, updated 0.19.0 → 0.20.0; ${NEXT}`);
  });

  test('status shows newest', async () => {
    const t = await healthy();
    ran(t, { result: 'newest', to: '0.20.0' });
    assert.equal(await autoUpdateLine(t), `Auto-update: on — last ran 03:41, 0.20.0 is the newest; ${NEXT}`);
  });

  test('status shows skipped', async () => {
    const t = await healthy();
    ran(t, { result: 'skipped', to: '1.0.0' });
    assert.equal(
      await autoUpdateLine(t),
      `Auto-update: on — last ran 03:41, skipped 1.0.0: run temper update; ${NEXT}`,
    );
  });

  test('status shows the installed version as newest once a skipped one is installed by hand', async () => {
    const t = await healthy();
    ran(t, { result: 'skipped', to: '0.0.1' });
    assert.equal(await autoUpdateLine(t), `Auto-update: on — last ran 03:41, ${VERSION} is the newest; ${NEXT}`);
  });

  test('status shows failed with why', async () => {
    const t = await healthy();
    ran(t, { result: 'failed', why: 'npm could not be reached' });
    assert.equal(
      await autoUpdateLine(t),
      `Auto-update: on — last ran 03:41, failed: npm could not be reached; ${NEXT}`,
    );
  });

  test("status says it hasn't run yet", async () => {
    assert.equal(await autoUpdateLine(await healthy()), `Auto-update: on — hasn't run yet; ${NEXT}`);
  });

  test('status leaves the next run out when systemd names none', async () => {
    const t = await healthy();
    t.state.next = '';
    assert.equal(await autoUpdateLine(t), "Auto-update: on — hasn't run yet");
  });

  test('status says it is off', async () => {
    const t = await healthy();
    writeWatchKey(t.home, 'autoUpdate', 'off');
    ran(t, { result: 'newest', to: '0.20.0' });
    assert.equal(await autoUpdateLine(t), 'Auto-update: off — temper auto-update on switches it on');
  });

  test("status says unknown when watch.json can't be read", async () => {
    const t = await healthy();
    writeFileSync(join(t.home, '.config', 'temper', 'watch.json'), '{ nope');
    assert.equal(await autoUpdateLine(t), "Auto-update: unknown — ~/.config/temper/watch.json can't be read");
  });

  test('status warns when on and the timer is missing', async () => {
    const t = await healthy();
    t.state.timer = 'disabled';
    const { code, text } = await status(t);
    assert.match(text, /! Auto-update is on, but its timer isn't set up\n {6}Fix: temper auto-update on\n/);
    assert.equal(code, 0);
  });

  test('no warning with no watcher installed', async () => {
    const t = fakeVm();
    const code = await main(['status'], t.vm);
    assert.doesNotMatch(t.output(), /Auto-update is on/);
    assert.equal(typeof code, 'number');
  });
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
  ✓ Superpowers, Matt's skills, Plain English, and Avoid AI writing installed
  ✓ Service on, and stays on after you log out
  ✓ ${KANEO_OK}
  ✓ Builds from: all boards
  ✓ ${GITHUB_OK}
  ✗ gatebolt/new-app: the GitHub token can't read this repo
      Fix: add it to the token at ${TOKENS}, with ${PERMISSIONS}
  ! Docker isn't installed. Only needed for repos whose tests use it.`,
  );
});

describe('the settings check', () => {
  const settings = (t: Awaited<ReturnType<typeof healthy>>, text: string) =>
    writeFileSync(join(t.home, '.config', 'temper', 'watch.json'), text);

  test('a bad watch key is fixed with temper boards', async () => {
    const t = await healthy();
    settings(t, '{"watch": []}');
    const { code, text } = await status(t);
    assert.ok(
      checksOf(text).includes(
        '  ✗ ~/.config/temper/watch.json: watch must list at least one entry\n      Fix: correct the watch list with temper boards',
      ),
      text,
    );
    assert.equal(code, 1);
  });

  test('another bad value is fixed in watch.json', async () => {
    const t = await healthy();
    settings(t, '{"stallMinutes": "abc"}');
    const { code, text } = await status(t);
    assert.match(
      checksOf(text),
      /\n {2}✗ ~\/\.config\/temper\/watch\.json: [^\n]*\n {6}Fix: correct ~\/\.config\/temper\/watch\.json$/,
    );
    assert.equal(code, 1);
  });

  test('an unknown key is the broken settings check', async () => {
    const t = await healthy();
    settings(t, '{ "sandbox": "off" }');
    const { code, text } = await status(t);
    assert.match(checksOf(text), /✗ ~\/\.config\/temper\/watch\.json: sandbox isn't a setting temper knows/);
    assert.match(checksOf(text), /\n {6}Fix: correct ~\/\.config\/temper\/watch\.json$/);
    assert.equal(code, 1);
  });

  test('a watch.json that reads gives no settings check', async () => {
    const t = await healthy();
    settings(t, '{"cardCostLimitUsd": 40}');
    const { code, text } = await status(t);
    assert.doesNotMatch(checksOf(text), /watch\.json/);
    assert.equal(code, 0, text);
  });
});

const TWO: Space[] = [
  {
    id: 'ws1',
    name: 'GateBolt',
    projects: [
      { id: 'p1', name: 'Links', slug: 'TEMPER', description: 'GitHub: gatebolt/links' },
      { id: 'p2', name: 'Site', slug: 'SITE', description: 'GitHub: gatebolt/site' },
    ],
  },
];

async function watching(watch: string[] | null, options: Options = {}) {
  const t = await healthy({ spaces: TWO, repos: ['gatebolt/links', 'gatebolt/site'], ...options });
  const file = join(t.home, '.config', 'temper', 'watch.json');
  mkdirSync(dirname(file), { recursive: true });
  if (watch) writeFileSync(file, JSON.stringify({ watch }));
  return t;
}

test('status says what the watcher builds from', async () => {
  assert.match((await status(await watching(null))).text, /\n {2}✓ Builds from: all boards\n/);
  const { text } = await status(await watching(['GateBolt/TEMPER']));
  assert.match(text, /\n {2}✓ Builds from: GateBolt\/TEMPER\n/);
});

test('status says what the watcher builds from when Kaneo cannot be read', async () => {
  const kaneo = (path: string) => (path === SIGN_IN ? refusal(429, 'RATE_LIMITED') : undefined);
  const { text } = await status(await watching(['GateBolt/TEMPER'], { kaneo }));
  assert.match(text, /\n {2}✓ Builds from: GateBolt\/TEMPER\n/);
});

test('status checks GitHub only for watched boards', async () => {
  const t = await watching(['GateBolt/TEMPER']);
  const { text } = await status(t);
  const repos = t.asked.filter((a) => a.url.startsWith('https://api.github.com/repos/'));
  assert.ok(repos.length > 0);
  assert.ok(
    repos.every((a) => a.url.includes('/repos/gatebolt/links')),
    repos.map((a) => a.url).join('\n'),
  );
  assert.doesNotMatch(text, /gatebolt\/site/);
});

test('a bad entry is a broken check in status', async () => {
  const { code, text } = await status(await watching(['GateBolt/NOPE']));
  assert.equal(code, 1);
  assert.match(text, /✗ GateBolt\/NOPE: no board NOPE in GateBolt\n {6}Fix: correct the watch list with temper boards/);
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
    'an old claude',
    { programs: { claude: without(CLAUDE, { '--version': "echo '2.1.323 (Claude Code)'" }) } },
    null,
    '  ✗ Claude Code is 2.1.323, and temper needs 2.1.324 or newer\n      Fix: claude update',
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
    "  ✗ Claude Code isn't signed in. ANTHROPIC_API_KEY is set in this shell, but temper reads the sign-in " +
      'Claude Code has stored, not that variable\n' +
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
    'a pinned plugin whose marketplace is gone',
    marketplaces([MARKETPLACES[0], MARKETPLACES[2]]),
    null,
    "  ✗ Plain English's marketplace OpenHands/extensions isn't added\n      Fix: temper install",
  ],
  [
    'a pinned plugin from its marketplace at another commit',
    marketplaces([MARKETPLACES[0], { ...MARKETPLACES[1], ref: 'b'.repeat(40) }, MARKETPLACES[2]]),
    null,
    "  ✗ Plain English isn't at the commit temper pins (a98e22f)\n" +
      '      Fix: claude plugin marketplace remove openhands-extensions\n' +
      '           temper install',
  ],
  [
    'a pinned plugin from its marketplace with no pin',
    marketplaces([MARKETPLACES[0], MARKETPLACES[1], { ...MARKETPLACES[2], ref: undefined }]),
    null,
    "  ✗ Avoid AI writing isn't at the commit temper pins (9b7e23a)\n" +
      '      Fix: claude plugin marketplace remove claude-code-workflows\n' +
      '           temper install',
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
    (t) => installed(t.home, '/nowhere/50%%:/no\\"where'),
    "  ✗ The watcher can't find gh: its service looks in other folders than your shell\n      Fix: temper install",
  ],
  [
    'an unparsable gh version',
    { programs: { gh: without(GH, { '--version': 'echo gh, built from source' }) } },
    null,
    '  ✗ gh is an unknown version, and temper needs 2.50 or newer\n      Fix: https://github.com/cli',
  ],
  [
    'an archived repo',
    {
      github: (path) =>
        path === '/repos/gatebolt/links' ? json(repoBody('gatebolt/links', { archived: true })) : undefined,
    },
    null,
    '  ✗ gatebolt/links is archived on GitHub, so nothing can be pushed to it\n' +
      '      Fix: unarchive it at https://github.com/gatebolt/links/settings',
  ],
  [
    'a token without Pull requests',
    { github: (path) => (path.includes('/pulls') ? json({}, 403) : undefined) },
    null,
    `  ✗ gatebolt/links: the GitHub token can't read its pull requests\n      Fix: edit the token at ${TOKENS}`,
  ],
  [
    'a token without Contents',
    { github: (path) => (path.includes('/contents/') ? json({}, 403) : undefined) },
    null,
    `  ✗ gatebolt/links: the GitHub token can't read its files\n      Fix: edit the token at ${TOKENS}`,
  ],
  [
    "a board's GitHub: line that names no repo",
    { repos: ['gatebolt/links/../../user'] },
    null,
    `  ✗ The GitHub: line of the Kaneo project gatebolt/links/../../user isn't owner/repo: gatebolt/links/../../user
      Fix: correct the GitHub: line in the project's description in Kaneo`,
  ],
  [
    'a pause whose command is gone',
    {},
    (t) => {
      const file = statePaths(t.home).pause;
      writePause(t.home, 'update', () => NOON);
      writeFileSync(file, readFileSync(file, 'utf8').replace(/"pid":\d+/, '"pid":0'));
    },
    '  ✗ Paused by a temper update that no longer runs, so no card starts\n      Fix: temper update',
  ],
  [
    'a gh sign-in in a keyring',
    { programs: { gh: without(GH, { 'auth status --hostname github.com': IN_KEYRING }) } },
    null,
    "  ✗ gh keeps its sign-in as watcher in a keyring, which the watcher's service can't rely on\n" +
      '      Fix: gh auth logout, then run temper install again and give the watcher a token of its own',
  ],
  [
    'the pause of an install that is gone',
    {},
    (t) => {
      mkdirSync(dirname(statePaths(t.home).pause), { recursive: true });
      writeFileSync(
        statePaths(t.home).pause,
        JSON.stringify({ since: '2026-12-17T12:00:00.000Z', by: 'install', pid: 0 }),
      );
    },
    '  ✗ Paused by a temper install that no longer runs, so no card starts\n      Fix: temper install',
  ],
  [
    'a sign-in file others can read',
    {},
    (t) => chmodSync(t.bot, 0o644),
    '  ✗ ~/.config/temper/kaneo-bot is mode 0644, and anyone else on this machine could read it. ' +
      'Run: chmod 600 ~/.config/temper/kaneo-bot\n',
  ],
  [
    'a malformed sign-in file',
    {},
    (t) => writeFileSync(t.bot, 'url=https://kaneo.test\nemail=a@b.test\n'),
    '  ✗ ~/.config/temper/kaneo-bot has no password= line.\n      Fix: temper install\n',
  ],
  [
    'a refused password',
    { wrong: [PASSWORD] },
    null,
    `  ✗ Kaneo refused the sign-in as ${EMAIL}: the email or the password is wrong\n` +
      '      Fix: temper rotate kaneo, or temper install if it is the email',
  ],
  [
    'an email that is not verified',
    { kaneo: (path) => (path === SIGN_IN ? refusal(403, 'EMAIL_NOT_VERIFIED') : undefined) },
    null,
    `  ✗ ${EMAIL} isn't marked verified in Kaneo, so Kaneo won't sign it in\n` +
      "      Fix: mark it verified in Kaneo's admin panel",
  ],
  [
    'an address that Kaneo does not trust',
    { kaneo: (path) => (path === SIGN_IN ? refusal(403, 'INVALID_ORIGIN') : undefined) },
    null,
    "  ✗ Kaneo doesn't trust the address https://kaneo.test\n" +
      '      Fix: in temper install, give the address Kaneo is set up with (its KANEO_CLIENT_URL or KANEO_API_URL)',
  ],
  [
    'boards that the watcher skips',
    {},
    (t) =>
      t.report({
        ...REPORT,
        skipped: [
          { name: 'LINK (gatebolt/links)', reason: 'AI Snr Dev has extra right task:delete' },
          { name: 'OPS (gatebolt/ops)', reason: "AI Snr Dev isn't a member: run /temper:setup" },
        ],
      }),
    `  ✗ The watcher skips LINK (gatebolt/links): AI Snr Dev has extra right task:delete
      Fix: run /temper:setup in one repo of that workspace
  ✗ The watcher skips OPS (gatebolt/ops): AI Snr Dev isn't a member: run /temper:setup
      Fix: run /temper:setup in one repo of that workspace
`,
  ],
  [
    'no Kaneo',
    { kaneo: () => new TypeError('fetch failed') },
    null,
    "  ✗ can't reach Kaneo at https://kaneo.test\n" +
      '      Fix: check that Kaneo is up, and the url in ~/.config/temper/kaneo-bot',
  ],
  [
    'Kaneo failing',
    { kaneo: () => new Response('bad gateway', { status: 502 }) },
    null,
    '  ✗ Kaneo at https://kaneo.test has a problem: Kaneo answered 502',
  ],
  [
    'Kaneo failing once signed in',
    { kaneo: (path) => (path === '/api/workspace' ? new Response('bad gateway', { status: 502 }) : undefined) },
    null,
    '  ✗ Kaneo at https://kaneo.test has a problem: Kaneo answered 502 for GET /workspace',
  ],
  [
    "another site's 404",
    { kaneo: () => new Response('<html>', { status: 404 }) },
    null,
    "  ✗ What answers at https://kaneo.test isn't Kaneo",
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
    '  ✗ gh holds no GitHub token. GH_TOKEN is set in this shell, but temper reads the token gh has stored, ' +
      'not that variable\n' +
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

describe('broken', { concurrency: 4 }, () => {
  for (const [name, options, change, expected] of BROKEN) {
    test(name, async () => {
      const t = await healthy(options);
      await change?.(t);
      const { code, text } = await status(t);
      for (const part of expected.split('\n…\n')) assert.ok(text.includes(part), `${part}\n--- not in ---\n${text}`);
      assert.equal(code, 1);
      assert.ok(text.includes('\nLast events\n'), text);
      assert.ok(
        !text.includes(PASSWORD) &&
          !text.includes(SESSION) &&
          !text.includes(STORED_TOKEN) &&
          !text.includes('shell-token'),
        text,
      );
    });
  }
});

test('an unsupported Node is broken', async () => {
  const real = Object.getOwnPropertyDescriptor(process, 'version')!;
  const t = await healthy();
  Object.defineProperty(process, 'version', { ...real, value: 'v20.18.1' });
  try {
    const { code, text } = await status(t);
    assert.match(text, /✗ Node is 20\.18, and temper needs 26\+\n {6}Fix: https:\/\/nodejs\.org/);
    assert.equal(code, 1);
  } finally {
    Object.defineProperty(process, 'version', real);
  }
});

test("npm's global folder must be writable", { skip: process.getuid?.() === 0 }, async () => {
  const prefix = tempDir('temper-prefix-');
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
    /✗ temper needs the Kaneo file ~\/\.config\/temper\/kaneo-bot, and it is missing\.\n {6}Fix: temper install\n/,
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
    'a secondary rate limit told only in words',
    {
      github: (path) =>
        path === '/repos/gatebolt/links'
          ? json({ message: 'You have exceeded a secondary rate limit.' }, 403)
          : undefined,
    },
    /! gatebolt\/links: can't tell .*: GitHub's rate limit is reached\n/,
  ],
  [
    'Kaneo limiting requests',
    { kaneo: (path) => (path === '/api/workspace' ? json({}, 429, { 'retry-after': '60' }) : undefined) },
    /! can't tell whether Kaneo works: it is limiting requests\n/,
  ],
  [
    'Kaneo limiting sign-ins',
    { kaneo: (path) => (path === SIGN_IN ? refusal(429, 'RATE_LIMITED') : undefined) },
    /! can't tell whether AI Snr Dev can sign in: Kaneo is limiting sign-ins\n {6}Fix: try again in 10 seconds\n/,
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

describe('only a warning', { concurrency: 4 }, () => {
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
    /✓ GitHub token works \(read .*\)\. GITHUB_TOKEN is set in this shell, where gh uses it in place of the stored one; temper reads the stored one\n/,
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

test('a sign-in and a token given by the caller are the ones tested', async () => {
  const net = web();
  const t = fakeVm({ fetch: net.fetch, programs: { gh: GONE } });
  const kaneo = await kaneoCheck(t.vm, BOT);
  assert.deepEqual([kaneo.result, kaneo.projects?.map((p) => p.github)], ['ok', ['gatebolt/links']]);
  const checks = await githubChecks(t.vm, kaneo.projects, { token: 'new-token' });
  assert.deepEqual(
    checks.map((c) => [c.name, c.result]),
    [
      ['github', 'ok'],
      ['repo gatebolt/links', 'ok'],
    ],
  );
  assert.deepEqual([...new Set(net.asked.map((a) => a.token))], [null, `Bearer ${SESSION}`, 'Bearer new-token']);
  assert.deepEqual(t.vm.secrets, [PASSWORD, SESSION, 'new-token']);
  assert.equal(net.open(), 0);
});

test('a version in the report that is not text is shown all the same', async () => {
  const t = await healthy();
  t.report({ ...REPORT, version: 17 });
  assert.match((await status(t)).text, new RegExp(`! The watcher still runs 17, and ${VERSION} is installed`));
});

test('a token that can not be sent is refused, not a network failure', async () => {
  const t = fakeVm({ fetch: web().fetch });
  assert.match((await githubChecks(t.vm, [], { token: 'tøken' }))[0].found, /refused the token/);
});

test("a secret under test has the caller's fix, or none, and no word of the saved one", async () => {
  const no = () => json({}, 401);
  const t = fakeVm({ fetch: web({ wrong: [PASSWORD], github: no }).fetch });
  assert.equal((await kaneoCheck(t.vm, BOT)).fix, undefined);
  assert.equal((await githubChecks(t.vm, [], { token: 'new' }))[0].fix, undefined);
  assert.equal((await githubChecks(t.vm, [], { token: 'new', fix: 'paste it again' }))[0].fix, 'paste it again');
  const down = fakeVm();
  assert.doesNotMatch((await kaneoCheck(down.vm, BOT)).fix ?? '', /\.config/);
  const expires = { 'github-authentication-token-expiration': '2026-12-18 12:00:00 UTC' };
  const soon = fakeVm({
    fetch: web({ github: (path) => (path === '/user' ? json({}, 200, expires) : undefined) }).fetch,
  });
  const expiry = (await githubChecks(soon.vm, [], { token: 'new' })).find((c) => c.name === 'github expiry');
  assert.ok(expiry && expiry.fix === undefined);
});

describe('as the service sees it', { concurrency: 4 }, () => {
  const oldGh = { gh: without(GH, { '--version': "echo 'gh version 2.45.0 (2024-03-04)'" }) };
  // The service has the usual programs with `changes`, in a folder of its own.
  async function apart(shell: Record<string, string>, changes: Record<string, string>) {
    const t = await healthy({ programs: shell });
    const folder = join(dirname(t.home), 'service-bin');
    putPrograms(folder, changes);
    installed(t.home, folder);
    return t;
  }

  test("an old gh in the shell doesn't matter when the service has a new one", async () => {
    const { code, text } = await status(await apart(oldGh, {}));
    assert.match(text, /, gh 2\.107, /);
    assert.equal(code, 0);
  });

  test("a new gh in the shell doesn't help while the service has an old one", async () => {
    const { code, text } = await status(await apart({}, oldGh));
    assert.ok(text.includes('  ✗ gh is 2.45, and temper needs 2.50 or newer\n      Fix: temper install\n'), text);
    assert.equal(code, 1);
  });

  test('a tool that only the service has is fine', async () => {
    const { code, text } = await status(await apart({ git: GONE }, {}));
    assert.match(text, /, git 2\.43, /);
    assert.equal(code, 0);
  });

  test('temper install checks what its new unit will find', async () => {
    const t = await apart({}, oldGh);
    const gh = (await toolChecks(t.vm, { installing: true })).find((c) => c.name === 'gh');
    assert.equal(gh?.result, 'ok');
  });

  test('programs run in the home folder, with only the variables the service has', async () => {
    const strange = {
      CLAUDE_CONFIG_DIR: '/x',
      GH_CONFIG_DIR: '/x',
      XDG_CONFIG_HOME: '/x',
      CLAUDE_CODE_USE_BEDROCK: '1',
      GIT_CONFIG_GLOBAL: '/x',
    };
    const guard = `
[ "$PWD" = "$HOME" ] || { echo "in $PWD" >&2; exit 66; }
[ "$XDG_RUNTIME_DIR$LC_ALL" = /run/user/1000C ] || { echo "a variable is missing" >&2; exit 67; }
[ -z "$${Object.keys(strange).join('$')}" ] || { echo "a variable is left" >&2; exit 68; }`;
    const t = await healthy({
      env: { ...strange, XDG_RUNTIME_DIR: '/run/user/1000', LC_ALL: 'C' },
      programs: Object.fromEntries(
        Object.entries({ git: GIT, gh: GH, claude: CLAUDE }).map(([name, calls]) => [name, guard + knows(calls)]),
      ),
    });
    const { code, text } = await status(t);
    assert.equal(code, 0, text);
    assert.ok(checksOf(text).includes('  ✓ Superpowers, Matt'), text);
  });

  test('the claude and the node that the unit names are the ones checked', async () => {
    const t = await healthy();
    const unit = (node: string, claude: string) =>
      writeFileSync(
        join(t.home, '.config', 'systemd', 'user', 'temper-watch.service'),
        `[Service]\nExecStart="${node}" "/t/bin/temper" "run" "--claude" "${claude}"\n`,
      );
    unit('/gone/node', '/gone/claude');
    const { code, text } = await status(t);
    const lost = (what: string) =>
      `  ✗ The watcher can't find ${what}: its service looks in other folders than your shell\n      Fix: temper install`;
    assert.ok(text.includes(lost('Node')) && text.includes(lost('Claude Code')), text);
    assert.equal(code, 1);
    const old = join(t.home, 'node');
    writeFileSync(old, '#!/bin/sh\necho v20.18.1\n', { mode: 0o755 });
    unit(old, join(t.vm.env.PATH!, 'claude'));
    const [node] = await toolChecks(t.vm);
    assert.deepEqual([node.found, node.fix], ['Node is 20.18, and temper needs 26+', 'temper install']);
  });

  test('the unit written by temper has every tool the shell has', async () => {
    const t = await healthy({ programs: { gh: GONE } });
    const other = join(dirname(t.home), 'gh 100%');
    putPrograms(other, { git: GONE, npm: GONE, claude: GONE });
    t.vm.env.PATH += `:${other}`;
    installed(t.home, join(dirname(t.home), 'empty'));
    assert.match((await status(t)).text, /✗ The watcher can't find gh: .*\n {6}Fix: temper install/);
    await writeUnit(t.vm, join(t.vm.env.PATH!.split(':')[0], 'claude'));
    const gh = (await toolChecks(t.vm)).find((c) => c.name === 'gh');
    assert.deepEqual([gh?.result, gh?.found], ['ok', 'gh 2.107']);
  });
});

test("text from outside can't drive the terminal", async () => {
  const nasty = '\x1b[2J\x07\r\x9b31m\x7f';
  const t = await healthy({
    repos: ['gatebolt/links', `bad${nasty}`],
    ...plugins([PLUGINS[0], { ...PLUGINS[1], errors: ['ERR'] }]),
  });
  const claude = join(t.vm.env.PATH!, 'claude');
  const listed = readFileSync(claude, 'utf8').replace('"ERR"', '"a\\u001b[2Jb\\u009bc"');
  rmSync(claude);
  writeFileSync(claude, listed, { mode: 0o755 });
  t.report({
    ...REPORT,
    current: { ...REPORT.current, ticket: `LINK-20${nasty}\n  ✓ made up` },
    queue: [`LINK-21${nasty}`],
    prs: [{ ticket: null, url: `https://x${nasty}`, phase: 'ci' }],
    skipped: [{ name: `OPS${nasty}\n  ✓ made up`, reason: 'no rights' }],
  });
  writeFileSync(t.events, `2026-12-17T10:38:00.000Z LINK-1 build: ${nasty}text\n`);
  const { text } = await status(t);
  assert.doesNotMatch(text.replaceAll('\n', ''), /\p{Cc}/u);
  assert.doesNotMatch(text, /^ {2}✓ made up/m);
  assert.match(text, /can't be loaded: a\[2Jbc\n/);

  for (const [path, answer, says] of [
    ['/api/workspace', json({ message: `oops${nasty}` }, 500), /has a problem: oops/],
    [SIGN_IN, json({ code: `ODD${nasty}\n  ✓ made up` }, 403), /refused the sign-in as .*: ODD/],
  ] as [string, Response, RegExp][]) {
    const bad = await healthy({ kaneo: (asked) => (asked === path ? answer.clone() : undefined) });
    const { text: said } = await status(bad);
    assert.match(said, says);
    assert.doesNotMatch(said.replaceAll('\n', ''), /\p{Cc}/u);
    assert.doesNotMatch(said, /^ *✓ made up/m);
  }
});

test('a public repo is fine, but its access is not taken as shown', async () => {
  const repos = ['gatebolt/links', 'gatebolt/open', 'gatebolt/shut'];
  const github: Route = (path) => {
    if (path === '/repos/gatebolt/open') return json(repoBody('gatebolt/open', { private: false }));
    if (path === '/repos/gatebolt/shut') return json({}, 404);
  };
  const net = web({ repos, github });
  const t = fakeVm({ fetch: net.fetch });
  const { projects } = await kaneoCheck(t.vm, BOT);
  const checks = await githubChecks(t.vm, projects, { token: 'new' });
  assert.deepEqual(repoAccess(checks), { linked: 3, confirmed: 1, public: 1 });
  const open = await healthy({ repos: repos.slice(0, 2), github });
  const { code, text } = await status(open);
  assert.ok(
    text.includes(`  ✓ ${GITHUB_OK}. gatebolt/open is public, so the token's access to it can't be confirmed\n`),
    text,
  );
  assert.doesNotMatch(text, /^ {2}[!✗]/m);
  assert.equal(code, 0);
});

test('a missing temper.md is not counted as a repo the token can not read', async () => {
  const net = web({ github: (path) => (path.includes('/contents/') ? json({}, 404) : undefined) });
  const t = fakeVm({ fetch: net.fetch });
  const { projects } = await kaneoCheck(t.vm, BOT);
  const checks = await githubChecks(t.vm, projects, { token: 'new' });
  assert.deepEqual(repoAccess(checks), { linked: 1, confirmed: 1, public: 0 });
});

test('a renamed repo is followed, and named', async () => {
  const server = http.createServer((req, res) => {
    const to = req.url!.replace('/repos/gatebolt/links', '/repositories/7');
    if (to !== req.url) return res.writeHead(301, { location: to }).end();
    if (req.url!.endsWith('/temper.md')) return res.end('- Board: kaneo project p1\n- GitHub: gatebolt/chains\n');
    res.end(JSON.stringify(req.url === '/repositories/7' ? repoBody('gatebolt/chains') : {}));
  });
  await once(server.listen(0, '127.0.0.1'), 'listening');
  try {
    const t = await healthy();
    const kaneo = t.vm.fetch;
    t.vm.fetch = ((url: string, init: RequestInit) =>
      url.startsWith('https://api.github.com')
        ? fetch(
            url.replace('https://api.github.com', `http://127.0.0.1:${(server.address() as AddressInfo).port}`),
            init,
          )
        : kaneo(url, init)) as typeof fetch;
    const { code, text } = await status(t);
    assert.ok(
      text.includes(
        '  ! gatebolt/links is now gatebolt/chains on GitHub\n' +
          "      Fix: correct the GitHub: line in the project's description in Kaneo\n",
      ),
      text,
    );
    assert.equal(code, 0);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("a sign-in file that can't be opened is named, with the reason", { skip: process.getuid?.() === 0 }, async () => {
  const t = await healthy();
  chmodSync(t.bot, 0o000);
  const { code, text } = await status(t);
  assert.ok(
    text.includes("  ✗ can't read ~/.config/temper/kaneo-bot: permission denied\n      Fix: sudo chown watcher "),
    text,
  );
  assert.equal(code, 1);
});

test('a command at work is named, with its pause, and what it left is broken once it is gone', async (ctx) => {
  const t = await healthy();
  const other = await temperProcess(ctx, 'update');
  holdLock(t.home, 'update', other.pid);
  writePause(t.home, 'update', () => NOON - 60_000);
  t.state.active = 'inactive';
  const { code, text } = await status(t);
  const [first, , , second] = text.split('\n');
  assert.equal(first, `temper ${VERSION}   stopped, and paused since 11:59 by temper update`);
  assert.equal(second, `At work: temper update (pid ${other.pid})`);
  assert.match(text, /\n {2}! The watcher is off while temper update is at work\n(?! {6}Fix)/);
  assert.equal(code, 0);
  await other.end();
  t.vm.out('--');
  assert.equal(await main(['status'], t.vm), 1);
  const after = t.output().split('--\n')[1];
  assert.doesNotMatch(after, /At work/);
  assert.match(after, /✗ The watcher is switched on but doesn't run \(inactive\)\n {6}Fix: temper update/);
  assert.match(after, /✗ Paused by a temper update that no longer runs/);
});

test('a watcher that keeps failing, or restarts on a new version, is not said to run since', async () => {
  for (const [exit, word] of [
    ['1', 'failing'],
    ['75', 'restarting'],
  ]) {
    const t = await healthy();
    Object.assign(t.state, { active: 'activating', exit });
    t.report({ ...REPORT, version: '0.16.9' });
    assert.equal((await status(t)).text.split('\n')[0], `temper ${VERSION}   ${word}`);
  }
});

test('systemd is asked once whether the watcher runs', async () => {
  const t = await healthy();
  await status(t);
  assert.equal(t.calls('systemctl').filter((c) => c.args.includes('is-active')).length, 1);
});

test('paused by the user', async () => {
  const t = await healthy();
  writePause(t.home, 'user', () => NOON - 60_000);
  const { code, text } = await status(t);
  assert.equal(text.split('\n')[0], `temper ${VERSION}   paused since 11:59`);
  assert.equal(code, 0);
  assert.match(text, /Building: {2}LINK-20/);
});

for (const [waitsFor, line] of [
  [
    { what: 'limit', until: '2026-12-17T14:06:00.000Z', ticket: 'LINK-20' },
    'Waiting for your usage limit to reset: goes on at 14:06 (LINK-20).',
  ],
  [
    { what: 'limit', until: '2026-12-19T14:06:00.000Z', ticket: 'LINK-20' },
    'Waiting for your usage limit to reset: goes on at 2026-12-19 14:06 (LINK-20).',
  ],
  [
    { what: 'outage', until: '2026-12-17T14:06:00.000Z', ticket: 'LINK-20' },
    'Claude takes no requests now: temper tries again at 14:06 (LINK-20).',
  ],
  [
    { what: 'limit-at-look', until: '2026-12-19T14:06:00.000Z', ticket: 'LINK-20' },
    "A role is quiet, and the Investigator can't look at it before 2026-12-19 14:06: your usage limit was reached (LINK-20).",
  ],
  [
    { what: 'outage-at-look', until: '2026-12-17T14:06:00.000Z', ticket: 'LINK-20' },
    "A role is quiet, and the Investigator can't look at it before 14:06: Claude took no requests (LINK-20).",
  ],
  [{ what: 'login', until: null, ticket: 'LINK-18' }, "Claude can't sign in: see LINK-18."],
  [{ what: 'billing', until: null, ticket: 'LINK-18' }, 'Claude has a billing problem: see LINK-18.'],
  [
    { what: 'claude-missing', until: '2026-12-17T14:15:00.000Z', ticket: null },
    'The program claude is missing: temper looks for it until 14:15.',
  ],
] as const) {
  test(`the watcher waits: ${line}`, async () => {
    const t = await healthy();
    t.report({ ...REPORT, waitsFor });
    assert.ok(nowOf((await status(t)).text).startsWith(`Now\n  ${line}\n  Building:`));
  });
}

test('a watcher that is stopped waits for nothing', async () => {
  const t = await healthy();
  t.state.active = 'inactive';
  t.report({ ...REPORT, waitsFor: { what: 'login', until: null, ticket: 'LINK-18' } });
  assert.doesNotMatch(nowOf((await status(t)).text), /sign in/);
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
  Building:  nothing; LINK-20 was cut off, and waits for you in Blocked after temper start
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

test('each Blocked card has what it needs, where the watcher knows it waits for the user', async () => {
  const t = await healthy();
  const blocked = ['LINK-18', 'LINK-17', 'LINK-16', 'LINK-2'];
  const waitsForUser = [
    { ticket: 'LINK-18', needs: 'ready' },
    { ticket: 'LINK-17', needs: 'answer' },
    { ticket: 'LINK-16', needs: null },
  ];
  t.report({ ...REPORT, blocked, waitsForUser });
  assert.match(
    nowOf((await status(t)).text),
    /Blocked: {3}LINK-18 \(move it to Ready\), LINK-17 \(answer its question\), LINK-16 \(see the card\), LINK-2$/m,
  );
  const early = await healthy();
  early.report({ ...REPORT, blocked, waitsForUser: null });
  assert.match(nowOf((await status(early)).text), /Blocked: {3}LINK-18, LINK-17, LINK-16, LINK-2$/m);
});

test('stopped while a pull request was being opened: it is opened once the watcher runs again', async () => {
  const t = await healthy();
  t.state.active = 'inactive';
  t.state.enabled = false;
  t.report({ ...REPORT, current: { ...REPORT.current, phase: 'land' } });
  const { text } = await status(t);
  assert.match(text, /Building: {2}nothing; LINK-20's pull request is opened once the watcher runs again\n/);
});

test('restarting after a version change is only a warning', async () => {
  const t = await healthy();
  Object.assign(t.state, { active: 'activating', exit: '75' });
  t.report({ ...REPORT, version: '0.16.9' });
  const { code, text } = await status(t);
  assert.match(text, /! The watcher is restarting, on the version that was just installed\n/);
  assert.equal(text.split('\n')[0], `temper ${VERSION}   restarting`);
  assert.doesNotMatch(text, /✗|0\.16\.9|temper update/);
  assert.equal(code, 0);
});

test('both versions when the watcher runs another one', async () => {
  const t = await healthy();
  t.report({ ...REPORT, version: '0.0.0' });
  const { code, text } = await status(t);
  assert.equal(text.split('\n')[0], `temper ${VERSION} installed, 0.0.0 in use   running since 09:12`);
  assert.ok(
    text.includes(`  ! The watcher still runs 0.0.0, and ${VERSION} is installed\n      Fix: temper update`),
    text,
  );
  assert.equal(code, 0);
});

test('after going back to an older version it is said that the watcher restarts on it, not to update', async () => {
  for (const [running, goesBack] of [
    ['99.0.0', true],
    ['0.0.0', false],
    [`${VERSION}-rc.1`, false],
    ['something', false],
  ] as const) {
    const t = await healthy();
    t.report({ ...REPORT, version: running });
    const { code, text } = await status(t);
    const found = `  ! The watcher still runs ${running}, and ${VERSION} is installed`;
    assert.ok(
      text.includes(goesBack ? `${found}. It restarts on that by itself between two cards\n` : `${found}\n`),
      text,
    );
    assert.equal(/Fix: temper update/.test(text), !goesBack, running);
    assert.equal(code, 0);
  }
});

test('files that may be incomplete come first, whatever the watcher does, unless the update is still at it', async (ctx) => {
  const FIRST = "  ✗ temper's files may be incomplete, as an update didn't finish\n      Fix: temper update\n";
  const states = [
    {},
    { active: 'activating', exit: '1' },
    { active: 'inactive' },
    { active: 'inactive', enabled: false },
  ];
  for (const state of states) {
    const t = await healthy({ programs: { git: GONE } });
    writeFileSync(incompleteFile(t.home), '');
    Object.assign(t.state, state);
    const { code, text } = await status(t);
    assert.equal(text.indexOf('  ✗'), text.indexOf(FIRST), text);
    assert.ok(text.includes(FIRST), text);
    assert.equal(code, 1);
  }
  const t = await healthy();
  writeFileSync(incompleteFile(t.home), '');
  holdLock(t.home, 'update', (await temperProcess(ctx, 'update')).pid);
  assert.doesNotMatch((await status(t)).text, /may be incomplete/);
});

test('who the running watcher acts as, when that is not who would sign in now', async () => {
  for (const [actingAs, said] of [
    [null, /! The watcher isn't signed in to Kaneo\n {6}Fix: temper logs shows why\n/],
    [
      { name: 'AI Snr Dev', email: 'old@gatebolt.com' },
      /! The watcher still acts as AI Snr Dev \(old@gatebolt\.com\)\n {6}Fix: temper stop, then temper start\n/,
    ],
  ] as const) {
    const t = await healthy();
    t.report({ ...REPORT, actingAs });
    const { code, text } = await status(t);
    assert.match(text, said);
    assert.equal(code, 0);
    Object.assign(t.state, { active: 'inactive', enabled: false });
    t.vm.out('--');
    await main(['status'], t.vm);
    assert.doesNotMatch(t.output().split('--\n')[1], /The watcher (isn't signed in|still acts)/);
  }
});

test('a board that is skipped for a cycle only is a warning, and a stopped watcher skips none', async () => {
  const skipped = [
    {
      name: 'LINK',
      reason: "Kaneo refused a request (403); checking AI Snr Dev's rights again next cycle",
      passes: true,
    },
    { name: 'OPS', reason: "could not check AI Snr Dev's rights (timeout); trying again next cycle", passes: true },
  ];
  const t = await healthy();
  t.report({ ...REPORT, skipped });
  const { code, text } = await status(t);
  assert.match(text, /! The watcher skips LINK: Kaneo refused a request .* next cycle\n {2}! The watcher skips OPS: /);
  assert.equal(code, 0);
  Object.assign(t.state, { active: 'inactive', enabled: false });
  t.vm.out('--');
  await main(['status'], t.vm);
  assert.doesNotMatch(t.output().split('--\n')[1], /skips/);
});

test("whether a skipped board's reason passes by itself is the watcher's to say, whatever its words", async () => {
  const t = await healthy();
  t.report({ ...REPORT, skipped: [{ name: 'LINK', reason: 'Kaneo is busy', passes: true }] });
  const { code, text } = await status(t);
  assert.match(text, /! The watcher skips LINK: Kaneo is busy\n(?! {6}Fix)/);
  assert.equal(code, 0);
  const lasting = await healthy();
  lasting.report({ ...REPORT, skipped: [{ name: 'LINK', reason: 'no rights until next cycle', passes: false }] });
  assert.match((await status(lasting)).text, /✗ The watcher skips LINK: no rights until next cycle\n {6}Fix: run/);
});

test("a skipped board's own fix is shown, and none when the watcher knows of none", async () => {
  const t = await healthy();
  const board = { reason: 'clone is not on main', passes: false };
  const fix = 'git -C "/x" switch main';
  t.report({
    ...REPORT,
    skipped: [
      { ...board, name: 'LINK', fix },
      { ...board, name: 'OPS', fix: null },
    ],
  });
  const { code, text } = await status(t);
  assert.ok(
    text.includes(`✗ The watcher skips LINK: clone is not on main
      Fix: ${fix}
  ✗ The watcher skips OPS: clone is not on main
`),
    text,
  );
  assert.doesNotMatch(text, /temper:setup/);
  assert.equal(code, 1);
});

test('a bot that is in no workspace yet is fine, and what is next is said', async () => {
  const t = await healthy({ kaneo: (path) => (path === '/api/workspace' ? json([]) : undefined) });
  const { code, text } = await status(t);
  assert.ok(text.includes(`  ✓ ${KANEO_OK}; no board yet. Run /temper:setup in a repo to invite it\n`), text);
  assert.equal(code, 0);
});

test('it signs in once, and out again', async () => {
  const t = await healthy();
  await status(t);
  assert.equal(t.asked.filter((a) => a.url.endsWith(SIGN_IN)).length, 1);
  assert.equal(t.open(), 0);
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
    prs: [
      pr('LINK-1', 'ci'),
      pr('LINK-3', 'blocked'),
      pr('LINK-4', 'blocked'),
      pr('LINK-20', 'building'),
      pr(null, 'review'),
    ],
    blocked: ['LINK-3'],
    paused: ['LINK-9'],
  });
  assert.equal(
    nowOf((await status(t)).text),
    `Now
  Building:  LINK-20 (opening its pull request), 1 h 30 min
  Next:      LINK-21, LINK-22
  Open PRs:  LINK-1, waiting for CI
             LINK-3, needs you: its card is Blocked
             LINK-4, left to you: move its card to Ready to have it followed again
             LINK-20, being built
             https://github.com/a/b/pull/3, waiting for your review
  Blocked:   LINK-3
  Paused:    LINK-9`,
  );
});

describe('a draft whose card is only half built', { concurrency: 4 }, () => {
  const draft = { ticket: 'LINK-33', url: 'https://github.com/a/b/pull/3', phase: 'building' };
  const building = { ticket: 'LINK-33', phase: 'the Engineer', startedAt: '2026-12-17T11:48:00.000Z' };
  const openPrs = async (report: object, changeVm?: (t: Awaited<ReturnType<typeof healthy>>) => void) => {
    const t = await healthy();
    t.report({ ...REPORT, blocked: [], prs: [draft], ...report });
    changeVm?.(t);
    return nowOf((await status(t)).text).match(/Open PRs: +(.*)/)![1];
  };

  test('it is being built while the watcher builds its card', async () => {
    assert.equal(await openPrs({ current: building }), 'LINK-33, being built');
  });

  test('it says that its card is Blocked', async () => {
    assert.equal(await openPrs({ current: null, blocked: ['LINK-33'] }), 'LINK-33, a draft; its card is Blocked');
  });

  test('it is only a draft when the watcher is not at its card', async () => {
    assert.equal(await openPrs({ current: null }), 'LINK-33, a draft');
  });

  test('it is only a draft once the watcher is stopped', async () => {
    const stop = (t: Awaited<ReturnType<typeof healthy>>) => {
      t.state.active = 'inactive';
    };
    assert.equal(await openPrs({ current: building }, stop), 'LINK-33, a draft');
  });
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

// Has Kaneo take a sign-in and then give no list of workspaces.
const hangs: Route = (path) => (path === '/api/workspace' ? 'never' : undefined);

test('a check of Kaneo that is cancelled, or takes too long, ends its session first', async () => {
  const cancelled = fakeVm({ fetch: web().fetch });
  const net = web({ kaneo: hangs });
  cancelled.vm.fetch = net.fetch;
  const checking = kaneoCheck(cancelled.vm, BOT);
  await waitFor(() => net.asked.some((a) => a.url.endsWith('/api/workspace')), 'Kaneo to be read');
  cancelled.cancel();
  await assert.rejects(checking, Cancelled);
  assert.equal(net.open(), 0);

  const slow = web({ kaneo: hangs });
  const t = fakeVm({ fetch: slow.fetch });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const late = kaneoCheck(t.vm, BOT);
    while (!slow.asked.some((a) => a.url.endsWith('/api/workspace'))) await new Promise((r) => setImmediate(r));
    mock.timers.tick(8000);
    assert.match((await late).found, /no answer in 8 s$/);
  } finally {
    mock.timers.reset();
  }
  assert.equal(slow.open(), 0);
});

test('a sign-in that Kaneo answers only after Ctrl-C is ended too', async () => {
  const net = web();
  const t = fakeVm();
  t.vm.fetch = (async (url: string, init: RequestInit) => {
    if (url.endsWith(SIGN_IN)) {
      t.cancel();
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return net.fetch(url, init);
  }) as typeof fetch;
  await assert.rejects(kaneoCheck(t.vm, BOT), Cancelled);
  assert.deepEqual(
    net.asked.map((a) => new URL(a.url).pathname),
    [SIGN_IN, '/api/auth/sign-out'],
  );
});

test('a Kaneo that does not answer the sign-out either holds up Ctrl-C for 2 seconds', async () => {
  const t = fakeVm({ fetch: web({ kaneo: (path) => (path === SIGN_IN ? undefined : 'never') }).fetch });
  const began = Date.now();
  const checking = kaneoCheck(t.vm, BOT);
  setTimeout(() => t.cancel(), 50);
  await assert.rejects(checking, Cancelled);
  const took = Date.now() - began;
  assert.ok(took >= 1900 && took < 5000, String(took));
});

test('Ctrl-C leaves no session of any command that signs in', async () => {
  for (const [command, options] of [
    ['status', {}],
    ['install', { answers: [BOT.url, BOT.email, BOT.password] }],
    ['rotate github', { answers: ['github_pat_new'] }],
    ['rotate kaneo', { answers: ['another'] }],
    ['prune', {}],
  ] as [string, Options][]) {
    const t = await healthy({ kaneo: hangs, ...options });
    const ended = main(command.split(' '), t.vm);
    await waitFor(() => t.asked.some((a) => a.url.endsWith('/api/workspace')), `${command} to read Kaneo`);
    t.cancel();
    assert.equal(await ended, 130, command);
    assert.equal(t.open(), 0, command);
  }
});

test('a sign-in saved with capitals is still the one the watcher acts as', async () => {
  const t = await healthy();
  saveBot(t.home, { email: 'AI-Snr-Dev@GateBolt.com' });
  const { code, text } = await status(t);
  assert.doesNotMatch(text, /still acts as/);
  assert.ok(text.includes(KANEO_OK), text);
  assert.equal(code, 0);
});

test('requests that never answer end it in 20 seconds', async () => {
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
    await new Promise((resolve) => setImmediate(resolve));
    mock.timers.tick(2000);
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
  const t = await healthy({ limits: true });
  for (const name of names) {
    rmSync(join(t.vm.env.PATH!, name));
    writeFileSync(join(t.vm.env.PATH!, name), `#!/bin/sh\n${hang}\n`, { mode: 0o755 });
  }
  const limits: (number | undefined)[] = [];
  const { run } = t.vm;
  t.vm.run = (cmd, args, options) => {
    limits.push(options?.timeoutMs);
    return run(cmd, args, { ...options, timeoutMs: 200 });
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
  writeFileSync(t.events, `2026-12-17T10:38:00.000Z watch: note — ${PASSWORD} ${STORED_TOKEN}\n`);
  const tree = () =>
    (readdirSync(t.home, { recursive: true }) as string[]).sort().map((name) => {
      const { mtimeMs, size, mode } = statSync(join(t.home, name));
      return [name, mtimeMs, size, mode];
    });
  const before = tree();
  const { text } = await status(t);
  assert.deepEqual(tree(), before);
  assert.match(text, /watch: note — \*\*\* \*\*\*/);
  for (const secret of [PASSWORD, SESSION, STORED_TOKEN, 'shell-token']) assert.ok(!text.includes(secret));
  for (const name of ['gh', 'claude', 'git', 'npm', 'systemctl']) {
    assert.ok(t.calls(name).every((c) => !c.args.join(' ').includes('token=') && c.input === ''));
  }
});

test('it takes no arguments', async () => {
  const t = await healthy();
  assert.equal(await main(['status', '--json'], t.vm), 2);
});
