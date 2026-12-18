import assert from 'node:assert/strict';
import { chmodSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SANDBOX_DOCS } from '../lib/sandbox.ts';
import { main } from '../lib/vm/main.ts';
import { readPause, writePause } from '../lib/vm/pause.ts';
import { enable, unitPath, writeUnit } from '../lib/vm/service.ts';
import { INCUS, NOON, fakeVm, knows } from './helpers/fake-vm.ts';
import { tempDir } from './helpers/temp-dir.ts';

process.env.TZ = 'UTC';

const RESTART = 'systemctl --user restart temper-watch';
const NOT_RUNNING = "The watcher isn't running: its next start uses it.";

function socket() {
  const file = join(tempDir('temper-incus-'), 'unix.socket');
  writeFileSync(file, '');
  chmodSync(file, 0o600);
  return file;
}

type Options = {
  settings?: string | null;
  running?: boolean;
  programs?: Record<string, string>;
  answers?: string[];
  tty?: boolean;
};

// A watcher that runs, on a VM ready for sandboxing. `settings` is watch.json's text, null for none.
async function vm({ settings = '{}', running = true, programs = {}, answers = ['y'], tty = true }: Options = {}) {
  const t = fakeVm({
    answers,
    tty,
    env: { INCUS_SOCKET: socket() },
    // Missing, as a shell says it: the checks also look in /usr/bin, where a CI runner has a real docker.
    programs: { docker: 'echo "docker: not found" >&2; exit 127', ...programs },
  });
  await writeUnit(t.vm, join(t.vm.env.PATH!, 'claude'));
  if (running) await enable(t.vm);
  t.report({ version: '0.19.0', current: null, watcherPaused: null });
  const file = join(t.home, '.config', 'temper', 'watch.json');
  if (settings !== null) {
    mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
    writeFileSync(file, settings);
  }
  return {
    ...t,
    file,
    read: () => readFileSync(file, 'utf8'),
    sandbox: (...args: string[]) => main(['sandbox', ...args], t.vm),
    restarts: () => t.order().filter((call) => call === RESTART),
  };
}

const imageMissing = {
  incus: knows({
    ...INCUS,
    'query /1.0/images/aliases/temper-card': "echo 'Error: Image alias not found' >&2; exit 1",
  }),
};

const ON = '{"sandbox": "incus"}';
const OFF = '{"sandbox": "off"}';
const REFUSES = 'Until the network wall and login proxy are built, the watcher refuses to start; temper logs says why.';
const QUESTION = 'Use Incus sandboxing?';

test('no argument says which sandbox is set', async () => {
  for (const [settings, said] of [
    [ON, 'Sandbox: incus.'],
    [OFF, 'Sandbox: off.'],
    ['{"cardCostLimitUsd": 40}', 'Sandbox: off.'],
    [null, 'Sandbox: off.'],
  ] as const) {
    const t = await vm({ settings });
    assert.equal(await t.sandbox(), 0);
    assert.equal(t.output(), said);
    assert.deepEqual(t.calls('incus'), []);
  }
});

test('no argument, with a watch.json that cannot be read, says what is wrong', async () => {
  const t = await vm({ settings: '{"sandbox": true}' });
  assert.equal(await t.sandbox(), 1);
  assert.equal(t.stderr(), '~/.config/temper/watch.json: sandbox must be one of "off", "incus"');
});

test('incus, with a check broken, shows it and changes nothing', async () => {
  const before = '{"cardCostLimitUsd": 40}';
  const t = await vm({ settings: before, programs: imageMissing });
  assert.equal(await t.sandbox('incus'), 1);
  assert.ok(t.output().includes('Checking the sandbox…'), t.output());
  assert.ok(t.output().includes(`✗ There is no image temper-card\n      Fix: ${SANDBOX_DOCS}#the-image`), t.output());
  assert.ok(t.output().endsWith('Nothing was changed. Fix this and run temper sandbox incus again.'), t.output());
  assert.equal(t.read(), before);
  assert.deepEqual(t.restarts(), []);
  assert.ok(!t.output().includes(QUESTION), t.output());
  assert.equal(t.answers.length, 1);
});

