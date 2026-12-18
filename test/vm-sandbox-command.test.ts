import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { SANDBOX_DOCS } from '../lib/sandbox.ts';
import { main } from '../lib/vm/main.ts';
import { readPause } from '../lib/vm/pause.ts';
import { enable, unitPath, writeUnit } from '../lib/vm/service.ts';
import { INCUS, fakeVm, knows } from './helpers/fake-vm.ts';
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

type Options = { settings?: string | null; running?: boolean; programs?: Record<string, string> };

// A watcher that runs, on a VM ready for sandboxing. `settings` is watch.json's text, null for none.
async function vm({ settings = '{}', running = true, programs = {} }: Options = {}) {
  const t = fakeVm({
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

test('no argument says whether sandboxing is on or off', async () => {
  const on = await vm({ settings: '{"sandbox": true}' });
  assert.equal(await on.sandbox(), 0);
  assert.equal(on.output(), 'Sandboxing is on.');
  const off = await vm({ settings: null });
  assert.equal(await off.sandbox(), 0);
  assert.equal(off.output(), 'Sandboxing is off.');
  assert.deepEqual([...on.calls('incus'), ...off.calls('incus')], []);
});

test('no argument, with a watch.json that cannot be read, says what is wrong', async () => {
  const t = await vm({ settings: '{"sandbox": "yes"}' });
  assert.equal(await t.sandbox(), 1);
  assert.equal(t.stderr(), '~/.config/temper/watch.json: sandbox must be true or false');
});

test('on, with a check broken, shows it and changes nothing', async () => {
  const before = '{"cardCostLimitUsd": 40}';
  const t = await vm({ settings: before, programs: imageMissing });
  assert.equal(await t.sandbox('on'), 1);
  assert.ok(t.output().includes('Checking the sandbox…'), t.output());
  assert.ok(t.output().includes(`✗ There is no image temper-card\n      Fix: ${SANDBOX_DOCS}#the-image`), t.output());
  assert.ok(t.output().endsWith('Nothing was changed. Fix this and run temper sandbox on again.'), t.output());
  assert.equal(t.read(), before);
  assert.deepEqual(t.restarts(), []);
});

test('on, with two checks broken, counts them', async () => {
  const t = await vm({ programs: { ...imageMissing, docker: 'echo "Docker version 29.1.0, build 0000000"' } });
  assert.equal(await t.sandbox('on'), 1);
  assert.ok(t.output().endsWith('Nothing was changed. Fix these 2 and run temper sandbox on again.'), t.output());
});

test('on, with every check passing, sets sandbox and keeps the other settings', async () => {
  const t = await vm({ settings: '{"cardCostLimitUsd": 40, "sandbox": false}', running: false });
  chmodSync(t.file, 0o640);
  assert.equal(await t.sandbox('on'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { cardCostLimitUsd: 40, sandbox: true });
  assert.equal(t.read(), '{\n  "cardCostLimitUsd": 40,\n  "sandbox": true\n}\n');
  assert.equal(statSync(t.file).mode & 0o777, 0o640);
  assert.ok(t.calls('incus').length > 0);
});

test('on, with no watch.json, creates it', async () => {
  const t = await vm({ settings: null, running: false });
  rmSync(join(t.home, '.config', 'temper'), { recursive: true, force: true });
  assert.equal(await t.sandbox('on'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { sandbox: true });
  assert.equal(statSync(t.file).mode & 0o777, 0o600);
});

test('off sets sandbox false, keeps the other settings and runs no checks', async () => {
  const t = await vm({ settings: '{"sandbox": true, "uploadLimitBytes": 1000}', running: false });
  assert.equal(await t.sandbox('off'), 0, t.output());
  assert.deepEqual(JSON.parse(t.read()), { sandbox: false, uploadLimitBytes: 1000 });
  assert.deepEqual(t.calls('incus'), []);
});

test('on or off, with a watch.json that cannot be read, says what is wrong and changes nothing', async (t) => {
  const cases = [
    { settings: '{"sandbox": ', said: /^~\/\.config\/temper\/watch\.json is not valid JSON: / },
    { settings: '{"sandbox": "yes"}', said: /^~\/\.config\/temper\/watch\.json: sandbox must be true or false$/ },
  ];
  for (const c of cases) {
    for (const which of ['on', 'off']) {
      await t.test(`${which}: ${c.settings}`, async () => {
        const v = await vm({ settings: c.settings });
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

test('on, with a watch.json that is not a JSON object, changes nothing', async () => {
  const t = await vm({ settings: '[1]', running: false });
  assert.equal(await t.sandbox('on'), 1);
  assert.equal(t.stderr(), '~/.config/temper/watch.json must hold a JSON object\nNothing was changed.');
  assert.equal(t.read(), '[1]');
  assert.deepEqual(t.calls('incus'), []);
  assert.deepEqual(t.restarts(), []);
});

test('already on, or already off, just says so', async () => {
  for (const [which, settings] of [
    ['on', '{"sandbox": true}'],
    ['off', '{"sandbox":false}'],
  ]) {
    const t = await vm({ settings });
    const { mtimeMs } = statSync(t.file);
    assert.equal(await t.sandbox(which), 0);
    assert.equal(t.output(), `Sandboxing is already ${which}.`);
    assert.equal(t.read(), settings);
    assert.equal(statSync(t.file).mtimeMs, mtimeMs);
    assert.deepEqual(t.calls('incus'), []);
    assert.deepEqual(t.restarts(), []);
  }
});

test('a running watcher restarts with the new setting', async () => {
  const on = await vm({ settings: '{"sandbox": false}' });
  assert.equal(await on.sandbox('on', '--now'), 0, on.output());
  assert.deepEqual(JSON.parse(on.read()), { sandbox: true });
  assert.deepEqual(on.restarts(), [RESTART]);
  assert.equal(
    on.output(),
    'Sandboxing is on. The watcher restarted with it.\n' +
      'Until cards can run in containers, the watcher refuses to start; temper logs says why.',
  );
  assert.equal(readPause(on.home), null);

  const off = await vm({ settings: '{"sandbox": true}' });
  assert.equal(await off.sandbox('off', '--now'), 0, off.output());
  assert.deepEqual(off.restarts(), [RESTART]);
  assert.equal(off.output(), 'Sandboxing is off. The watcher restarted with it.');
});

test('without --now it waits for the card being built', async () => {
  const t = await vm({ settings: '{"sandbox": true}' });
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
  const t = await vm({ settings: '{"sandbox": true}' });
  t.state.comes = 'failed';
  assert.equal(await t.sandbox('off', '--now'), 1);
  assert.match(t.stderr(), /^Sandboxing is off, but the watcher doesn't stay up\.\n/);
  assert.deepEqual(JSON.parse(t.read()), { sandbox: false });
});

test('Ctrl-C while waiting changes nothing', async () => {
  const t = await vm({ settings: '{"sandbox": true}' });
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
  assert.equal(t.read(), '{"sandbox": true}');
  assert.deepEqual(t.restarts(), []);
  assert.equal(readPause(t.home), null);
});

test('a watcher that is not running is not started: its next start uses the setting', async (t) => {
  await t.test('stopped', async () => {
    const v = await vm({ settings: '{"sandbox": true}', running: false });
    assert.equal(await v.sandbox('off', '--now'), 0);
    assert.equal(v.output(), `Sandboxing is off.\n${NOT_RUNNING}`);
    assert.deepEqual(v.restarts(), []);
    assert.deepEqual(JSON.parse(v.read()), { sandbox: false });
  });
  await t.test('not installed', async () => {
    const v = await vm({ settings: '{"sandbox": false}', running: false });
    rmSync(unitPath(v.home));
    assert.equal(await v.sandbox('on'), 0, v.output());
    assert.equal(v.output(), `Sandboxing is on.\n${NOT_RUNNING}`);
    assert.deepEqual(v.restarts(), []);
  });
});

test('a bad argument is wrong usage', async () => {
  for (const args of [['maybe'], ['on', 'off'], ['--later']]) {
    const t = await vm();
    assert.equal(await t.sandbox(...args), 2);
    assert.equal(t.read(), '{}');
  }
  const t = await vm();
  await t.sandbox('maybe');
  assert.match(t.stderr(), /^temper: say on or off: temper sandbox on or temper sandbox off\n/);
});

test('a watch.json that is a link is refused', async () => {
  const t = await vm({ settings: null });
  mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
  const elsewhere = join(tempDir('temper-elsewhere-'), 'watch.json');
  writeFileSync(elsewhere, '{"sandbox": true}');
  symlinkSync(elsewhere, t.file);
  assert.equal(await t.sandbox('off'), 1);
  assert.equal(t.stderr(), '~/.config/temper/watch.json is a link; nothing was changed.');
  assert.equal(readFileSync(elsewhere, 'utf8'), '{"sandbox": true}');
  assert.ok(existsSync(t.file));
  assert.deepEqual(t.restarts(), []);
});
