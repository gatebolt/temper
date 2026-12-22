import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { cloneDir, statePaths } from '../lib/paths.ts';
import { readPlugins } from '../lib/vm/checks.ts';
import { main } from '../lib/vm/main.ts';
import { isLeftBy, readPause, writePause } from '../lib/vm/pause.ts';
import { enable, incompleteFile, timerPath, unitPath, updateUnitPath, writeUnit } from '../lib/vm/service.ts';
import { markFile } from '../lib/vm/install-mark.ts';
import { Cancelled } from '../lib/vm/terminal.ts';
import {
  CLAUDE,
  GH,
  GONE,
  IN_KEYRING,
  MARKETPLACES,
  NOON,
  PLUGINS,
  ROOT,
  fakeVm,
  knows,
  putPrograms,
} from './helpers/fake-vm.ts';
import { BOT, SESSION, SIGN_IN, botFile, botText, json, refusal, saveBot, web } from './helpers/fake-web.ts';
import type { Route, Space } from './helpers/fake-web.ts';
import { holdLock, temperProcess } from './helpers/temper-process.ts';
import { tempDir } from './helpers/temp-dir.ts';

process.env.TZ = 'UTC';

// Answers as a shell does for a program that isn't there. With GONE, a real one in /usr/bin would be found: install looks
// there as well.
const MISSING = 'exit 127';
const { url: KANEO, email: EMAIL, password: PASSWORD } = BOT;
const NEW_PASSWORD = 'bot-password-2';
// What is asked for Kaneo, answered in full, and with the url and email that are offered.
const LOG_IN = [KANEO, EMAIL, PASSWORD];
const SAME = ['', ''];
const TOKEN = 'github_pat_one';
const NEW_TOKEN = 'github_pat_two';
const LINKED = ['gatebolt/links', 'gatebolt/site', 'gatebolt/new-app'];
const SINCE = '2026-12-17T12:00:00.000Z';
const CARD = { ticket: 'LINK-20', phase: 'tests', startedAt: '2026-12-17T11:48:00.000Z' };
const LOGIN = 'auth login --hostname github.com --with-token --insecure-storage';
const ADD = 'claude plugin marketplace add anthropics/claude-plugins-official';
const ADD_OPENHANDS = 'claude plugin marketplace add OpenHands/extensions@a98e22f5b2a75c10cd11ca4191575b3b940974b7';
const ADD_WORKFLOWS = 'claude plugin marketplace add wshobson/agents@9b7e23a38c2224c4e5d04bcda73b690a529f9e97';
const REMOVE_OPENHANDS = 'claude plugin marketplace remove openhands-extensions --scope user';
// Adding a marketplace at its pin leaves every one listed as temper pins it.
const REPINS = {
  [REMOVE_OPENHANDS.slice('claude '.length)]: 'true',
  [ADD_OPENHANDS.slice('claude '.length)]: `echo '${JSON.stringify(MARKETPLACES)}' > "$HOME/marketplaces.json"`,
};
const PUT = (id: string) =>
  `claude plugin install ${id.includes('@') ? id : `${id}@claude-plugins-official`} --scope user`;
const READY =
  /^Checking this VM…\nAlready set up: temper \d+\.\d+\.\d+ runs, and all it needs works\. Nothing was changed\.$/;

// Keeps its token in a file, as gh does, and fails when a shell's own token reaches it.
const gh = `[ -z "$GH_TOKEN$GITHUB_TOKEN" ] || { echo 'GH_TOKEN is set' >&2; exit 65; }
${knows({
  ...GH,
  'auth token --hostname github.com':
    '/bin/cat "$HOME/gh-token" 2>/dev/null || { echo "no oauth token found" >&2; exit 1; }',
  [LOGIN]: '/bin/cat > "$HOME/gh-token"',
})}`;
const claude = (changes = {}) =>
  knows({
    ...CLAUDE,
    'plugin list --json': '/bin/cat "$HOME/plugins.json"',
    'plugin marketplace list --json': '/bin/cat "$HOME/marketplaces.json"',
    'plugin marketplace add anthropics/claude-plugins-official': 'true',
    'plugin install superpowers@claude-plugins-official --scope user': 'true',
    'plugin install mattpocock-skills@claude-plugins-official --scope user': 'true',
    [ADD_OPENHANDS.slice('claude '.length)]: 'true',
    [ADD_WORKFLOWS.slice('claude '.length)]: 'true',
    'plugin install plain-english-content@openhands-extensions --scope user': 'true',
    'plugin install avoid-ai-writing@claude-code-workflows --scope user': 'true',
    'plugin enable superpowers@claude-plugins-official --scope user': 'true',
    ...changes,
  });

type Options = Parameters<typeof fakeVm>[0] &
  Parameters<typeof web>[0] & {
    // Passwords and tokens that are refused.
    refused?: string[];
    plugins?: object[];
    claudeDoes?: Record<string, string>;
    token?: string | null;
  };

// A VM with every tool, both plugins and no watcher. What is asked for has to be answered.
function bare(options: Options = {}) {
  const {
    repos = LINKED,
    spaces,
    refused = [],
    plugins = PLUGINS,
    claudeDoes,
    token = null,
    programs,
    kaneo,
    github,
  } = options;
  const isRefused = () => refused.some((secret) => net.asked.at(-1)!.token === `Bearer ${secret}`);
  const net = web({
    repos,
    spaces,
    kaneo,
    wrong: refused,
    github: (path) => (isRefused() ? json({}, 401) : github?.(path)),
  });
  const t = fakeVm({ fetch: net.fetch, ...options, programs: { gh, claude: claude(claudeDoes), ...programs } });
  writeFileSync(join(t.home, 'plugins.json'), JSON.stringify(plugins));
  writeFileSync(join(t.home, 'marketplaces.json'), JSON.stringify(MARKETPLACES));
  if (token !== null) writeFileSync(join(t.home, 'gh-token'), token);
  // Read-only calls, and what reads a file that isn't there.
  const reads =
    /^(journalctl|loginctl|docker|git|npm|systemctl --user (is-|show)|claude (--version|auth status|plugin (list|marketplace list))|gh (--version|auth (token|status)))/;
  return {
    ...t,
    bot: botFile(t.home),
    asked: net.asked,
    open: net.open,
    unit: unitPath(t.home),
    token: () => readFileSync(join(t.home, 'gh-token'), 'utf8').trim(),
    did: () => t.order().filter((call) => !reads.test(call)),
    files: () => readdirSync(t.home, { recursive: true }).map(String).toSorted(),
  };
}
type Bare = ReturnType<typeof bare>;

// The same with a watcher that temper install set up, idle.
async function running(options: Options = {}) {
  const t = bare({ token: TOKEN, ...options });
  saveBot(t.home);
  await writeUnit(t.vm, join(t.vm.env.PATH!, 'claude'));
  await enable(t.vm);
  idle(t);
  const before = t.did().length;
  return { ...t, did: () => t.did().slice(before) };
}

const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const idle = (t: Bare) =>
  t.report({
    version: VERSION,
    current: null,
    watcherPaused: { since: readPause(t.home)?.since ?? SINCE, idle: true },
  });

// A watcher whose unit runs another copy of temper, from a plugin folder, with a card at work.
async function old(options: Options = {}) {
  const t = await running(options);
  writeFileSync(
    t.unit,
    `[Service]\nExecStart="${process.execPath}" "/plugins/temper/bin/temper-watch" "run" "--claude" "/c/claude"\nEnvironment="PATH=/c:/usr/bin"\n`,
  );
  t.report({ version: VERSION, current: CARD, watcherPaused: null });
  return t;
}

const install = (t: Bare, ...args: string[]) => main(['install', ...args], t.vm);

// Runs `then` before the nth sleep from now.
function onSleep(t: Bare, steps: (() => void)[]) {
  const { sleep } = t.vm;
  let n = 0;
  t.vm.sleep = (ms, options) => {
    steps[n++]?.();
    if (n > 200) throw new Error('waited for ever');
    return sleep(ms, options);
  };
}