test('incus, with two checks broken, counts them', async () => {
  const t = await vm({ programs: { ...imageMissing, docker: 'echo "Docker version 29.1.0, build 0000000"' } });
  assert.equal(await t.sandbox('incus'), 1);
  assert.ok(t.output().endsWith('Nothing was changed. Fix these 2 and run temper sandbox incus again.'), t.output());
});

test('incus, with every check passing, sets the sandbox and keeps the other settings', async () => {
  const t = await vm({ settings: '{"cardCostLimitUsd": 40, "sandbox": "off"}', running: false });
  chmodSync(t.file, 0o640);
  assert.equal(await t.sandbox('incus'), 0, t.output());
  assert.equal(t.read(), '{\n  "cardCostLimitUsd": 40,\n  "sandbox": "incus"\n}\n');
  assert.equal(statSync(t.file).mode & 0o777, 0o640);
  assert.ok(t.calls('incus').length > 0);
});

test('incus asks first, and a yes switches', async () => {
  for (const [running, said] of [
    [true, 'The watcher restarts with it now.'],
    [false, "The watcher isn't running: its next start uses it."],
  ] as const) {
    const t = await vm({ settings: OFF, running });
    assert.equal(await t.sandbox('incus', '--now'), 0, t.output());
    const out = t.output();
    const at = (text: string) => out.indexOf(text);
    assert.ok(at('Checking the sandbox…') >= 0, out);
    assert.ok(at('Checking the sandbox…') < at('sandbox: off → incus'), out);
    assert.ok(at('sandbox: off → incus') < at(said), out);
    assert.ok(at(said) < at(QUESTION), out);
    assert.ok(at(QUESTION) < at('Sandbox set to incus'), out);
    assert.deepEqual(JSON.parse(t.read()), { sandbox: 'incus' });
  }
});

test('incus without --now says the running watcher restarts after the card it is building', async () => {
  const t = await vm({ settings: OFF, answers: [''] });
  assert.equal(await t.sandbox('incus'), 1);
  assert.ok(t.output().includes("The watcher restarts with it after the card it's building.\n"), t.output());
  assert.ok(!t.output().includes('restarts with it now'), t.output());
});

test('incus, with anything but a yes, changes nothing', async () => {
  for (const answer of ['', 'n', 'nah']) {
    const t = await vm({ settings: OFF, answers: [answer] });
    assert.equal(await t.sandbox('incus'), 1);
    assert.ok(t.output().includes(QUESTION), t.output());
    assert.equal(t.stderr(), 'Nothing was changed.');
    assert.equal(t.read(), OFF);
    assert.deepEqual(t.restarts(), []);
  }
});

test('incus, with no terminal, says to pass --yes and asks nothing', async () => {
  const t = await vm({ settings: OFF, tty: false });
  assert.equal(await t.sandbox('incus'), 1);
  assert.equal(t.stderr(), "There's no terminal to ask in: run it in a terminal, or pass --yes.");
  assert.ok(!t.output().includes(QUESTION), t.output());
  assert.equal(t.read(), OFF);
  assert.deepEqual(t.restarts(), []);
});

test('incus --yes switches without asking, even with no terminal', async () => {
  const t = await vm({ settings: OFF, tty: false, running: false });
  assert.equal(await t.sandbox('incus', '--yes'), 0, t.output());
  assert.ok(!t.output().includes(QUESTION), t.output());
  assert.deepEqual(JSON.parse(t.read()), { sandbox: 'incus' });
});

test('off asks nothing', async () => {
  const t = await vm({ settings: ON, tty: false, running: false });
  assert.equal(await t.sandbox('off'), 0, t.output());
  assert.ok(!t.output().includes(QUESTION), t.output());
});

