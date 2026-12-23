import assert from 'node:assert/strict';
import { chmodSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { whileIdle } from '../lib/vm/drain.ts';
import { lockHolder } from '../lib/vm/lock.ts';
import { main } from '../lib/vm/main.ts';
import { readPause, writePause } from '../lib/vm/pause.ts';
import { enable, incompleteFile, unitPath, writeUnit } from '../lib/vm/service.ts';
import { Cancelled } from '../lib/vm/terminal.ts';
import { GH, GONE, IN_KEYRING, NOON, ROOT, fakeVm, knows } from './helpers/fake-vm.ts';
import { BOT, SIGN_IN, botText, json, refusal, repoBody, saveBot, web } from './helpers/fake-web.ts';
import type { Route } from './helpers/fake-web.ts';
import { holdLock, temperProcess } from './helpers/temper-process.ts';

process.env.TZ = 'UTC';

const OLD_PASSWORD = BOT.password;
const NEW_PASSWORD = 'bot-password-2';
const OLD_TOKEN = 'github_pat_old';
const NEW_TOKEN = 'github_pat_new';
const BOT_FILE = botText();
const SINCE = '2026-12-17T12:00:00.000Z';
const CARD = { ticket: 'LINK-20', phase: 'tests', startedAt: '2026-12-17T11:48:00.000Z' };
const WAITING = 'Waiting for LINK-20 to finish. Ctrl-C to cancel.';
const NOT_WAITING =
  'To not wait, run it again with --now. The card is cut off: LINK-20 goes to Blocked in Kaneo, and is not built again until you act on its NEEDS YOU comment.';
const IN_ORDER = `Change AI Snr Dev's password in this order, or the card being built stops and goes to Blocked:
  1. temper pause
  2. Wait until temper status says "Building: nothing".
  3. Change the password in Kaneo.
  4. Type it here.
  5. temper resume`;
const LINKED = ['gatebolt/links', 'gatebolt/site', 'gatebolt/new-app'];

// Keeps its token in a file, and fails when a shell's own token reaches it.
const LOGIN = 'auth login --hostname github.com --with-token --insecure-storage';
const keeps = (login = '/bin/cat > "$HOME/gh-token"') =>
  `[ -z "$GH_TOKEN$GITHUB_TOKEN" ] || { echo 'GH_TOKEN is set' >&2; exit 65; }
${knows({ ...GH, 'auth token --hostname github.com': '/bin/cat "$HOME/gh-token"', [LOGIN]: login })}`;

type Options = Parameters<typeof fakeVm>[0] & Parameters<typeof web>[0] & { login?: string };

// A watcher that runs, with an old token and an old password in place.
async function running({ repos = LINKED, kaneo, github, login, programs, ...options }: Options = {}) {
  const net = web({ repos, kaneo, github });
  const t = fakeVm({ fetch: net.fetch, programs: { gh: keeps(login), ...programs }, ...options });
  await writeUnit(t.vm, join(t.vm.env.PATH!, 'claude'));
  await enable(t.vm);
  const bot = saveBot(t.home);
  writeFileSync(join(t.home, 'gh-token'), OLD_TOKEN);
  t.report({ version: '0.17.0', current: null, watcherPaused: null });
  return {
    ...t,
    bot,
    asked: net.asked,
    token: () => readFileSync(join(t.home, 'gh-token'), 'utf8').trim(),
    switched: () => t.order().filter((call) => /^systemctl --user (start|stop|restart|enable|disable) /.test(call)),
  };
}
type Running = Awaited<ReturnType<typeof running>>;

// Runs `then` before the nth sleep from now, as if the world changed while the command waits.
function onSleep(t: Running, steps: (() => void)[]) {
  const { sleep } = t.vm;
  let n = 0;
  t.vm.sleep = (ms, options) => {
    steps[n++]?.();
    return sleep(ms, options);
  };
  return () => n;
}

const acknowledge = (t: Running) =>
  t.report({ version: '0.17.0', current: null, watcherPaused: { since: readPause(t.home)!.since, idle: true } });

const wait = (t: Running, now = false) => whileIdle(t.vm, 'update', { now }, async () => t.vm.out('now'));

function leavePause(t: Running, by: string, pid: number) {
  writeFileSync(statePaths(t.home).pause, JSON.stringify({ since: SINCE, by, pid }));
}

describe('waiting until the watcher is idle', { concurrency: 4 }, () => {
  test('waits for the card, says so once, and lifts its pause', async () => {
    const t = await running();
    t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
    const sleeps = onSleep(t, [
      () => assert.deepEqual(readPause(t.home), { since: SINCE, by: 'update', pid: process.pid }),
      () => {},
      () => acknowledge(t),
    ]);
    await wait(t);
    assert.equal(t.output(), `${WAITING}\n${NOT_WAITING}\nnow`);
    assert.equal(sleeps(), 3);
    assert.equal(readPause(t.home), null);
  });

  test('a card that is built and then lands is told of at each, as --now does something else to it', async () => {
    const t = await running();
    t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
    onSleep(t, [
      () => t.report({ version: '0.17.0', current: { ...CARD, phase: 'land' }, watcherPaused: null }),
      () => acknowledge(t),
    ]);
    await wait(t);
    assert.equal(
      t.output(),
      [
        WAITING,
        NOT_WAITING,
        "Waiting: LINK-20's pull request is being opened. Ctrl-C to cancel.",
        "To not wait, run it again with --now. The card is cut off: LINK-20's pull request is opened once the watcher runs again.",
        'now',
      ].join('\n'),
    );
  });

  test('a landing is waited for too, and named as one', async () => {
    const t = await running();
    t.report({ version: '0.17.0', current: { ...CARD, phase: 'land' }, watcherPaused: null });
    onSleep(t, [() => acknowledge(t)]);
    await wait(t);
    assert.match(t.output(), /^Waiting: LINK-20's pull request is being opened\. Ctrl-C to cancel\.\n/);
  });

  test('no card is not enough: the watcher must have seen this pause, not an earlier one', async () => {
    const t = await running();
    t.report({ version: null, current: null, watcherPaused: { since: '2026-12-17T11:00:00.000Z', idle: true } });
    const sleeps = onSleep(t, [() => {}, () => acknowledge(t)]);
    await wait(t);
    assert.equal(sleeps(), 2);
    assert.equal(t.output(), 'Waiting for the watcher to finish its round (up to a minute). Ctrl-C to cancel.\nnow');
  });

  test('a seen pause is not enough while a card is current', async () => {
    const t = await running();
    t.report({ version: '0.17.0', current: CARD, watcherPaused: { since: SINCE, idle: true } });
    const sleeps = onSleep(t, [() => acknowledge(t)]);
    await wait(t);
    assert.equal(sleeps(), 1);
  });

  test('a watcher that is off, or between restarts, is idle whatever it last reported', async () => {
    for (const active of ['inactive', 'failed', 'activating']) {
      const t = await running();
      t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
      t.state.active = active;
      await wait(t);
      assert.equal(t.output(), 'now', active);
    }
  });

  test('a running watcher without a report is waited for', async () => {
    const t = await running();
    writeFileSync(statePaths(t.home).status, '');
    const sleeps = onSleep(t, [() => acknowledge(t)]);
    await wait(t);
    assert.equal(sleeps(), 1);
  });

  test('when systemctl can not answer nothing is done, and the pause is lifted', async () => {
    const t = await running();
    t.state.fail = 'Failed to connect to bus';
    await assert.rejects(wait(t), /Failed to connect to bus/);
    assert.equal(t.output(), '');
    assert.equal(readPause(t.home), null);
  });

  test('--now does not wait, and still pauses', async () => {
    const t = await running();
    t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
    await whileIdle(t.vm, 'rotate', { now: true }, async () => assert.equal(readPause(t.home)?.by, 'rotate'));
    assert.equal(t.output(), '');
    assert.equal(readPause(t.home), null);
  });

  test("the user's pause is used as it is, and left", async () => {
    const t = await running();
    const before = writePause(t.home, 'user', () => NOON - 60_000);
    acknowledge(t);
    await wait(t);
    assert.deepEqual(readPause(t.home), before);
  });

  test('a pause the user makes their own while it waits is left', async () => {
    const t = await running();
    onSleep(t, [() => void writePause(t.home, 'user', () => NOON), () => acknowledge(t)]);
    await wait(t);
    assert.deepEqual(readPause(t.home), { since: SINCE, by: 'user' });
  });

  test('a pause left by a command that is gone is taken over, with its time', async () => {
    for (const by of ['update', 'rotate', 'prune']) {
      const t = await running();
      leavePause(t, by, 0);
      acknowledge(t);
      await whileIdle(t.vm, 'update', { now: false }, async () => {
        assert.deepEqual(readPause(t.home), { since: SINCE, by: 'update', pid: process.pid });
      });
      assert.equal(readPause(t.home), null);
    }
  });

  test("a pause left under what is now this process's own pid is not taken for a live command", async () => {
    const t = await running();
    leavePause(t, 'prune', process.pid);
    acknowledge(t);
    await wait(t);
    assert.equal(readPause(t.home), null);
  });

  test('the pause is lifted when what was to be done fails', async () => {
    const t = await running();
    const fails = whileIdle(t.vm, 'update', { now: true }, async () => {
      throw new Error('it broke');
    });
    await assert.rejects(fails, /it broke/);
    assert.equal(readPause(t.home), null);
  });

  test('Ctrl-C before anything is done does nothing', async () => {
    const t = await running();
    t.cancel();
    await assert.rejects(wait(t, true), Cancelled);
    assert.equal(t.output(), '');
    assert.equal(readPause(t.home), null);
  });
});

describe('temper rotate github', { concurrency: 4 }, () => {
  test('tests the new token, stores it, and says how to revoke the old one', async () => {
    const t = await running({ answers: [NEW_TOKEN] });
    const before = t.switched();
    assert.equal(await main(['rotate', 'github'], t.vm), 0);
    assert.equal(
      t.output(),
      `The token needs Contents and Pull requests (read and write), Actions and Commit statuses (read) on each linked repo.
Only reading can be tested, so check that it may write.
Paste the new GitHub token:
Testing it… can read all 3 linked repos.
Saved. The watcher uses it from now on.
Now delete the old token: https://github.com/settings/personal-access-tokens`,
    );
    assert.equal(t.token(), NEW_TOKEN);
    const login = t.calls('gh').find((c) => c.args[1] === 'login')!;
    assert.deepEqual(login, { args: LOGIN.split(' '), input: `${NEW_TOKEN}\n` });
    assert.deepEqual(t.switched(), before);
    assert.equal(readPause(t.home), null);
    const github = t.asked.filter((a) => a.url.startsWith('https://api.github.com'));
    assert.deepEqual([...new Set(github.map((a) => a.token))], [`Bearer ${NEW_TOKEN}`]);
  });

  test('a sign-in in a keyring is refused before anything is asked or changed', async () => {
    const t = await running({
      programs: { gh: keeps().replace(GH['auth status --hostname github.com'], IN_KEYRING) },
    });
    assert.equal(await main(['rotate', 'github'], t.vm), 1);
    assert.equal(
      t.output(),
      `  ✗ gh keeps its sign-in as watcher in a keyring, which the watcher's service can't rely on
      Fix: gh auth logout, then temper rotate github
Nothing was saved: the old one stays in use.`,
    );
    assert.equal(t.token(), OLD_TOKEN);
    assert.deepEqual(t.asked, []);
  });

  test("a shell's own token doesn't reach gh, and is named afterwards", async () => {
    for (const name of ['GH_TOKEN', 'GITHUB_TOKEN']) {
      const t = await running({ answers: [NEW_TOKEN], env: { [name]: 'shell-token' } });
      assert.equal(await main(['rotate', 'github'], t.vm), 0, t.output());
      assert.equal(t.token(), NEW_TOKEN);
      assert.ok(t.output().includes(`${name} is set in this shell, where gh uses it in place of the stored one.`));
    }
  });

  test('a token that GitHub refuses, can not be asked about, or that reads no linked repo is not stored', async () => {
    const down: Route = () => new TypeError('fetch failed');
    const refused: Route = () => json({}, 401);
    const none: Route = (path) => (path.startsWith('/repos/') ? json({}, 404) : undefined);
    const limited: Route = (path) => (path.startsWith('/repos/') ? json({ message: 'rate limit' }, 403) : undefined);
    for (const [github, said] of [
      [refused, /^Testing it… GitHub refused the token\.$/m],
      [down, /^Testing it… can't tell whether the GitHub token works: can't reach GitHub\.$/m],
      [none, /^Testing it… it can read none of the linked repos\.$/m],
      [
        limited,
        /^Testing it… it works, but GitHub didn't say whether it can read the linked repos\.\n {2}! gatebolt\/links: .*rate limit/m,
      ],
    ] as [Route, RegExp][]) {
      const t = await running({ answers: [NEW_TOKEN], github });
      assert.equal(await main(['rotate', 'github'], t.vm), 1);
      assert.match(t.output(), said);
      assert.match(t.output(), /\nNothing was saved: the old one stays in use\.$/);
      assert.equal(t.token(), OLD_TOKEN);
      assert.equal(t.calls('gh').filter((c) => c.args[1] === 'login').length, 0);
    }
  });

  test('a token that reads some of the repos is kept only with a Yes', async () => {
    const github: Route = (path) => (path.startsWith('/repos/gatebolt/new-app') ? json({}, 404) : undefined);
    for (const [answer, code, token] of [
      ['y', 0, NEW_TOKEN],
      ['', 1, OLD_TOKEN],
      [new Cancelled(), 130, OLD_TOKEN],
    ] as [string | Error, number, string][]) {
      const t = await running({ answers: [NEW_TOKEN, answer], github });
      assert.equal(await main(['rotate', 'github'], t.vm), code);
      assert.match(
        t.output(),
        /Testing it… can read 2 of 3 linked repos\.\n {2}✗ gatebolt\/new-app: the GitHub token can't read this repo\n {6}Fix: .*\nKeep this one all the same\?/,
      );
      assert.equal(t.token(), token);
    }
  });

  test('a public repo proves nothing: it is named, and is not enough on its own', async () => {
    const open = (path: string) =>
      path === '/repos/gatebolt/site' ? json(repoBody('gatebolt/site', { private: false })) : undefined;
    const some = await running({ answers: [NEW_TOKEN], github: open });
    assert.equal(await main(['rotate', 'github'], some.vm), 0);
    assert.match(
      some.output(),
      /can read 2 of 3 linked repos\. gatebolt\/site is public, so the token's access to it can't be confirmed\.\n/,
    );

    const only: Route = (path) =>
      open(path) ??
      (path.startsWith('/repos/') && !path.startsWith('/repos/gatebolt/site') ? json({}, 404) : undefined);
    const none = await running({ answers: [NEW_TOKEN], github: only });
    assert.equal(await main(['rotate', 'github'], none.vm), 1);
    assert.match(none.output(), /it can read none of the linked repos but the public ones\./);
    assert.equal(none.token(), OLD_TOKEN);
  });

  test('without Kaneo only the token itself is tested, and that is said', async () => {
    const t = await running({ answers: [NEW_TOKEN], kaneo: () => json({}, 500) });
    assert.equal(await main(['rotate', 'github'], t.vm), 0);
    assert.match(t.output(), /Testing it… works, but the linked repos weren't checked: Kaneo couldn't be read\.\n/);
    assert.equal(t.token(), NEW_TOKEN);
  });

  test("a project's wrong GitHub: line doesn't count against the token", async () => {
    const t = await running({ answers: [NEW_TOKEN], repos: ['gatebolt/links', 'a/b/../c'] });
    assert.equal(await main(['rotate', 'github'], t.vm), 0);
    assert.match(t.output(), /can read the linked repo\.\n/);
  });

  test('a gh that fails, or gives back another token, is not called saved', async () => {
    for (const [login, said] of [
      ["echo 'error validating token' >&2; exit 1", /^temper: gh couldn't store the token: error validating token$/m],
      ['true', /^temper: gh took the token but still gives another one: gh auth logout, then temper rotate github$/m],
    ] as [string, RegExp][]) {
      const t = await running({ answers: [NEW_TOKEN], login });
      assert.equal(await main(['rotate', 'github'], t.vm), 1);
      assert.match(t.stderr(), said);
      assert.doesNotMatch(t.output(), /Saved|delete the old/);
    }
  });

  test('the token already stored is not one to delete', async () => {
    const t = await running({ answers: [OLD_TOKEN] });
    assert.equal(await main(['rotate', 'github'], t.vm), 0);
    assert.doesNotMatch(t.output(), /delete the old/);
    assert.match(t.output(), /It is the one that was stored already, so don't delete it\.$/);
  });
});

describe('temper rotate kaneo', { concurrency: 4 }, () => {
  const rotate = (t: Running, ...args: string[]) => main(['rotate', 'kaneo', ...args], t.vm);

  test('keeps the stored url and email, saves the password when the watcher is idle, and restarts it', async () => {
    const t = await running({ answers: [NEW_PASSWORD] });
    const before = t.switched().length;
    onSleep(t, [
      () => {
        assert.equal(readFileSync(t.bot, 'utf8'), BOT_FILE);
        acknowledge(t);
      },
    ]);
    t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
    assert.equal(await rotate(t), 0);
    assert.equal(
      t.output(),
      `${IN_ORDER}
AI Snr Dev's new password:
Testing it… signed in as AI Snr Dev, 3 linked boards.
${WAITING}
${NOT_WAITING}
Saved, and the watcher runs with it.
The old password no longer works: Kaneo keeps only one.`,
    );
    assert.equal(readFileSync(t.bot, 'utf8'), botText({ password: NEW_PASSWORD }));
    assert.equal(statSync(t.bot).mode & 0o777, 0o600);
    assert.equal(statSync(dirname(t.bot)).mode & 0o777, 0o700);
    assert.deepEqual(readdirSync(dirname(t.bot)), ['kaneo-bot']);
    assert.deepEqual(t.switched().slice(before), ['systemctl --user restart temper-watch']);
    assert.equal(readPause(t.home), null);
  });

  test('a file that a killed run left with a key in it is cleared by the next', async () => {
    const t = await running({ answers: [NEW_PASSWORD] });
    writeFileSync(`${t.bot}.tmp`, 'password=left', { mode: 0o644 });
    assert.equal(await rotate(t, '--now'), 0);
    assert.deepEqual(readdirSync(dirname(t.bot)), ['kaneo-bot']);
    assert.equal(statSync(t.bot).mode & 0o777, 0o600);
  });

  test('a watcher that runs from another copy of temper gets it too, and stays on that copy', async () => {
    const t = await running({ answers: [NEW_PASSWORD] });
    const unit = readFileSync(unitPath(t.home), 'utf8').replace(ROOT, '/old/copy');
    writeFileSync(unitPath(t.home), unit);
    onSleep(t, [() => acknowledge(t)]);
    assert.equal(await rotate(t), 0, t.output());
    assert.match(t.output(), /\nSaved, and the watcher runs with it\.\n/);
    assert.equal(t.switched().at(-1), 'systemctl --user restart temper-watch');
    assert.equal(readFileSync(unitPath(t.home), 'utf8'), unit);
  });

  test('--now restarts without waiting for the card', async () => {
    const t = await running({ answers: [NEW_PASSWORD] });
    t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
    assert.equal(await rotate(t, '--now'), 0);
    assert.doesNotMatch(t.output(), /Waiting/);
    assert.equal(t.switched().at(-1), 'systemctl --user restart temper-watch');
  });

  test('a refused password, or one that can not be tested, leaves the old file byte for byte', async () => {
    const signIn =
      (answer: () => Response): Route =>
      (path) =>
        path === SIGN_IN ? answer() : undefined;
    for (const [kaneo, said] of [
      [
        signIn(() => refusal(401, 'INVALID_EMAIL_OR_PASSWORD')),
        /^Testing it… Kaneo refused the sign-in as ai-snr-dev@gatebolt\.com: the email or the password is wrong\.$/m,
      ],
      [
        signIn(() => refusal(403, 'EMAIL_NOT_VERIFIED')),
        /^Testing it… .* isn't marked verified in Kaneo, so Kaneo won't sign it in\.\n {2}Fix: mark it verified/m,
      ],
      [
        signIn(() => refusal(403, 'INVALID_ORIGIN')),
        /^Testing it… Kaneo doesn't trust the address https:\/\/kaneo\.test\.\n {2}Fix: in temper install, give /m,
      ],
      [
        signIn(() => refusal(429, 'RATE_LIMITED')),
        /^Testing it… can't tell whether AI Snr Dev can sign in: Kaneo is limiting sign-ins\.\n {2}Fix: try again/m,
      ],
      [() => new TypeError('fetch failed'), /^Testing it… can't reach Kaneo at https:\/\/kaneo\.test\.$/m],
    ] as [Route, RegExp][]) {
      const t = await running({ answers: [NEW_PASSWORD], kaneo });
      const before = t.switched();
      assert.equal(await rotate(t), 1);
      assert.match(t.output(), said);
      assert.match(
        t.output(),
        /\nNothing was saved\. If the password was changed in Kaneo, the watcher can't sign in until this succeeds\.$/,
      );
      assert.equal(readFileSync(t.bot, 'utf8'), BOT_FILE);
      assert.deepEqual(t.switched(), before);
    }
  });

  test('without a sign-in to change it asks nothing, and says what to run', async () => {
    for (const [change, said] of [
      [
        (file) => rmSync(file),
        '  ✗ temper needs the Kaneo file ~/.config/temper/kaneo-bot, and it is missing.\n      Fix: temper install',
      ],
      [
        (file) => writeFileSync(file, 'url=https://kaneo.test\nemail=a@b.test\n'),
        '  ✗ ~/.config/temper/kaneo-bot has no password= line.\n      Fix: temper install',
      ],
      [
        (file) => chmodSync(file, 0o644),
        '  ✗ ~/.config/temper/kaneo-bot is mode 0644, and anyone else on this machine could read it. ' +
          'Run: chmod 600 ~/.config/temper/kaneo-bot',
      ],
    ] as [(file: string) => void, string][]) {
      const t = await running();
      change(t.bot);
      assert.equal(await rotate(t), 1);
      assert.equal(t.output(), `${said}\nNothing was saved.`);
      assert.deepEqual(t.asked, []);
    }
  });

  test('a paused watcher stays paused, and a stopped one stopped', async () => {
    const paused = await running({ answers: [NEW_PASSWORD] });
    writePause(paused.home, 'user', () => NOON);
    acknowledge(paused);
    assert.equal(await rotate(paused), 0);
    assert.equal(readPause(paused.home)?.by, 'user');
    assert.match(paused.output(), /\nStill paused since 12:00: no new card starts until temper resume\.\n/);

    const stopped = await running({ answers: [NEW_PASSWORD] });
    Object.assign(stopped.state, { enabled: false, active: 'inactive' });
    const before = stopped.switched();
    assert.equal(await rotate(stopped), 0);
    assert.deepEqual(stopped.switched(), before);
    assert.match(stopped.output(), /\nSaved\. The watcher is stopped: temper start switches it back on\.\n/);
    assert.equal(readPause(stopped.home), null);
  });

  test('a watcher that failed on the old password is started with the new one', async () => {
    const t = await running({ answers: [NEW_PASSWORD] });
    t.state.active = 'failed';
    assert.equal(await rotate(t), 0);
    assert.equal(t.state.active, 'active');
  });

  test('a watcher that does not stay up is an error, with the journal, and nothing is said of the old password', async () => {
    const t = await running({ answers: [NEW_PASSWORD] });
    t.state.comes = 'activating';
    assert.equal(await rotate(t, '--now'), 1);
    assert.match(t.stderr(), /^The new one is saved, but the watcher doesn't stay up\.\n/);
    assert.match(t.stderr(), /\n {2}temper: Kaneo rejected the key\n/);
    assert.match(t.stderr(), /temper logs shows more\.$/);
    assert.doesNotMatch(t.output(), /old password/);
    assert.equal(readPause(t.home), null);
  });

  test('a failure within 10 seconds of the restart counts', async () => {
    const t = await running({ answers: [NEW_PASSWORD] });
    onSleep(t, [...Array(9).fill(() => {}), () => void (t.state.active = 'activating')]);
    assert.equal(await rotate(t, '--now'), 1);
  });

  test('Ctrl-C while it waits leaves everything as it was', async () => {
    const t = await running({ answers: [NEW_PASSWORD] });
    t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
    const before = t.switched();
    onSleep(t, [() => t.cancel()]);
    assert.equal(await rotate(t), 130);
    assert.equal(readFileSync(t.bot, 'utf8'), BOT_FILE);
    assert.deepEqual(t.switched(), before);
    assert.equal(readPause(t.home), null);
  });

  test('Ctrl-C once the password is being saved finishes first', async () => {
    const t = await running({ answers: [NEW_PASSWORD] });
    onSleep(t, [() => t.cancel()]);
    assert.equal(await rotate(t, '--now'), 130);
    assert.match(readFileSync(t.bot, 'utf8'), new RegExp(NEW_PASSWORD));
    assert.equal(t.state.active, 'active');
    assert.match(t.output(), /Saved, and the watcher runs with it\.\n/);
    assert.equal(readPause(t.home), null);
  });

  test('started again after it was killed between saving and restarting, it restarts', async () => {
    const t = await running({ answers: [NEW_PASSWORD] });
    writeFileSync(t.bot, botText({ password: NEW_PASSWORD }));
    leavePause(t, 'rotate', 0);
    acknowledge(t);
    assert.equal(await rotate(t), 0);
    assert.equal(t.switched().at(-1), 'systemctl --user restart temper-watch');
    assert.equal(readPause(t.home), null);
    assert.match(t.output(), /\nIt is the one that was stored already\.$/);
  });

  test('with no watcher installed the password is saved all the same', async () => {
    const net = web();
    const t = fakeVm({ fetch: net.fetch, answers: [NEW_PASSWORD] });
    const bot = saveBot(t.home);
    assert.equal(await main(['rotate', 'kaneo'], t.vm), 0);
    assert.match(t.output(), /Saved\. No watcher is installed on this VM: run temper install\./);
    assert.equal(readFileSync(bot, 'utf8'), botText({ password: NEW_PASSWORD }));
  });
});

test('rotate refuses before it asks while another command is at work, and takes over from one that is gone', async (ctx) => {
  const other = await temperProcess(ctx, 'update');
  for (const which of ['github', 'kaneo']) {
    const t = await running({ answers: which === 'kaneo' ? [NEW_PASSWORD] : [NEW_TOKEN] });
    holdLock(t.home, 'update', other.pid);
    assert.equal(await main(['rotate', which, '--now'], t.vm), 1);
    assert.equal(t.output(), `temper update is running (pid ${other.pid}). Try again when it ends.`);
    holdLock(t.home, 'update', 0);
    assert.equal(await main(['rotate', which, '--now'], t.vm), 0, t.output());
    assert.deepEqual(
      readdirSync(statePaths(t.home).state).filter((f) => f.startsWith('command')),
      [],
    );
  }
  await other.end();
});

test('a rotate at its prompt holds up nothing, and waits for a command that began meanwhile', async (ctx) => {
  for (const which of ['github', 'kaneo']) {
    const other = await temperProcess(ctx, 'update');
    const t = await running({ answers: which === 'kaneo' ? [NEW_PASSWORD] : [NEW_TOKEN] });
    const { secret } = t.vm.term;
    t.vm.term.secret = async (question) => {
      assert.equal(lockHolder(t.home), null);
      holdLock(t.home, 'update', other.pid);
      return secret(question);
    };
    const unsaved = () => {
      assert.equal(t.token(), OLD_TOKEN);
      assert.equal(readFileSync(t.bot, 'utf8'), BOT_FILE);
      assert.equal(readPause(t.home), null);
    };
    onSleep(t, [unsaved, unsaved, () => holdLock(t.home, 'update', 0)]);
    assert.equal(await main(['rotate', which, '--now'], t.vm), 0, t.output());
    const said = `temper update is running (pid ${other.pid}). Waiting for it to end. Ctrl-C to cancel.\n`;
    assert.equal(t.output().split(said).length, 2, t.output());
    assert.match(t.output(), /\nSaved/);
    assert.equal(lockHolder(t.home), null);
    await other.end();
  }
});

test('Ctrl-C while it waits for another command saves nothing', async (ctx) => {
  const other = await temperProcess(ctx, 'update');
  const t = await running({ answers: [NEW_TOKEN] });
  const { secret } = t.vm.term;
  t.vm.term.secret = async (question) => {
    holdLock(t.home, 'update', other.pid);
    return secret(question);
  };
  onSleep(t, [() => t.cancel()]);
  assert.equal(await main(['rotate', 'github'], t.vm), 130);
  assert.equal(t.token(), OLD_TOKEN);
  assert.equal(lockHolder(t.home)?.pid, other.pid);
  await other.end();
});

test('a new password is saved, but starts no watcher whose files may be incomplete', async () => {
  const t = await running({ answers: [NEW_PASSWORD] });
  t.state.active = 'inactive';
  writeFileSync(incompleteFile(t.home), '');
  assert.equal(await main(['rotate', 'kaneo'], t.vm), 1);
  assert.match(readFileSync(t.bot, 'utf8'), new RegExp(NEW_PASSWORD));
  assert.match(t.stderr(), /temper's files may be incomplete: temper update repairs them\./);
  assert.equal(t.state.active, 'inactive');
});

test('a stop that makes the restart itself fail is a stop, not a failure', async () => {
  for (const stops of [true, false]) {
    const t = await running({ answers: [NEW_PASSWORD] });
    const { run } = t.vm;
    t.vm.run = (cmd, args, options) => {
      if (args[1] !== 'restart') return run(cmd, args, options);
      if (stops) Object.assign(t.state, { enabled: false, active: 'inactive' });
      return Promise.resolve({ status: 1, stdout: '', stderr: 'Job for temper-watch.service canceled.' });
    };
    assert.equal(await main(['rotate', 'kaneo', '--now'], t.vm), stops ? 0 : 1);
    assert.equal(/The watcher is stopped: temper start/.test(t.output()), stops);
    assert.equal(/doesn't stay up\.\n {2}systemctl --user restart .*canceled/.test(t.output()), !stops);
  }
});

test('a watcher that is stopped as the new password is being tried stays off', async () => {
  const t = await running({ answers: [NEW_PASSWORD] });
  onSleep(t, [() => {}, () => void Object.assign(t.state, { enabled: false, active: 'inactive' })]);
  assert.equal(await main(['rotate', 'kaneo', '--now'], t.vm), 0);
  assert.equal(t.state.active, 'inactive');
  assert.match(t.output(), /Saved\. The watcher is stopped: temper start switches it back on\./);

  // The stop came just before the restart, which then switched it on again.
  const late = await running({ answers: [NEW_PASSWORD] });
  onSleep(late, [() => void (late.state.enabled = false)]);
  assert.equal(await main(['rotate', 'kaneo', '--now'], late.vm), 0);
  assert.deepEqual([late.state.enabled, late.state.active], [false, 'inactive']);
});

test('the help gives the order in which to change the password, and what happens otherwise', async () => {
  const t = await running();
  assert.equal(await main(['rotate', '--help'], t.vm), 0);
  const steps = [
    'temper pause',
    'temper status',
    'Change the password in Kaneo',
    'temper rotate kaneo',
    'temper resume',
  ];
  const places = steps.map((step) => t.output().indexOf(step, t.output().indexOf('in this order')));
  assert.ok(!places.includes(-1), t.output());
  assert.deepEqual(
    places,
    places.toSorted((a, b) => a - b),
  );
  assert.match(t.output(), /the card being built stops and goes to\s+Blocked/);
});

test('rotate needs to know which secret, and names both', async () => {
  for (const args of [[], ['gitlab'], ['github', 'kaneo']]) {
    const t = fakeVm();
    assert.equal(await main(['rotate', ...args], t.vm), 2);
    assert.match(t.output(), /temper rotate github or temper rotate kaneo/);
    assert.equal(existsSync(join(t.home, '.local')), false);
  }
});

test('without a terminal nothing is asked or changed', async () => {
  for (const which of ['github', 'kaneo']) {
    const t = await running({ tty: false });
    assert.equal(await main(['rotate', which], t.vm), 1);
    assert.match(t.stderr(), /run it in a terminal$/);
    assert.equal(t.token(), OLD_TOKEN);
    assert.equal(readFileSync(t.bot, 'utf8'), BOT_FILE);
  }
});

test('no secret is in any output, argument, log or file but its own, whether it works or fails', async () => {
  const echoes = `IFS= read -r given; echo "bad token $given" >&2; exit 1`;
  const journal = { journalctl: `echo 'refused ${NEW_PASSWORD} and ${OLD_PASSWORD}'` };
  const cases: [string[], Options, (t: Running) => void, number][] = [
    [['github'], { answers: [NEW_TOKEN] }, () => {}, 0],
    [['github'], { answers: [NEW_TOKEN], github: () => json({ message: NEW_TOKEN }, 401) }, () => {}, 1],
    [['github'], { answers: [NEW_TOKEN], login: echoes }, () => {}, 1],
    [['github'], { answers: [NEW_TOKEN], programs: { gh: GONE } }, () => {}, 1],
    [['kaneo', '--now'], { answers: [NEW_PASSWORD] }, () => {}, 0],
    [['kaneo'], { answers: [NEW_PASSWORD], kaneo: () => json({ message: NEW_PASSWORD }, 500) }, () => {}, 1],
    [['kaneo', '--now'], { answers: [NEW_PASSWORD], programs: journal }, (t) => void (t.state.comes = 'failed'), 1],
  ];
  for (const [args, options, change, code] of cases) {
    const t = await running(options);
    change(t);
    assert.equal(await main(['rotate', ...args], t.vm), code, t.output());
    const events = statePaths(t.home).events;
    const seen = [t.output(), ...t.order(), existsSync(events) ? readFileSync(events, 'utf8') : ''].join('\n');
    for (const secret of [OLD_PASSWORD, NEW_PASSWORD, OLD_TOKEN, NEW_TOKEN]) assert.ok(!seen.includes(secret), seen);
  }
});