describe('temper install checks first', { concurrency: 4 }, () => {
  test('two problems are listed with their fixes, and nothing is changed or asked', async () => {
    const t = bare({
      programs: {
        gh: knows({ ...GH, '--version': "echo 'gh version 2.45.0 (2024-01-01)'" }),
        loginctl: "echo 'Linger=no'",
      },
    });
    const before = t.files();
    assert.equal(await install(t), 1);
    assert.match(
      t.output(),
      /^Checking this VM…\n {2}✓ Node \d+\.\d+, npm, git 2\.43, Claude Code 2\.1\.351 \(signed in\)\n/,
    );
    assert.ok(
      t.output().endsWith(`
  ✗ gh is 2.45, and temper needs 2.50 or newer
      Fix: https://github.com/cli/cli/blob/trunk/docs/install_linux.md
  ✗ The watcher would stop when you log out
      Fix: sudo loginctl enable-linger watcher
Nothing was changed. Fix these 2 and run temper install again.`),
      t.output(),
    );
    assert.deepEqual(t.did(), []);
    assert.deepEqual(t.files(), before);
    assert.deepEqual(t.asked, []);
  });

  test('a watch.json that cannot be read is a problem, with nothing changed', async () => {
    const t = bare();
    mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
    writeFileSync(join(t.home, '.config', 'temper', 'watch.json'), '{"watch": []}');
    const before = t.files();
    assert.equal(await install(t), 1);
    assert.ok(
      t
        .output()
        .includes(
          '✗ ~/.config/temper/watch.json: watch must list at least one entry\n      Fix: correct the watch list with temper boards',
        ),
      t.output(),
    );
    assert.match(t.output(), /\nNothing was changed\. Fix this and run temper install again\.$/);
    assert.deepEqual(t.did(), []);
    assert.deepEqual(t.files(), before);
  });

  test('one problem is not called these 1', async () => {
    const t = bare({ programs: { loginctl: "echo 'Linger=no'" } });
    assert.equal(await install(t), 1);
    assert.match(t.output(), /\nNothing was changed\. Fix this and run temper install again\.$/);
  });

  test('it checks what the new unit will find, not what the old one does', async () => {
    const t = await old();
    idle(t);
    assert.equal(await install(t), 0, t.output());
  });

  test('a user session that systemd does not answer in is a problem, with nothing changed', async () => {
    const t = bare();
    t.state.fail = 'Failed to connect to bus: No medium found';
    assert.equal(await install(t), 1);
    assert.match(t.output(), /✗ .*Failed to connect to bus.*\n/);
    assert.match(t.output(), /\nNothing was changed\. Fix this and/);
    assert.equal(existsSync(join(t.home, '.config')), false);
  });

  test('plugins that can not be listed, or do not load, are problems', async () => {
    const unread = bare({ claudeDoes: { 'plugin list --json': 'echo nonsense' } });
    assert.equal(await install(unread), 1);
    assert.match(unread.output(), /✗ can't tell which plugins Claude Code has/);
    const slow = bare({ claudeDoes: { '--version': 'exit 124', 'plugin list --json': 'exit 124' } });
    assert.equal(await install(slow), 1);
    assert.match(slow.output(), /\nNothing was changed\. Fix this and/);
    const broken = bare({ plugins: [{ ...PLUGINS[0], errors: ['bad manifest'] }, ...PLUGINS.slice(1)] });
    assert.equal(await install(broken), 1);
    assert.match(broken.output(), /✗ Superpowers can't be loaded: bad manifest\n {6}Fix: claude plugin update/);
    assert.deepEqual([...unread.did(), ...broken.did()], []);
  });

  test('a pinned marketplace at another commit, or from another repo, is moved to the pin', async () => {
    for (const listing of [
      { ...MARKETPLACES[1], ref: 'main' },
      { ...MARKETPLACES[1], repo: 'someone/extensions' },
    ]) {
      const t = bare({ answers: [...LOG_IN, TOKEN], claudeDoes: REPINS });
      writeFileSync(join(t.home, 'marketplaces.json'), JSON.stringify([MARKETPLACES[0], listing, MARKETPLACES[2]]));
      assert.equal(await install(t), 0, t.output());
      assert.deepEqual(t.did().slice(0, 4), [
        REMOVE_OPENHANDS,
        ADD_OPENHANDS,
        PUT('plain-english-content@openhands-extensions'),
        `gh ${LOGIN}`,
      ]);
      const plugins = await readPlugins(t.vm);
      assert.ok(Array.isArray(plugins));
      assert.deepEqual(
        plugins.map((p) => p.state),
        ['ok', 'ok', 'ok', 'ok'],
      );
    }
  });

  test("moving a marketplace to the pin installs again the user's other plugins it removed, and names them", async () => {
    const other = { ...PLUGINS[3], id: 'code-review@claude-code-workflows' };
    const inProject = { ...other, scope: 'project', projectPath: join(tempDir('temper-project-'), 'a project') };
    const before = [...PLUGINS, other, inProject];
    const list = (plugins: object[]) => `echo '${JSON.stringify(plugins)}' > "$HOME/plugins.json"`;
    const t = bare({
      answers: [...LOG_IN, TOKEN],
      plugins: before,
      claudeDoes: {
        'plugin marketplace remove claude-code-workflows --scope user': list(PLUGINS.slice(0, 3)),
        [ADD_WORKFLOWS.slice('claude '.length)]: `echo '${JSON.stringify(MARKETPLACES)}' > "$HOME/marketplaces.json"`,
        [`plugin install ${other.id} --scope user`]: 'true',
        [`plugin install ${other.id} --scope project`]: `[ -e here ] && ${list(before)}`,
      },
    });
    mkdirSync(inProject.projectPath, { recursive: true });
    writeFileSync(join(inProject.projectPath, 'here'), '');
    writeFileSync(
      join(t.home, 'marketplaces.json'),
      JSON.stringify([...MARKETPLACES.slice(0, 2), { ...MARKETPLACES[2], ref: 'main' }]),
    );
    assert.equal(await install(t), 0, t.output());
    assert.deepEqual(t.did().slice(0, 5), [
      'claude plugin marketplace remove claude-code-workflows --scope user',
      ADD_WORKFLOWS,
      PUT('avoid-ai-writing@claude-code-workflows'),
      `claude plugin install ${other.id} --scope user`,
      `claude plugin install ${other.id} --scope project`,
    ]);
    assert.match(t.output(), / {2}✓ Avoid AI writing moved to temper's pin\n/);
    assert.match(
      t.output(),
      / {2}✓ code-review@claude-code-workflows installed again \(user\), as the move removed it\n/,
    );
    assert.match(
      t.output(),
      / {2}✓ code-review@claude-code-workflows installed again \(project\), as the move removed it\n/,
    );
    assert.deepEqual(JSON.parse(readFileSync(join(t.home, 'plugins.json'), 'utf8')), before);
  });

  test("a project's copy that can not be installed again is fixed from that project's folder", async () => {
    const projectPath = join(tempDir('temper-project-'), "Bob's app");
    const other = { ...PLUGINS[3], id: 'code-review@claude-code-workflows', scope: 'project', projectPath };
    const t = bare({
      answers: [...LOG_IN, TOKEN],
      plugins: [...PLUGINS, other],
      claudeDoes: {
        'plugin marketplace remove claude-code-workflows --scope user': 'true',
        [ADD_WORKFLOWS.slice('claude '.length)]: 'true',
        [`plugin install ${other.id} --scope project`]: "echo 'offline' >&2; exit 1",
      },
    });
    writeFileSync(
      join(t.home, 'marketplaces.json'),
      JSON.stringify([...MARKETPLACES.slice(0, 2), { ...MARKETPLACES[2], ref: 'main' }]),
    );
    assert.equal(await install(t), 1);
    assert.ok(
      t
        .output()
        .includes(
          `Fix: cd '${projectPath.replace("'", "'\\''")}' && claude plugin install ${other.id} --scope project\n`,
        ),
      t.output(),
    );
  });

  test('a marketplace that can not be removed stops it, and nothing is added', async () => {
    const t = bare({
      answers: [...LOG_IN, TOKEN],
      claudeDoes: { [REMOVE_OPENHANDS.slice('claude '.length)]: "echo 'busy' >&2; exit 1" },
    });
    writeFileSync(
      join(t.home, 'marketplaces.json'),
      JSON.stringify([MARKETPLACES[0], { ...MARKETPLACES[1], ref: 'main' }, MARKETPLACES[2]]),
    );
    assert.equal(await install(t), 1);
    assert.match(
      t.output(),
      /✗ The marketplace OpenHands\/extensions couldn't be removed: busy\n {6}Fix: claude plugin marketplace remove openhands-extensions --scope user\n/,
    );
    assert.deepEqual(t.did(), [REMOVE_OPENHANDS]);
    assert.equal(existsSync(t.bot), false);
  });

  test('a missing claude is one problem, not three', async () => {
    const t = bare({ programs: { claude: MISSING } });
    assert.equal(await install(t), 1);
    assert.match(t.output(), /✗ Claude Code isn't installed\n {6}Fix: .*\nNothing was changed\. Fix this and/);
    assert.deepEqual(t.did(), []);
  });

  test('a copy of temper that will not stay is refused before anything is checked', async () => {
    for (const [pluginDir, said] of [
      ['/home/w/.npm/_npx/0123abcd/node_modules/@gatebolt/temper/dist', /npx's cache/],
      ['/home/w/.cache/pnpm/dlx/0a1b/18f-2c/node_modules/@gatebolt/temper/dist', /pnpm's cache/],
      ['/home/w/.local/share/pnpm/store/v10/tmp/dlx-1234/node_modules/@gatebolt/temper/dist', /pnpm's cache/],
      ['/home/w/.claude/plugins/cache/gatebolt/temper/0.17.0', /Claude's plugin folder/],
    ] as [string, RegExp][]) {
      const t = bare({ pluginDir });
      assert.equal(await install(t), 1);
      assert.match(t.output(), said);
      assert.match(t.output(), /\n {2}npm install -g @gatebolt\/temper\n {2}temper install$/);
      assert.deepEqual(t.order(), []);
    }
    const t = bare({
      answers: [...LOG_IN, TOKEN],
      pluginDir: '/home/w/.local/share/pnpm/global/5/node_modules/@gatebolt/temper/dist',
    });
    assert.equal(await install(t), 0, t.output());
  });

  test('a watcher that runs outside the service is a problem', async (ctx) => {
    const t = bare();
    const other = await temperProcess(ctx, 'run');
    mkdirSync(statePaths(t.home).state, { recursive: true });
    writeFileSync(statePaths(t.home).pid, `${other.pid}\n`);
    try {
      assert.equal(await install(t), 1);
      assert.ok(t.output().includes(`(pid ${other.pid})\n      Fix: kill ${other.pid}\n`), t.output());
      assert.deepEqual(t.did(), []);
    } finally {
      await other.end();
    }
  });

  test('it refuses while another command is at work, and while files may be incomplete', async (ctx) => {
    const t = bare();
    const other = await temperProcess(ctx, 'update');
    holdLock(t.home, 'update', other.pid);
    try {
      assert.equal(await install(t), 1);
      assert.equal(t.output(), `temper update is running (pid ${other.pid}). Try again when it ends.`);
    } finally {
      await other.end();
    }
    const cut = bare();
    mkdirSync(statePaths(cut.home).state, { recursive: true });
    writeFileSync(incompleteFile(cut.home), '');
    assert.equal(await install(cut), 1);
    assert.equal(cut.output(), "temper's files may be incomplete: temper update repairs them.");
    assert.deepEqual([...t.did(), ...cut.did()], []);
  });
});

describe('a first temper install', { concurrency: 4 }, () => {
  test('asks for both secrets, tests them, then sets all up and starts the watcher', async () => {
    const t = bare({ answers: [...LOG_IN, TOKEN] });
    assert.equal(await install(t), 0, t.output());
    assert.equal(
      t.output(),
      `Checking this VM…
  ✓ All checks passed
  The watcher signs in to Kaneo as an account of its own, AI Snr Dev. Make it in Kaneo's
  admin panel, with an email address of its own that is marked verified there.
  Kaneo URL:
  AI Snr Dev's email:
  AI Snr Dev's password:
    ✓ signed in as AI Snr Dev, 3 linked boards
  Make a token at https://github.com/settings/personal-access-tokens
  with Contents and Pull requests (read and write), Actions and Commit statuses (read) on each linked repo.
  Only reading can be tested, so check that it may write.
  GitHub token:
    ✓ can read all 3 linked repos
  ✓ Superpowers, Matt's skills, Plain English, and Avoid AI writing installed
  ✓ Watcher started

Done. temper status shows how it's doing.`,
    );
    assert.deepEqual([t.state.enabled, t.state.active], [true, 'active']);
    assert.deepEqual(t.did(), [
      `gh ${LOGIN}`,
      'systemctl --user daemon-reload',
      'systemctl --user daemon-reload',
      'systemctl --user enable --now temper-update.timer',
      'systemctl --user enable --now temper-watch',
      'systemctl --user start temper-watch',
    ]);
    assert.equal(readFileSync(t.bot, 'utf8'), botText());
    assert.equal(statSync(t.bot).mode & 0o777, 0o600);
    assert.equal(t.token(), TOKEN);
    assert.equal(readPause(t.home), null);
    const unit = readFileSync(t.unit, 'utf8');
    assert.ok(unit.includes(`ExecStart="${process.execPath}" "${ROOT}/bin/temper" "run" "--claude" "`), unit);
  });

  test('install creates and enables the timer', async () => {
    const t = bare({ answers: [...LOG_IN, TOKEN] });
    assert.equal(await install(t), 0, t.output());
    assert.equal(t.state.timer, 'enabled');
    assert.ok(existsSync(timerPath(t.home)) && existsSync(updateUnitPath(t.home)));
  });

  test('install with autoUpdate off creates no timer', async () => {
    const t = bare({ answers: [...LOG_IN, TOKEN] });
    mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
    writeFileSync(join(t.home, '.config', 'temper', 'watch.json'), '{"autoUpdate": "off"}');
    assert.equal(await install(t), 0, t.output());
    assert.equal(t.state.timer, 'disabled');
    assert.ok(!existsSync(timerPath(t.home)) && !existsSync(updateUnitPath(t.home)));
    assert.ok(!t.did().some((c) => c.includes('temper-update')));
  });

  test('a warning does not stop it, and is shown', async () => {
    const t = bare({ answers: [...LOG_IN, TOKEN], programs: { docker: MISSING } });
    assert.equal(await install(t), 0);
    assert.match(t.output(), /^Checking this VM…\n {2}✓ All checks passed\n {2}! Docker isn't installed\. Only needed/);
  });

  test('missing plugins are installed, the marketplace only when it is not there, and one switched off is enabled', async () => {
    const answers = [...LOG_IN, TOKEN];
    const none = bare({ answers: [...answers], plugins: [] });
    writeFileSync(join(none.home, 'marketplaces.json'), '[]');
    assert.equal(await install(none), 0, none.output());
    assert.deepEqual(none.did().slice(0, 8), [
      ADD,
      ADD_OPENHANDS,
      ADD_WORKFLOWS,
      PUT('superpowers'),
      PUT('mattpocock-skills'),
      PUT('plain-english-content@openhands-extensions'),
      PUT('avoid-ai-writing@claude-code-workflows'),
      `gh ${LOGIN}`,
    ]);
    const listings = none.order().filter((call) => call === 'claude plugin marketplace list --json');
    assert.equal(listings.length, 1, 'the marketplaces are listed once');

    const one = bare({ answers: [...answers], plugins: [{ ...PLUGINS[0], enabled: false }, ...PLUGINS.slice(2)] });
    assert.equal(await install(one), 0, one.output());
    assert.deepEqual(one.did().slice(0, 3), [
      'claude plugin enable superpowers@claude-plugins-official --scope user',
      PUT('mattpocock-skills'),
      `gh ${LOGIN}`,
    ]);

    // Installed for one project is not installed for the watcher.
    const project = bare({
      answers: [...answers],
      plugins: [{ ...PLUGINS[0], scope: 'project' }, ...PLUGINS.slice(1)],
    });
    assert.equal(await install(project), 0);
    assert.equal(project.did()[0], PUT('superpowers'));
  });

  test('a plugin that can not be installed stops it before a secret is saved', async () => {
    const t = bare({
      answers: [...LOG_IN, TOKEN],
      plugins: [],
      claudeDoes: {
        'plugin install superpowers@claude-plugins-official --scope user': "echo 'no such plugin' >&2; exit 1",
      },
    });
    assert.equal(await install(t), 1);
    assert.match(
      t.output(),
      /✗ Superpowers couldn't be installed: no such plugin\n {6}Fix: claude plugin install superpowers@claude-plugins-official --scope user\n/,
    );
    assert.match(t.output(), /No password or token was saved.*temper install/);
    assert.deepEqual(t.did(), [PUT('superpowers')]);
    assert.equal(existsSync(t.bot), false);
    assert.equal(existsSync(t.unit), false);
    assert.equal(existsSync(join(t.home, 'gh-token')), false);
  });

  test('a secret that does not work is asked for again, with why', async () => {
    const t = bare({
      answers: [KANEO, EMAIL, 'bad-password', PASSWORD, 'bad-token', TOKEN],
      refused: ['bad-password', 'bad-token'],
    });
    assert.equal(await install(t), 0, t.output());
    assert.match(
      t.output(),
      /password:\n {4}✗ Kaneo refused the sign-in as ai-snr-dev@gatebolt\.com: the email or the password is wrong\n {2}AI Snr Dev's password, or press Enter to change the email or URL:\n {4}✓/,
    );
    assert.match(t.output(), /GitHub token:\n {4}✗ GitHub refused the token\n {2}GitHub token:\n {4}✓/);
    assert.equal(t.output().match(/Make a token at/g)?.length, 1);
    assert.equal(readFileSync(t.bot, 'utf8'), botText());
    assert.equal(t.token(), TOKEN);
  });

  test('after a refused password nothing that shows is asked, unless Enter asks for it', async () => {
    const other = 'other-bot@gatebolt.com';
    const t = bare({
      answers: [...LOG_IN.slice(0, 2), 'bad-password', '', '', other, 'bad-password', PASSWORD, TOKEN],
      refused: ['bad-password'],
    });
    const hidden: string[] = [];
    const { secret } = t.vm.term;
    t.vm.term.secret = async (question, options) => {
      const answer = await secret(question, options);
      hidden.push(answer);
      return answer;
    };
    assert.equal(await install(t), 0, t.output());
    assert.deepEqual(hidden, ['bad-password', '', 'bad-password', PASSWORD, TOKEN]);
    assert.match(
      t.output(),
      /or press Enter to change the email or URL:\n {2}Kaneo URL \[https:\/\/kaneo\.test\]:\n {2}AI Snr Dev's email \[ai-snr-dev@gatebolt\.com\]:\n {2}AI Snr Dev's password:\n/,
    );
    assert.equal(readFileSync(t.bot, 'utf8'), botText({ email: other }));
  });

  test('an address that is no good is asked for first', async () => {
    const t = bare({
      answers: ['https://wrong.test', EMAIL, PASSWORD, KANEO, '', PASSWORD, TOKEN],
      kaneo: () => (t.asked.at(-1)!.url.startsWith('https://wrong.test') ? new TypeError('fetch failed') : undefined),
    });
    assert.equal(await install(t), 0, t.output());
    assert.match(
      t.output(),
      /✗ can't reach Kaneo at https:\/\/wrong\.test\n[^]*\n {2}Kaneo URL \[https:\/\/wrong\.test\]:\n/,
    );
    assert.equal(readFileSync(t.bot, 'utf8'), botText());
  });

  test('what Kaneo refuses is told in plain words, and asked for again', async () => {
    const fix = 'Fix: in temper install, give the address Kaneo is set up with';
    for (const [answer, said, again = [PASSWORD]] of [
      [
        refusal(403, 'EMAIL_NOT_VERIFIED'),
        "✗ ai-snr-dev@gatebolt.com isn't marked verified in Kaneo, so Kaneo won't sign it in\n" +
          "      Fix: mark it verified in Kaneo's admin panel\n",
      ],
      [
        refusal(403, 'INVALID_ORIGIN'),
        `✗ Kaneo doesn't trust the address https://kaneo.test\n      ${fix}`,
        [...SAME, PASSWORD],
      ],
      [refusal(403, 'BANNED_USER'), '✗ Kaneo refused the sign-in as ai-snr-dev@gatebolt.com: BANNED_USER\n'],
    ] as [Response, string, string[]?][]) {
      let first: Response | undefined = answer;
      const kaneo: Route = (path) => {
        const now = path === SIGN_IN ? first : undefined;
        if (now) first = undefined;
        return now;
      };
      const t = bare({ answers: [...LOG_IN, ...again, TOKEN], kaneo });
      assert.equal(await install(t), 0, t.output());
      assert.ok(t.output().includes(`    ${said}`), t.output());
      assert.deepEqual(t.answers, []);
    }
  });

  test('a placeholder, or no email address at all, is not taken for the email', async () => {
    const wrong = ['bot@example.com', 'bot@mail.example.net', 'bot@example.org', 'bot', ''];
    const t = bare({ answers: [KANEO, ...wrong, EMAIL, PASSWORD, TOKEN] });
    assert.equal(await install(t), 0, t.output());
    assert.match(t.stderr(), /^ {2}bot@example\.com is a placeholder address, not AI Snr Dev's own$/m);
    assert.match(t.stderr(), /^ {2}"bot" is not an email address$/m);
    assert.equal(t.stderr().split('\n').length, wrong.length);
    assert.ok(t.asked.filter((a) => a.url.endsWith(SIGN_IN)).every((a) => a.body?.email === EMAIL));
  });

  test('a bot that is in no workspace yet is fine, and what is next is said', async () => {
    const kaneo: Route = (path) => (path === '/api/workspace' ? json([]) : undefined);
    const t = bare({ answers: [...LOG_IN, TOKEN], kaneo });
    assert.equal(await install(t), 0, t.output());
    assert.match(
      t.output(),
      /\n {4}✓ signed in as AI Snr Dev; no board yet\. Run \/temper:setup in a repo to invite it\n/,
    );
    assert.ok(!t.asked.some((a) => a.url.includes('invitation')));
  });

  test('a watch entry that matches no board is shown, and the install goes on', async () => {
    const watch = (t: Bare) => {
      mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
      writeFileSync(join(t.home, '.config', 'temper', 'watch.json'), '{"watch": ["*/NOPE"]}');
    };
    const bad =
      /✗ \*\/NOPE: no board NOPE in any workspace the bot has joined\n {6}Fix: correct the watch list with temper boards/;
    const fresh = bare({ answers: [...LOG_IN, TOKEN] });
    watch(fresh);
    assert.equal(await install(fresh), 0, fresh.output());
    assert.match(fresh.output(), bad);

    const stored = bare({ answers: [TOKEN] });
    saveBot(stored.home);
    watch(stored);
    assert.equal(await install(stored), 0, stored.output());
    assert.match(stored.output(), bad);

    const fine = bare({ answers: [...LOG_IN, TOKEN] });
    assert.equal(await install(fine), 0, fine.output());
    assert.doesNotMatch(fine.output(), /correct the watch list/);
  });

  test('it signs in once, leaves no session behind, and hides the one it had', async () => {
    const t = bare({ token: TOKEN, answers: [...LOG_IN, '', NEW_TOKEN] });
    assert.equal(await install(t), 0, t.output());
    assert.equal(t.asked.filter((a) => a.url.endsWith(SIGN_IN)).length, 1);
    assert.equal(t.open(), 0);
    assert.ok([PASSWORD, SESSION].every((secret) => t.vm.secrets.includes(secret)));
  });

  test('a token that can not read every repo is used only with a Yes', async () => {
    const github: Route = (path) => (path.startsWith('/repos/gatebolt/new-app') ? json({}, 404) : undefined);
    const t = bare({ answers: [...LOG_IN, TOKEN, '', NEW_TOKEN, 'y'], github });
    assert.equal(await install(t), 0, t.output());
    assert.match(
      t.output(),
      /can read 2 of 3 linked repos\n {2}✗ gatebolt\/new-app: .*\n {6}Fix: .*\n {2}Use it all the same\?/,
    );
    assert.equal(t.token(), NEW_TOKEN);
  });

  test('Ctrl-C at any question leaves the VM as it was', async () => {
    const sequences = [
      [new Cancelled()],
      [KANEO, new Cancelled()],
      [KANEO, EMAIL, new Cancelled()],
      [...LOG_IN, new Cancelled()],
    ];
    for (const answers of sequences) {
      const t = bare({ answers, plugins: [] });
      const before = t.files();
      assert.equal(await install(t), 130);
      assert.deepEqual(t.did(), []);
      assert.deepEqual(t.files(), before);
    }
  });

  test('--paused writes the pause of the user before the first start', async () => {
    const t = bare({ answers: [...LOG_IN, TOKEN] });
    const { run } = t.vm;
    let atStart: unknown;
    t.vm.run = (cmd, args, options) => {
      if (args[1] === 'enable') atStart = readPause(t.home);
      return run(cmd, args, options);
    };
    assert.equal(await install(t, '--paused'), 0);
    assert.deepEqual(atStart, { since: SINCE, by: 'user' });
    assert.equal(readPause(t.home)?.by, 'user');
    assert.match(t.output(), /✓ Watcher started\n {2}Paused: no new card starts until temper resume\.\n\nDone\./);
  });

  test('a watcher that does not stay up is an error, with the journal', async () => {
    const t = bare({ answers: [...LOG_IN, TOKEN] });
    onSleep(t, [() => {}, () => void (t.state.active = 'activating')]);
    assert.equal(await install(t), 1);
    assert.match(t.stderr(), /^temper is installed, but the watcher doesn't stay up\.\n[^]*Kaneo rejected the key/);
    assert.doesNotMatch(t.output(), /Done\./);
  });

  test('a service that can not be switched on is an error that says what to do', async () => {
    const t = bare({ answers: [...LOG_IN, TOKEN] });
    const { run } = t.vm;
    t.vm.run = (cmd, args, options) =>
      args[1] === 'enable'
        ? Promise.resolve({ status: 1, stdout: '', stderr: 'Access denied' })
        : run(cmd, args, options);
    assert.equal(await install(t), 1);
    assert.match(t.stderr(), /couldn't be switched on: .*Access denied\nOnce that is put right: temper install$/);
  });

  test('Ctrl-C while it is being set up finishes first', async () => {
    const t = bare({ answers: [...LOG_IN, TOKEN] });
    onSleep(t, [() => t.cancel()]);
    assert.equal(await install(t), 130);
    assert.deepEqual([t.state.enabled, t.state.active], [true, 'active']);
    assert.match(t.output(), /✓ Watcher started/);
  });

  test('no secret is printed', async () => {
    const t = bare({
      answers: [KANEO, EMAIL, 'bad-password', PASSWORD, 'bad-token', TOKEN],
      refused: ['bad-password', 'bad-token'],
    });
    assert.equal(await install(t), 0);
    for (const secret of ['bad-password', PASSWORD, 'bad-token', TOKEN]) assert.ok(!t.output().includes(secret));
    assert.ok(t.order().every((call) => !/bot-password|github_pat|bad-/.test(call)));
  });
});

// Has each call that starts like this end as `then` says, until the test puts it back.
function breakAt(
  t: Bare,
  call: string,
  then: () => Promise<never> | { status: number; stdout: string; stderr: string },
) {
  const { run } = t.vm;
  t.vm.run = async (cmd, args, options) =>
    [basename(cmd), ...args].join(' ').startsWith(call) ? then() : run(cmd, args, options);
  return () => void (t.vm.run = run);
}
const denied = () => ({ status: 1, stdout: '', stderr: 'Access denied' });
// As if the process ended there: nothing after the call happens.
const killed = () => Promise.reject(new Error('killed'));
const RELOAD = 'systemctl --user daemon-reload';
const ENABLE = 'systemctl --user enable';

describe('an install that did not finish', { concurrency: 4 }, () => {
  const first = { answers: [...LOG_IN, TOKEN] };
  // After the failure, whatever it was: status names it, and the next install asks nothing and ends with a live watcher.
  async function isFinishedByTheNext(t: Bare, restore: () => void) {
    restore();
    assert.deepEqual(t.answers, []);
    await main(['status'], t.vm);
    assert.match(t.output(), /✗ The last temper install wasn't finished\n {6}Fix: temper install/);
    assert.equal(await install(t), 0, t.output());
    assert.doesNotMatch(t.output(), /Already set up|The watcher is stopped/);
    assert.deepEqual([t.state.enabled, t.state.active], [true, 'active']);
    const before = t.output().length;
    await main(['status'], t.vm);
    assert.doesNotMatch(t.output().slice(before), /wasn't finished/);
  }

  test('since systemd could not read the new unit', async () => {
    const t = bare(first);
    const restore = breakAt(t, RELOAD, denied);
    assert.equal(await install(t), 1);
    await isFinishedByTheNext(t, restore);
  });

  test('since the service could not be switched on', async () => {
    const t = bare(first);
    const restore = breakAt(t, ENABLE, denied);
    assert.equal(await install(t), 1);
    await isFinishedByTheNext(t, restore);
  });

  test('since it was killed with --paused before the service was switched on', async () => {
    const t = bare(first);
    const restore = breakAt(t, ENABLE, killed);
    await install(t, '--paused');
    await isFinishedByTheNext(t, restore);
    assert.equal(readPause(t.home)?.by, 'user');
  });

  test('since it was killed before the service was switched on, with the report of an earlier watcher about', async () => {
    const t = bare(first);
    t.report({ version: VERSION, current: null, watcherPaused: null });
    const restore = breakAt(t, ENABLE, killed);
    await install(t);
    await isFinishedByTheNext(t, restore);
  });

  test('with a new password saved that the running watcher does not use yet', async () => {
    const t = await running({ answers: [NEW_PASSWORD], refused: [PASSWORD] });
    const restore = breakAt(t, RELOAD, denied);
    assert.equal(await install(t), 1);
    assert.match(readFileSync(t.bot, 'utf8'), new RegExp(NEW_PASSWORD));
    assert.deepEqual(t.did(), []);
    await isFinishedByTheNext(t, restore);
    assert.equal(t.did().at(-1), 'systemctl --user restart temper-watch');
  });

  test('with --paused, the next one without it is paused too, wherever the first ended', async () => {
    const plugin = 'claude plugin install superpowers';
    for (const call of [plugin, `gh ${LOGIN}`, RELOAD]) {
      const t = bare({ answers: [...LOG_IN, TOKEN, ...LOG_IN, TOKEN], plugins: [] });
      const restore = breakAt(t, call, denied);
      assert.equal(await install(t, '--paused'), 1);
      restore();
      let atStart: string | undefined;
      const { run } = t.vm;
      t.vm.run = (cmd, args, options) => {
        if (args[1] === 'enable') atStart = readPause(t.home)?.by;
        return run(cmd, args, options);
      };
      assert.equal(await install(t), 0, t.output());
      assert.equal(atStart, 'user', call);
      assert.equal(readPause(t.home)?.by, 'user', call);
    }
  });

  test('with --paused, a resume before the next one counts', async () => {
    const t = bare(first);
    const restore = breakAt(t, RELOAD, denied);
    await install(t, '--paused');
    restore();
    assert.equal(await main(['resume'], t.vm), 0);
    assert.equal(await install(t), 0);
    assert.equal(readPause(t.home), null);
  });

  test('a watcher that does not stay up leaves it unfinished', async () => {
    const t = bare(first);
    onSleep(t, [() => {}, () => void (t.state.active = 'activating')]);
    assert.equal(await install(t), 1);
    assert.equal(existsSync(markFile(t.home)), true);
  });

  test('a service that temper stop switched off, before or after it, stays off', async () => {
    const before = await running({ answers: [NEW_PASSWORD], refused: [PASSWORD] });
    Object.assign(before.state, { enabled: false, active: 'inactive' });
    const after = bare(first);
    for (const [t, call] of [
      [before, RELOAD],
      [after, ENABLE],
    ] as [Bare, string][]) {
      const restore = breakAt(t, call, denied);
      assert.equal(await install(t), 1);
      restore();
      assert.equal(await main(['stop'], t.vm), 0);
      assert.equal(await install(t), 0, t.output());
      assert.deepEqual([t.state.enabled, t.state.active], [false, 'inactive']);
      assert.match(t.output(), /\n {2}The watcher is stopped: temper start switches it back on\.\n\nDone\./);
      assert.equal(existsSync(markFile(t.home)), false);
    }
  });

  test('a token that it was given is not offered as the sign-in of the user', async () => {
    const t = bare(first);
    const restore = breakAt(t, RELOAD, denied);
    await install(t);
    rmSync(t.unit, { force: true });
    restore();
    assert.equal(await install(t), 0, t.output());
    assert.doesNotMatch(t.output(), /Use this sign-in/);
  });

  test("one that ended before the token was saved still offers the user's own sign-in", async () => {
    const t = bare({
      token: TOKEN,
      answers: [...LOG_IN, 'y', ...LOG_IN, 'y'],
      plugins: [],
      claudeDoes: {
        'plugin install superpowers@claude-plugins-official --scope user': '[ -e "$HOME/go" ] || exit 1',
      },
    });
    assert.equal(await install(t), 1);
    writeFileSync(join(t.home, 'go'), '');
    assert.equal(await install(t), 0, t.output());
    assert.equal(t.output().match(/Use this sign-in/g)?.length, 2);
  });

  test('nothing changed leaves no mark', async () => {
    const t = await old();
    onSleep(t, [() => t.cancel()]);
    assert.equal(await install(t), 130);
    assert.equal(existsSync(markFile(t.home)), false);
  });
});

describe('a gh that is signed in already', { concurrency: 4 }, () => {
  const QUESTION = 'gh is signed in as watcher. Use this sign-in for the watcher?';

  test('is offered by its account, once tested, and kept with a Yes', async () => {
    const t = bare({ token: TOKEN, answers: [...LOG_IN, 'y'] });
    assert.equal(await install(t), 0, t.output());
    assert.match(
      t.output(),
      /\n {2}A token just for the watcher, with only the linked repos, is safer than your own sign-in\.\n/,
    );
    assert.ok(t.output().includes(`${QUESTION}\n    ✓ can read all 3 linked repos\n`), t.output());
    assert.deepEqual(
      t.calls('gh').filter((c) => c.args[1] === 'login'),
      [],
    );
    assert.equal(t.token(), TOKEN);
  });

  test('No leads to the token prompt, and only its answer replaces it', async () => {
    const t = bare({ token: TOKEN, answers: [...LOG_IN, '', NEW_TOKEN] });
    assert.equal(await install(t), 0, t.output());
    assert.match(t.output(), /The token you give takes the place of gh's sign-in\.\n/);
    assert.equal(t.token(), NEW_TOKEN);
    const cancelled = bare({ token: TOKEN, answers: [...LOG_IN, '', new Cancelled()] });
    assert.equal(await install(cancelled), 130);
    assert.equal(cancelled.token(), TOKEN);
  });

  test('one that fails the test is not offered, and why is said', async () => {
    const t = bare({ token: TOKEN, answers: [...LOG_IN, NEW_TOKEN], refused: [TOKEN] });
    assert.equal(await install(t), 0, t.output());
    assert.match(t.output(), /\n {2}gh is signed in, but the watcher can't use that: GitHub refused the token\n/);
    assert.ok(!t.output().includes('Use this sign-in'));
  });

  test('one in a keyring is a problem that only the user puts right, whether there is a service or not', async () => {
    const programs = { gh: gh.replace(GH['auth status --hostname github.com'], IN_KEYRING) };
    for (const t of [bare({ token: TOKEN, programs }), await running({ programs })]) {
      const before = t.files();
      assert.equal(await install(t), 1);
      assert.ok(
        t.output().endsWith(`
  ✗ gh keeps its sign-in as watcher in a keyring, which the watcher's service can't rely on
      Fix: gh auth logout, then run temper install again and give the watcher a token of its own
Nothing was changed. Fix this and run temper install again.`),
        t.output(),
      );
      assert.deepEqual(t.did(), []);
      assert.deepEqual(t.files(), before);
      assert.doesNotMatch(t.output(), /Kaneo URL|GitHub token:/);
    }
  });

  test('a gh that does not say where its token is kept is taken as it is', async () => {
    for (const says of ["echo 'something else'", 'exit 1']) {
      const programs = { gh: gh.replace(GH['auth status --hostname github.com'], says) };
      const t = bare({ token: TOKEN, answers: [...LOG_IN, 'y'], programs });
      assert.equal(await install(t), 0, t.output());
      assert.ok(!t.did().some((call) => call.includes('login')));
    }
  });

  test('a gh that gives no answer is not taken for one without a token', async () => {
    const t = bare({ token: TOKEN });
    const { run } = t.vm;
    t.vm.run = (cmd, args, options) =>
      args.includes('token')
        ? Promise.resolve({ status: 124, stdout: '', stderr: 'gh gave no answer' })
        : run(cmd, args, options);
    assert.equal(await install(t), 1);
    assert.match(t.output(), /can't read the GitHub token: gh gave no answer\nNothing was changed\./);
  });
});

describe('temper install again', { concurrency: 4 }, () => {
  test('with nothing to do it says so in one line, and touches nothing', async () => {
    const t = await running();
    const before = t.files();
    assert.equal(await install(t), 0);
    assert.match(t.output(), READY);
    assert.deepEqual(t.did(), []);
    assert.deepEqual(t.files(), before);
  });

  test('a pinned marketplace is moved only once the card being built is done', async () => {
    const t = await running({ claudeDoes: REPINS });
    writeFileSync(
      join(t.home, 'marketplaces.json'),
      JSON.stringify([MARKETPLACES[0], { ...MARKETPLACES[1], ref: 'main' }, MARKETPLACES[2]]),
    );
    t.report({ version: VERSION, current: CARD, watcherPaused: null });
    onSleep(t, [
      () => {
        assert.deepEqual(t.did(), []);
        assert.equal(readPause(t.home)?.by, 'install');
      },
      () => idle(t),
    ]);
    assert.equal(await install(t), 0, t.output());
    assert.match(t.output(), /Waiting for LINK-20 to finish\. Ctrl-C to cancel\.\n/);
    assert.deepEqual(t.did().slice(0, 3), [
      REMOVE_OPENHANDS,
      ADD_OPENHANDS,
      PUT('plain-english-content@openhands-extensions'),
    ]);
    assert.equal(readPause(t.home), null);
  });

  test('a password or token that no longer works is asked for again, alone', async () => {
    const bot = await running({ answers: [NEW_PASSWORD], refused: [PASSWORD] });
    assert.equal(await install(bot), 0, bot.output());
    assert.match(
      bot.output(),
      /✗ Kaneo: Kaneo refused the sign-in as .*: the email or the password is wrong\n {2}AI Snr Dev's password, or press Enter to change the email or URL:\n/,
    );
    assert.equal(readFileSync(bot.bot, 'utf8'), botText({ password: NEW_PASSWORD }));
    assert.match(bot.output(), /✓ GitHub token: can read all 3 linked repos\n/);
    assert.equal(bot.did().at(-1), 'systemctl --user restart temper-watch');

    const token = await running({ answers: [NEW_TOKEN], refused: [TOKEN] });
    assert.equal(await install(token), 0, token.output());
    assert.match(token.output(), /✗ GitHub token: GitHub refused the token\n/);
    assert.doesNotMatch(token.output(), /Use this sign-in/);
    assert.equal(token.token(), NEW_TOKEN);
    // The watcher uses a new token at once.
    assert.deepEqual(token.did(), [`gh ${LOGIN}`]);
  });

  test('a sign-in file that others can read is named, and replaced by one they can not', async () => {
    const t = await running({ answers: [KANEO, EMAIL, NEW_PASSWORD] });
    rmSync(t.bot);
    writeFileSync(t.bot, botText(), { mode: 0o644 });
    assert.equal(await install(t), 0, t.output());
    assert.match(t.output(), /✗ Kaneo: .*mode 0644/);
    assert.equal(statSync(t.bot).mode & 0o777, 0o600);
  });

  test('a stored secret that can not be tested now is neither asked for nor replaced', async () => {
    const down = () => new TypeError('fetch failed');
    const unverified: Route = (path) => (path === SIGN_IN ? refusal(403, 'EMAIL_NOT_VERIFIED') : undefined);
    const busy: Route = (path) => (path === SIGN_IN ? refusal(429, 'RATE_LIMITED') : undefined);
    for (const [options, said] of [
      [{ kaneo: down }, /can't reach Kaneo at https:\/\/kaneo\.test/],
      [{ kaneo: unverified }, /isn't marked verified in Kaneo.*\n {6}Fix: mark it verified in Kaneo's admin panel/],
      [{ kaneo: busy }, /! can't tell whether AI Snr Dev can sign in: Kaneo is limiting sign-ins/],
      [{ github: down }, /can't tell whether the GitHub token works: can't reach GitHub/],
    ] as [Options, RegExp][]) {
      const t = await running(options);
      assert.equal(await install(t), 1);
      assert.match(t.output(), said);
      assert.match(t.output(), /Nothing was changed\./);
      assert.equal(/after rm ~\/\.config\/temper\/kaneo-bot if Kaneo has moved/.test(t.output()), 'kaneo' in options);
      assert.deepEqual(t.did(), []);
    }
  });

  test('a service that temper stop switched off stays off', async () => {
    const same = await running();
    Object.assign(same.state, { enabled: false, active: 'inactive' });
    assert.equal(await install(same), 0);
    assert.equal(
      same.output(),
      'Checking this VM…\nAlready set up, and nothing was changed. The watcher is stopped: temper start switches it back on.',
    );
    const changed = await running({ answers: [NEW_PASSWORD], refused: [PASSWORD] });
    Object.assign(changed.state, { enabled: false, active: 'inactive' });
    assert.equal(await install(changed), 0, changed.output());
    assert.deepEqual([changed.state.enabled, changed.state.active], [false, 'inactive']);
    assert.match(changed.output(), /\n {2}The watcher is stopped: temper start switches it back on\.\n/);
  });

  test('a service that failed, is not enabled, or runs another version is put right', async () => {
    for (const [what, change] of [
      ['failed', (t: Bare) => void (t.state.active = 'failed')],
      ['not enabled', (t: Bare) => void (t.state.enabled = false)],
      [
        'another version',
        (t: Bare) => t.report({ version: '0.1.0', current: null, watcherPaused: { since: SINCE, idle: true } }),
      ],
    ] as [string, (t: Bare) => void][]) {
      const t = await running();
      change(t);
      assert.equal(await install(t), 0, t.output());
      assert.deepEqual([t.state.enabled, t.state.active], [true, 'active'], what);
      assert.equal(t.did().at(-1), 'systemctl --user restart temper-watch', what);
    }
  });

  test('what a killed install left is finished, and its pause lifted', async () => {
    const t = await running();
    writeFileSync(statePaths(t.home).pause, JSON.stringify({ since: SINCE, by: 'install', pid: 0 }));
    assert.equal(isLeftBy(t.home, 'install'), true);
    assert.equal(await install(t), 0, t.output());
    assert.equal(readPause(t.home), null);
    assert.equal(t.did().at(-1), 'systemctl --user restart temper-watch');
  });

  test('a pause that another command left is lifted, and what it left undone done', async () => {
    for (const by of ['rotate', 'update', 'prune']) {
      const t = await running();
      writeFileSync(statePaths(t.home).pause, JSON.stringify({ since: SINCE, by, pid: 0 }));
      assert.equal(await install(t), 0, t.output());
      assert.equal(readPause(t.home), null, by);
      assert.equal(t.did().at(-1), 'systemctl --user restart temper-watch', by);
    }
  });

  test('--paused pauses a watcher that needs nothing else, without a restart', async () => {
    const t = await running();
    assert.equal(await install(t, '--paused'), 0);
    assert.equal(readPause(t.home)?.by, 'user');
    assert.deepEqual(t.did(), []);
    assert.match(t.output(), /Paused: no new card starts until temper resume\./);
    assert.equal(await install(t, '--paused'), 0);
    assert.match(t.output(), /Nothing was changed\. Still paused since 12:00: [^\n]*$/);
  });

  test("the user's own pause stays", async () => {
    const t = await running({ answers: [NEW_PASSWORD], refused: [PASSWORD] });
    const before = writePause(t.home, 'user', () => NOON - 60_000);
    idle(t);
    assert.equal(await install(t), 0);
    assert.deepEqual(readPause(t.home), before);
    assert.match(t.output(), /Still paused since 11:59/);
  });
});

test('install checks GitHub only for watched boards', async () => {
  const spaces: Space[] = [
    {
      id: 'ws1',
      name: 'GateBolt',
      projects: [
        { id: 'p1', name: 'Links', slug: 'LINKS', description: 'GitHub: gatebolt/links' },
        { id: 'p2', name: 'Site', slug: 'SITE', description: 'GitHub: gatebolt/site' },
      ],
    },
  ];
  const t = await running({ spaces, repos: ['gatebolt/links', 'gatebolt/site'] });
  const file = join(t.home, '.config', 'temper', 'watch.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ watch: ['GateBolt/LINKS'] }));
  assert.equal(await install(t), 0, t.output());
  const repos = t.asked.filter((a) => a.url.startsWith('https://api.github.com/repos/'));
  assert.ok(repos.length > 0);
  assert.ok(
    repos.every((a) => a.url.includes('/repos/gatebolt/links')),
    repos.map((a) => a.url).join('\n'),
  );
});

test('variables of this shell that the service lacks are warned about, by name only', async () => {
  const PROXY = 'http://me:pw@proxy.test:8080/?a&b';
  const env = { HTTPS_PROXY: PROXY, no_proxy: 'x.test', NODE_USE_ENV_PROXY: '1' };
  const t = await running({ env });
  assert.equal(await install(t), 0);
  assert.match(
    t.output(),
    / {2}! HTTPS_PROXY is set in this shell, but the watcher's service doesn't see it\n {6}Fix: put it in ~\/\.config\/environment\.d\/temper\.conf, /,
  );
  assert.match(t.output(), /! no_proxy is set/);
  assert.match(t.output(), /! NODE_USE_ENV_PROXY is set/);
  assert.match(t.output(), /\nAlready set up/);
  assert.doesNotMatch(t.output(), /proxy\.test|me:pw/);
  writeFileSync(join(t.home, 'manager-env'), `HTTPS_PROXY=$'${PROXY}'\nNO_PROXY=x.test\nNODE_USE_ENV_PROXY=1\n`);
  const before = t.output().length;
  assert.equal(await install(t), 0);
  assert.doesNotMatch(t.output().slice(before), /is set in this shell/);
  writeFileSync(join(t.home, 'manager-env'), 'HTTPS_PROXY=http://other.test\nNO_PROXY=x.test\nNODE_USE_ENV_PROXY=1\n');
  await main(['status'], t.vm);
  assert.match(
    t.output().slice(before),
    /! HTTPS_PROXY is set in this shell, but the watcher's service has another value\n/,
  );
  assert.doesNotMatch(t.output(), /other\.test|proxy\.test/);
});

describe('a watcher whose unit runs another copy of temper', { concurrency: 4 }, () => {
  test('is waited for, then rewritten and restarted, with its state, clones and sign-in untouched', async () => {
    const t = await old();
    const clone = join(cloneDir(t.home, 'gatebolt/links'), 'README.md');
    const card = join(statePaths(t.home).cards, 'LINK-20.json');
    for (const file of [clone, card]) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, 'kept');
    }
    const bot = readFileSync(t.bot, 'utf8');
    onSleep(t, [
      () => {
        assert.match(readFileSync(t.unit, 'utf8'), /temper-watch" "run"/);
        assert.equal(readPause(t.home)?.by, 'install');
      },
      () => idle(t),
    ]);
    assert.equal(await install(t), 0, t.output());
    assert.equal(
      t.output(),
      `Checking this VM…
  ✓ All checks passed
  ✓ Kaneo: signed in as AI Snr Dev, 3 linked boards
  ✓ GitHub token: can read all 3 linked repos
  ✓ Superpowers, Matt's skills, Plain English, and Avoid AI writing installed
Waiting for LINK-20 to finish. Ctrl-C to cancel.
To not wait, run it again with --now: the card is cut off and built again later.
  ✓ Watcher restarted, on temper ${VERSION}

Done. temper status shows how it's doing.`,
    );
    assert.ok(readFileSync(t.unit, 'utf8').includes(`"${ROOT}/bin/temper" "run"`));
    assert.deepEqual(t.did(), [
      'systemctl --user daemon-reload',
      'systemctl --user daemon-reload',
      'systemctl --user enable --now temper-update.timer',
      'systemctl --user restart temper-watch',
    ]);
    assert.deepEqual([readFileSync(clone, 'utf8'), readFileSync(card, 'utf8')], ['kept', 'kept']);
    assert.equal(readFileSync(t.bot, 'utf8'), bot);
    assert.equal(readPause(t.home), null);
  });

  test('--now does not wait', async () => {
    const t = await old();
    assert.equal(await install(t, '--now'), 0);
    assert.doesNotMatch(t.output(), /Waiting/);
    assert.equal(t.did().at(-1), 'systemctl --user restart temper-watch');
  });

  test('one that is switched off is rewritten and stays off', async () => {
    const t = await old();
    Object.assign(t.state, { enabled: false, active: 'inactive' });
    assert.equal(await install(t), 0);
    assert.ok(readFileSync(t.unit, 'utf8').includes(`"${ROOT}/bin/temper" "run"`));
    assert.equal(t.state.active, 'inactive');
  });

  test('Ctrl-C while it waits leaves the service and the sign-in as they were', async () => {
    const t = await old({ answers: [NEW_PASSWORD], refused: [PASSWORD] });
    const [unit, bot] = [t.unit, t.bot].map((file) => readFileSync(file, 'utf8'));
    onSleep(t, [() => t.cancel()]);
    assert.equal(await install(t), 130);
    assert.deepEqual(
      [t.unit, t.bot].map((file) => readFileSync(file, 'utf8')),
      [unit, bot],
    );
    assert.deepEqual(t.did(), []);
    assert.equal(readPause(t.home), null);
  });
});

describe("a VM with the user's own Kaneo key file", { concurrency: 4 }, () => {
  const KEY_TEXT = `url=${KANEO}\nkey=kaneo-key-1\n`;
  const upgraded = async (options: Options) => {
    const t = await old(options);
    rmSync(t.bot);
    const key = join(dirname(t.bot), 'kaneo');
    writeFileSync(key, KEY_TEXT, { mode: 0o600 });
    idle(t);
    return { ...t, key };
  };

  test('is asked for the sign-in, with the url it has, and keeps its key file', async () => {
    const t = await upgraded({ answers: ['', EMAIL, PASSWORD] });
    assert.equal(await install(t), 0, t.output());
    assert.match(t.output(), /\n {2}Kaneo URL \[https:\/\/kaneo\.test\]:\n {2}AI Snr Dev's email:\n/);
    assert.equal(readFileSync(t.bot, 'utf8'), botText());
    assert.equal(readFileSync(t.key, 'utf8'), KEY_TEXT);
    assert.doesNotMatch(t.output(), /your own Kaneo key/);
  });

  test('without a terminal it says what is missing', async () => {
    const t = await upgraded({ tty: false });
    assert.equal(await install(t), 1);
    assert.match(t.output(), /\n {2}the Kaneo URL, and AI Snr Dev's email and password$/);
  });
});

describe('without a terminal', { concurrency: 4 }, () => {
  test('a missing secret stops it before anything is changed, and is named', async () => {
    const none = bare({ tty: false, plugins: [] });
    const before = none.files();
    assert.equal(await install(none), 1);
    assert.match(
      none.output(),
      /Nothing was changed\..*terminal.*\n {2}the Kaneo URL, and AI Snr Dev's email and password\n {2}a GitHub token$/,
    );
    assert.deepEqual(none.did(), []);
    assert.deepEqual(none.files(), before);

    const signedIn = bare({ tty: false, token: TOKEN });
    saveBot(signedIn.home);
    assert.equal(await install(signedIn), 1);
    assert.match(signedIn.output(), /\n {2}a GitHub token, or your Yes to the sign-in that gh has$/);

    const refused = await running({ tty: false, refused: [TOKEN] });
    assert.equal(await install(refused), 1);
    assert.match(refused.output(), /\n {2}a GitHub token: GitHub refused the token$/);
  });

  test('with both secrets there it needs none', async () => {
    const t = await old({ tty: false });
    idle(t);
    assert.equal(await install(t), 0, t.output());
    assert.ok(readFileSync(t.unit, 'utf8').includes(`"${ROOT}/bin/temper" "run"`));
  });
});

test("the unit names claude by its own folder, not fnm's for one shell, and keeps claude's own link", async () => {
  const t = bare({ answers: [...LOG_IN, TOKEN], programs: { claude: GONE } });
  const base = dirname(t.home);
  const own = join(base, 'node-v24', 'bin');
  putPrograms(join(base, 'versions'), { claude: claude(), systemctl: GONE });
  mkdirSync(own, { recursive: true });
  symlinkSync(join(base, 'versions', 'claude'), join(own, 'claude'));
  mkdirSync(join(base, 'fnm_multishells'));
  const shell = join(base, 'fnm_multishells', '123_456');
  symlinkSync(dirname(own), shell);
  t.vm.env.PATH = `${shell}/bin:${t.vm.env.PATH}`;
  assert.equal(await install(t), 0, t.output());
  const unit = readFileSync(t.unit, 'utf8');
  assert.ok(unit.includes(`"--claude" "${own}/claude"\n`), unit);
  assert.doesNotMatch(unit, /fnm_multishells/);
});