test('incus, with no watch.json, creates it', async () => {
  const t = await vm({ settings: null, running: false });
  rmSync(join(t.home, '.config', 'temper'), { recursive: true, force: true });
  assert.equal(await t.sandbox('incus'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { sandbox: 'incus' });
  assert.equal(statSync(t.file).mode & 0o777, 0o600);
});

test('off sets the sandbox off, keeps the other settings and runs no checks', async () => {
  const t = await vm({ settings: '{"sandbox": "incus", "uploadLimitBytes": 1000}', running: false });
  assert.equal(await t.sandbox('off'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { sandbox: 'off', uploadLimitBytes: 1000 });
  assert.deepEqual(t.calls('incus'), []);
});

test('off or incus, with a watch.json that cannot be read, says what is wrong and changes nothing', async (t) => {
  const cases = [
    { settings: '{"sandbox": ', said: /^~\/\.config\/temper\/watch\.json is not valid JSON: / },
    {
      settings: '{"sandbox": true}',
      said: /^~\/\.config\/temper\/watch\.json: sandbox must be one of "off", "incus"$/,
    },
    { settings: '[1]', said: /^~\/\.config\/temper\/watch\.json must hold a JSON object$/ },
  ];
  for (const c of cases) {
    for (const which of ['incus', 'off']) {
      await t.test(`${which}: ${c.settings}`, async () => {
        const v = await vm({ settings: c.settings, running: false });
        assert.equal(await v.sandbox(which), 1);
        const [said, then] = v.stderr().split('\n');
        assert.match(said, c.said);
        assert.equal(then, 'Nothing was changed.');
        assert.equal(v.read(), c.settings);
        assert.deepEqual(v.calls('incus'), []);
        assert.deepEqual(v.restarts(), []);
      });
    }
  }
});

test('the sandbox already set just says so', async () => {
  for (const [which, settings] of [
    ['incus', ON],
    ['off', OFF],
    ['off', '{}'],
  ]) {
    const t = await vm({ settings });
    const { mtimeMs } = statSync(t.file);
    assert.equal(await t.sandbox(which), 0);
    assert.equal(t.output(), `The sandbox is already ${which}.`);
    assert.equal(t.read(), settings);
    assert.equal(statSync(t.file).mtimeMs, mtimeMs);
    assert.deepEqual(t.calls('incus'), []);
    assert.deepEqual(t.restarts(), []);
  }
});

test('a running watcher restarts with the new setting', async () => {
  const on = await vm({ settings: OFF });
  assert.equal(await on.sandbox('incus', '--now'), 0, on.output());
  assert.deepEqual(JSON.parse(on.read()), { sandbox: 'incus' });
  assert.deepEqual(on.restarts(), [RESTART]);
  assert.ok(on.output().endsWith(`Sandbox set to incus. The watcher restarted with it.\n${REFUSES}`), on.output());
  assert.equal(readPause(on.home), null);

  const off = await vm({ settings: ON });
  assert.equal(await off.sandbox('off', '--now'), 0, off.output());
  assert.deepEqual(off.restarts(), [RESTART]);
  assert.equal(off.output(), 'Sandbox set to off. The watcher restarted with it.');
});

test('without --now it waits for the card being built', async () => {
  const t = await vm({ settings: ON });
  t.report({
    version: '0.19.0',
    current: { ticket: 'LINK-20', phase: 'tests', startedAt: '2026-12-17T11:48:00.000Z' },
  });
  const { sleep } = t.vm;
  let waited = 0;
  t.vm.sleep = (ms, options) => {
    if (!waited++) {
      assert.deepEqual(t.restarts(), []);
      t.report({ version: '0.19.0', current: null, watcherPaused: { since: readPause(t.home)!.since, idle: true } });
    }
    return sleep(ms, options);
  };
  assert.equal(await t.sandbox('off'), 0, t.output());
  assert.match(t.output(), /^Waiting for LINK-20 to finish\. Ctrl-C to cancel\.\n/);
  assert.deepEqual(t.restarts(), [RESTART]);
});

test('a watcher that does not stay up is reported', async () => {
  const t = await vm({ settings: ON });
  t.state.comes = 'failed';
  assert.equal(await t.sandbox('off', '--now'), 1);
  assert.match(t.stderr(), /^Sandbox set to off, but the watcher doesn't stay up\.\n/);
  assert.deepEqual(JSON.parse(t.read()), { sandbox: 'off' });
});

test('Ctrl-C while waiting changes nothing', async () => {
  const t = await vm({ settings: ON });
  t.report({
    version: '0.19.0',
    current: { ticket: 'LINK-20', phase: 'tests', startedAt: '2026-12-17T11:48:00.000Z' },
  });
  const { sleep } = t.vm;
  t.vm.sleep = (ms, options) => {
    t.cancel();
    return sleep(ms, options);
  };
  assert.equal(await t.sandbox('off'), 130);
  assert.equal(t.read(), ON);
  assert.deepEqual(t.restarts(), []);
  assert.equal(readPause(t.home), null);
});

test('a watcher that is not running is not started: its next start uses the setting', async (t) => {
  await t.test('stopped', async () => {
    const v = await vm({ settings: ON, running: false });
    assert.equal(await v.sandbox('off', '--now'), 0);
    assert.equal(v.output(), `Sandbox set to off.\n${NOT_RUNNING}`);
    assert.deepEqual(v.restarts(), []);
    assert.deepEqual(JSON.parse(v.read()), { sandbox: 'off' });
  });
  // The preview before the question already said it, so it isn't said again.
  await t.test('not installed', async () => {
    const v = await vm({ settings: OFF, running: false });
    rmSync(unitPath(v.home));
    assert.equal(await v.sandbox('incus'), 0, v.output());
    assert.ok(v.output().includes(`${NOT_RUNNING}\n`), v.output());
    assert.ok(v.output().endsWith(`${QUESTION}\nSandbox set to incus.`), v.output());
    assert.equal(v.output().split(NOT_RUNNING).length, 2, v.output());
    assert.deepEqual(v.restarts(), []);
  });
});

test('a bad argument is wrong usage', async () => {
  for (const args of [['on'], ['maybe'], ['incus', 'off'], ['--later']]) {
    const t = await vm({ running: false });
    assert.equal(await t.sandbox(...args), 2, args.join(' '));
    assert.equal(t.read(), '{}');
  }
  const t = await vm({ running: false });
  await t.sandbox('on');
  assert.match(t.stderr(), /^temper: say which: temper sandbox off or temper sandbox incus\n/);
});

test('a watch.json that is a link is refused', async () => {
  const t = await vm({ settings: null });
  mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
  const elsewhere = join(tempDir('temper-elsewhere-'), 'watch.json');
  writeFileSync(elsewhere, ON);
  symlinkSync(elsewhere, t.file);
  assert.equal(await t.sandbox('off'), 1);
  assert.equal(t.stderr(), '~/.config/temper/watch.json is a link; nothing was changed.');
  assert.equal(readFileSync(elsewhere, 'utf8'), ON);
  assert.ok(lstatSync(t.file).isSymbolicLink());
  assert.deepEqual(t.restarts(), []);
});

test('a watcher paused by the user is restarted, and said to be still paused', async () => {
  const t = await vm({ settings: ON });
  writePause(t.home, 'user', () => NOON);
  assert.equal(await t.sandbox('off', '--now'), 0, t.output());
  assert.equal(
    t.output(),
    'Sandbox set to off. The watcher restarted with it.\n' +
      'Still paused since 12:00: no new card starts until temper resume.',
  );
  assert.deepEqual(readPause(t.home), { since: '2026-12-17T12:00:00.000Z', by: 'user' });
});

test('Ctrl-C before the setting is written leaves it as it was', async () => {
  const t = await vm({ settings: ON, running: false });
  const { run } = t.vm;
  // Just after the watcher is found stopped.
  t.vm.run = async (cmd, args, options) => {
    const result = await run(cmd, args, options);
    if (cmd === 'systemctl' && args.includes('is-active')) t.cancel();
    return result;
  };
  assert.equal(await t.sandbox('off'), 130);
  assert.equal(t.read(), ON);
});
