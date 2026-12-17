import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  chmodSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { main } from '../lib/vm/main.ts';
import { readPause, writePause } from '../lib/vm/pause.ts';
import { enable, unitPath, writeUnit } from '../lib/vm/service.ts';
import { CLAUDE, NOON, NPM, ROOT, fakeVm, installed, knows } from './helpers/fake-vm.ts';
import { temperProcess } from './helpers/temper-process.ts';

process.env.TZ = 'UTC';

const SINCE = '2026-12-17T12:00:00.000Z';
const CARD = { ticket: 'LINK-20', phase: 'tests', startedAt: '2026-12-17T11:48:00.000Z' };
const VIEW = 'npm view @gatebolt/temper version';
const INSTALL = 'npm install -g @gatebolt/temper@0.18.0';
const BACK = 'npm install -g @gatebolt/temper@0.17.0 && temper update';
const SWITCH = (how: string) => `systemctl --user ${how} temper-watch`;
const MARKETPLACE = 'claude plugin marketplace update claude-plugins-official';
const PLUGIN = (name: string) => `claude plugin update ${name}@claude-plugins-official --scope user`;

const manifest = (dist: string) => join(dist, '.claude-plugin', 'plugin.json');
const setVersion = (dist: string, version: string) => writeFileSync(manifest(dist), JSON.stringify({ version }));

// npm's copy of temper: its version, and the real code as its bin/temper, on a pretended Linux where time flies.
function putPackage(dist: string, version: string) {
  mkdirSync(join(dist, '.claude-plugin'), { recursive: true });
  mkdirSync(join(dist, 'bin'), { recursive: true });
  setVersion(dist, version);
  const lib = (name: string) => JSON.stringify(join(ROOT, 'lib', 'vm', name));
  writeFileSync(
    join(dist, 'bin', 'temper'),
    `(async () => {
  const { main } = await import(${lib('main.ts')});
  const { realVm } = await import(${lib('context.ts')});
  const vm = { ...realVm(), platform: 'linux', uid: 1000, pluginDir: ${JSON.stringify(dist)}, sleep: async () => {} };
  process.exit(await main(process.argv.slice(2), vm));
})();`,
  );
}

const PUT = '/bin/mkdir -p "$D/.claude-plugin"; echo "{\\"version\\":\\"0.18.0\\"}" > "$D/.claude-plugin/plugin.json"';
const npm = (latest: string, install: string) =>
  `D="$HOME/.npm-global/lib/node_modules/@gatebolt/temper/dist"
${knows({ ...NPM, 'view @gatebolt/temper version': latest, 'install -g @gatebolt/temper@0.18.0': install })}`;
const claude = (update = 'true') =>
  knows({
    ...CLAUDE,
    'plugin marketplace update claude-plugins-official': 'true',
    'plugin update superpowers@claude-plugins-official --scope user': update,
    'plugin update mattpocock-skills@claude-plugins-official --scope user': 'true',
  });

type Options = Parameters<typeof fakeVm>[0] & { latest?: string; install?: string; version?: string };

// temper 0.17.0 as npm's global package, its watcher running and idle as soon as it is asked to pause.
async function running({
  latest = 'echo 0.18.0',
  install = PUT,
  version = '0.17.0',
  programs,
  ...options
}: Options = {}) {
  const t = fakeVm({ programs: { npm: npm(latest, install), claude: claude(), ...programs }, ...options });
  const dist = join(t.home, '.npm-global', 'lib', 'node_modules', '@gatebolt', 'temper', 'dist');
  mkdirSync(join(t.home, '.npm-global', 'bin'), { recursive: true });
  putPackage(dist, version);
  t.vm.pluginDir = dist;
  await writeUnit(t.vm, join(t.vm.env.PATH!, 'claude'));
  await enable(t.vm);
  const seen = () =>
    t.report({ version, current: null, watcherPaused: { since: readPause(t.home)?.since ?? SINCE, idle: true } });
  seen();
  // Between cards the watcher sees each pause at its next round.
  const { sleep } = t.vm;
  let naps = 0;
  t.vm.sleep = (ms, options) => {
    if ((naps += 1) > 200) throw new Error('waited for ever');
    const report = JSON.parse(readFileSync(statePaths(t.home).status, 'utf8'));
    if (report.version && !report.current) t.report({ ...report, watcherPaused: readPause(t.home) });
    return sleep(ms, options);
  };
  const start = t.order().length;
  return {
    ...t,
    dist,
    seen,
    version: () => JSON.parse(readFileSync(manifest(dist), 'utf8')).version,
    // What it ran that changes something, in order.
    did: () =>
      t
        .order()
        .slice(start)
        .filter(
          (c) => !/^(journalctl|systemctl --user (is-|show)|npm (prefix|view)|claude .*--(version|json))/.test(c),
        ),
    all: () => t.order().slice(start),
  };
}
type Running = Awaited<ReturnType<typeof running>>;

const update = (t: Running, ...args: string[]) => main(['update', ...args], t.vm);
const repair = (t: Running) => `rm -rf ${dirname(dirname(t.dist))}/.temper-*; ${INSTALL} && temper update`;
const FINISHED = [MARKETPLACE, PLUGIN('superpowers'), PLUGIN('mattpocock-skills'), 'systemctl --user daemon-reload'];

// Runs `then` before the nth sleep from now.
function onSleep(t: Running, steps: (() => void)[]) {
  const { sleep } = t.vm;
  let n = 0;
  t.vm.sleep = (ms, options) => {
    steps[n++]?.();
    return sleep(ms, options);
  };
}

// After the nth call of this program from now has ended.
function after(t: Running, call: string, then: () => void) {
  const { run } = t.vm;
  t.vm.run = async (cmd, args, options) => {
    const r = await run(cmd, args, options);
    if ([cmd, ...args].join(' ') === call) then();
    return r;
  };
}

function leavePause(t: Running, pid = 0, by = 'update') {
  writeFileSync(statePaths(t.home).pause, JSON.stringify({ since: SINCE, by, pid }));
}

describe('temper update', { concurrency: true }, () => {
  test('with nothing newer it says so and changes nothing', async () => {
    for (const latest of ['echo 0.17.0', 'echo 0.16.9']) {
      const t = await running({ latest });
      assert.equal(await update(t), 0);
      assert.equal(t.output(), 'temper 0.17.0 is the newest, and the watcher runs it: nothing to update.');
      assert.deepEqual(t.did(), []);
      assert.equal(readPause(t.home), null);
    }
  });

  test('versions are compared as numbers', async () => {
    const t = await running({ version: '0.9.0' });
    await update(t);
    assert.equal(t.version(), '0.18.0');
  });

  test('a watcher still on an older version is only restarted', async () => {
    const t = await running({ latest: 'echo 0.17.0' });
    t.report({ version: '0.16.9', current: null, watcherPaused: { since: SINCE, idle: true } });
    assert.equal(await update(t), 0);
    assert.deepEqual(t.did(), [SWITCH('restart')]);
    assert.equal(
      t.output(),
      'temper 0.17.0 is installed, but the watcher still runs 0.16.9.\nRestarted: the watcher runs 0.17.0.',
    );
    assert.equal(readPause(t.home), null);
  });

  test("a watcher from before this command gets this version's service file too", async () => {
    const t = await running({ latest: 'echo 0.17.0' });
    t.report({ current: null });
    writeFileSync(unitPath(t.home), '[Service]\nExecStart="/usr/bin/node" "/old/bin/temper-watch" "run"\n');
    assert.equal(await update(t), 0, t.output());
    assert.ok(readFileSync(unitPath(t.home), 'utf8').includes(`"${t.dist}/bin/temper" "run"`));
  });

  test('a newer version is installed when the card is done, and finishes its own update', async () => {
    const t = await running();
    t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
    onSleep(t, [
      () => {
        assert.deepEqual(t.did(), []);
        assert.equal(readPause(t.home)?.by, 'update');
        t.seen();
      },
    ]);
    assert.equal(await update(t), 0, t.output());
    assert.equal(
      t.output(),
      `temper 0.18.0 is out, and this is 0.17.0.
Waiting for LINK-20 to finish. Ctrl-C to cancel.
To not wait, run it again with --now: the card is cut off and built again later.
The watcher is off.
Installing temper 0.18.0…
If this is cut off and temper is gone: ${repair(t)}
Installed. The new version finishes the update…
  ✓ Superpowers and Matt's skills are up to date
  ✓ The watcher runs
Updated to temper 0.18.0.`,
    );
    assert.ok(t.all().indexOf(VIEW) < t.all().indexOf(SWITCH('stop')));
    assert.deepEqual(t.did(), [SWITCH('stop'), INSTALL, ...FINISHED, SWITCH('start')]);
    assert.deepEqual([t.state.enabled, t.state.active, t.version()], [true, 'active', '0.18.0']);
    assert.equal(readPause(t.home), null);
    t.report({ version: '0.18.0', current: null, watcherPaused: null });
    assert.equal(await update(t), 0);
    assert.match(t.output(), /\ntemper 0\.18\.0 is the newest, and the watcher runs it: nothing to update\.$/);
  });

  test('--now does not wait for the card', async () => {
    const t = await running();
    t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
    assert.equal(await update(t, '--now'), 0);
    assert.doesNotMatch(t.output(), /Waiting/);
    assert.equal(t.version(), '0.18.0');
  });

  test('a paused watcher stays paused, and a stopped one stopped', async () => {
    const paused = await running();
    writePause(paused.home, 'user', () => NOON - 60_000);
    paused.seen();
    assert.equal(await update(paused), 0);
    assert.equal(readPause(paused.home)?.by, 'user');
    assert.equal(paused.state.active, 'active');
    assert.match(paused.output(), /\nStill paused since 11:59: no new card starts until temper resume\.$/);

    const stopped = await running();
    Object.assign(stopped.state, { enabled: false, active: 'inactive' });
    assert.equal(await update(stopped), 0);
    assert.deepEqual([stopped.state.enabled, stopped.state.active], [false, 'inactive']);
    assert.equal(stopped.version(), '0.18.0');
    assert.match(stopped.output(), /The watcher is stopped: temper start switches it back on\./);
    assert.equal(readPause(stopped.home), null);
  });

  test('with no watcher installed only temper and the plugins are updated', async () => {
    const t = await running();
    rmSync(unitPath(t.home));
    assert.equal(await update(t), 0, t.output());
    assert.deepEqual(t.did(), [INSTALL, ...FINISHED.slice(0, 3)]);
    assert.equal(existsSync(unitPath(t.home)), false);
    assert.match(t.output(), /No watcher is installed on this VM: run temper install\./);
  });

  test('a plugin that can not be updated is a warning with the command to run', async () => {
    const t = await running({ programs: { claude: claude("echo 'no network' >&2; exit 1") } });
    assert.equal(await update(t), 0);
    assert.match(
      t.output(),
      / {2}! The plugin superpowers@claude-plugins-official couldn't be updated: no network\n {6}Fix: claude plugin update superpowers@claude-plugins-official --scope user\n/,
    );
    assert.match(t.output(), /Updated to temper 0\.18\.0\.$/);
    assert.equal(t.state.active, 'active');
  });

  test('a failed npm install starts the old version again', async () => {
    const t = await running({ install: "echo 'npm error code ENOSPC' >&2; exit 1" });
    assert.equal(await update(t), 1);
    assert.deepEqual(t.did(), [SWITCH('stop'), INSTALL, SWITCH('start')]);
    assert.equal(t.state.active, 'active');
    assert.match(t.stderr(), /^npm couldn't install temper 0\.18\.0:\n {2}npm error code ENOSPC\n/);
    assert.match(t.output(), /temper 0\.17\.0 is still installed\.\nThe watcher runs again\./);
    assert.equal(readPause(t.home), null);
    // The next one tries again.
    await update(t);
    assert.equal(t.did().filter((c) => c === INSTALL).length, 2);
  });

  test('an npm that leaves temper in pieces says how to repair it, and starts nothing', async () => {
    const t = await running({ install: '/bin/rm "$D/.claude-plugin/plugin.json"; exit 1' });
    assert.equal(await update(t), 1);
    assert.deepEqual(t.did(), [SWITCH('stop'), INSTALL]);
    assert.ok(t.stderr().endsWith(`temper's files are incomplete. To repair it: ${repair(t)}`), t.stderr());
    assert.equal(readPause(t.home), null);
  });

  test('a new version that does not stay up exits 1 with the journal and the way back, which works', async () => {
    const t = await running();
    t.state.comes = 'activating';
    assert.equal(await update(t), 1);
    assert.match(t.output(), /\n {2}temper: Kaneo rejected the key\n/);
    assert.ok(t.output().endsWith(`To go back to 0.17.0: ${BACK}`), t.output());
    assert.equal(readPause(t.home), null);
    const starts = t.did().filter((c) => c === SWITCH('start')).length;
    assert.equal(starts, 1);

    // What the way back does: npm puts the old files there, then temper update runs from them.
    setVersion(t.dist, '0.17.0');
    t.state.comes = 'active';
    const before = t.output().length;
    const installs = () => t.did().filter((c) => c === INSTALL).length;
    assert.equal(await update(t), 0, t.output());
    assert.equal(installs(), 1);
    assert.match(
      t.output().slice(before),
      /^\ntemper 0\.18\.0 is out, but it didn't work here, so it isn't installed again\. To try it again: npm install -g @gatebolt\/temper@0\.18\.0 && temper update\n/,
    );
    assert.deepEqual([t.state.active, t.version()], ['active', '0.17.0']);
    // And once more, with nothing left to put right.
    const did = t.did().length;
    assert.equal(await update(t), 0);
    assert.equal(t.did().length, did);
    assert.match(t.output(), /\nThe watcher runs 0\.17\.0: nothing to update\.$/);
    // Put there by hand, it is finished.
    setVersion(t.dist, '0.18.0');
    assert.equal(await update(t), 0);
    assert.match(t.output(), /Updated to temper 0\.18\.0\.$/);
  });

  test('a new version whose own code does not run is an error, and the watcher is started all the same', async () => {
    const t = await running({ install: `${PUT}; echo 'throw new Error("broken build")' > "$D/bin/temper"` });
    assert.equal(await update(t), 1);
    assert.deepEqual(t.did(), [SWITCH('stop'), INSTALL, SWITCH('start')]);
    assert.equal(t.state.active, 'active');
    assert.match(t.output(), /broken build/);
    assert.match(t.output(), /The new version didn't finish the update\./);
    assert.ok(t.output().endsWith(`To go back to 0.17.0: ${BACK}`));
  });

  test("a global npm folder that can't be written stops before the wait", async () => {
    const t = await running();
    t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
    const folder = join(t.home, '.npm-global', 'bin');
    chmodSync(folder, 0o555);
    try {
      assert.equal(await update(t), 1);
    } finally {
      chmodSync(folder, 0o755);
    }
    assert.match(t.output(), /You can't write to npm's global folder/);
    assert.deepEqual(t.did(), []);
    assert.doesNotMatch(t.output(), /Waiting/);
  });

  test("a temper that isn't npm's global one says so and stops", async () => {
    const elsewhere = await running();
    elsewhere.vm.pluginDir = ROOT;
    const linked = await running();
    const folder = dirname(linked.dist);
    const checkout = join(linked.home, 'checkout');
    putPackage(join(checkout, 'dist'), '0.17.0');
    rmSync(folder, { recursive: true });
    symlinkSync(checkout, folder);
    linked.vm.pluginDir = join(checkout, 'dist');
    for (const t of [elsewhere, linked]) {
      assert.equal(await update(t), 1);
      assert.match(
        t.output(),
        /^This temper runs from .*, not from npm's global folder .*npm install -g @gatebolt\/temper$/,
      );
      assert.deepEqual(t.did(), []);
    }
  });

  test('a version that is not plain never reaches a command line', async () => {
    for (const printed of ['', '0.18.0 --registry=http://evil.test', '1.2', '0.18.0-rc.1', '../x']) {
      const t = await running({ latest: `echo '${printed}'` });
      assert.equal(await update(t), 1);
      assert.match(t.output(), /npm gave no version of temper that can be installed/);
      assert.deepEqual(t.did(), []);
    }
  });

  test('npm not answering changes nothing', async () => {
    const t = await running({ latest: "echo 'npm error network' >&2; exit 1" });
    assert.equal(await update(t), 1);
    assert.match(t.output(), /^temper: can't ask npm for the newest version: npm error network$/);
    assert.deepEqual(t.did(), []);
  });

  test('when systemctl can not answer nothing changes', async () => {
    const t = await running();
    t.state.fail = 'Failed to connect to bus';
    assert.equal(await update(t), 1);
    assert.match(t.stderr(), /Failed to connect to bus/);
    assert.deepEqual(t.did(), []);
    assert.equal(readPause(t.home), null);
  });

  test('a watcher that can not be stopped is left running, and nothing is installed', async () => {
    const t = await running();
    const { run } = t.vm;
    t.vm.run = (cmd, args, options) =>
      args[1] === 'stop'
        ? Promise.resolve({ status: 1, stdout: '', stderr: 'Job was cancelled' })
        : run(cmd, args, options);
    assert.equal(await update(t), 1);
    assert.equal(t.stderr(), 'temper: systemctl --user stop temper-watch failed: Job was cancelled');
    assert.deepEqual([t.state.active, t.version()], ['active', '0.17.0']);
    assert.equal(t.did().includes(INSTALL), false);
  });

  test('another update that runs is named, and left alone', async () => {
    const other = await temperProcess('update');
    try {
      const t = await running();
      leavePause(t, other.pid);
      assert.equal(await update(t), 1);
      assert.match(t.output(), /temper: temper update is running: wait for it to end, then try again$/);
      assert.deepEqual(t.did(), []);
      assert.equal(readPause(t.home)?.pid, other.pid);
    } finally {
      await other.end();
    }
  });
});

describe('Ctrl-C during an update', { concurrency: true }, () => {
  test('while it waits leaves everything as it was', async () => {
    const t = await running();
    t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
    onSleep(t, [() => t.cancel()]);
    assert.equal(await update(t), 130);
    assert.deepEqual(t.did(), []);
    assert.equal(t.state.active, 'active');
    assert.equal(readPause(t.home), null);
  });

  test('once the watcher is off starts the old version again, before npm has begun', async () => {
    const t = await running();
    after(t, SWITCH('stop'), t.cancel);
    assert.equal(await update(t), 130);
    assert.deepEqual(t.did(), [SWITCH('stop'), SWITCH('start')]);
    assert.deepEqual([t.state.active, t.version()], ['active', '0.17.0']);
  });

  test('keeps what an earlier update that was killed left to do', async () => {
    const t = await running({ latest: 'echo 0.18.0' });
    setVersion(t.dist, '0.18.0');
    const file = join(statePaths(t.home).state, 'update.json');
    const left = JSON.stringify({ from: '0.17.0', to: '0.18.0', state: 'installing' });
    writeFileSync(file, left);
    after(t, SWITCH('stop'), t.cancel);
    assert.equal(await update(t), 130);
    assert.equal(readFileSync(file, 'utf8').trim(), left);
  });

  test('once npm has begun finishes the update', async () => {
    const t = await running();
    after(t, INSTALL, t.cancel);
    assert.equal(await update(t), 130);
    assert.match(t.stderr(), /^Finishing first\. Ctrl-C once more ends this at once and can leave the watcher off\.$/);
    assert.deepEqual([t.state.active, t.version()], ['active', '0.18.0']);
    assert.match(t.output(), /Updated to temper 0\.18\.0\.$/);
    assert.equal(readPause(t.home), null);
  });
});

// Each: where update was killed, what that leaves, what status says the fix is, and what the next update does.
describe('an update that was killed is completed by the next', { concurrency: true }, () => {
  const record = (t: Running, state = 'installing') =>
    writeFileSync(
      join(statePaths(t.home).state, 'update.json'),
      JSON.stringify({ from: '0.17.0', to: '0.18.0', state }),
    );
  const off = (t: Running) => void (t.state.active = 'inactive');
  const whole = [SWITCH('stop'), INSTALL, ...FINISHED, SWITCH('start')];
  const rest = [SWITCH('stop'), ...FINISHED, SWITCH('start')];
  for (const [where, leave, did] of [
    ['while it waited', () => {}, whole],
    ['after the stop', off, whole],
    ['while npm had not yet replaced anything', (t) => (off(t), record(t)), whole],
    ['while npm had half of it in place', (t) => (off(t), record(t), rmSync(manifest(t.dist))), whole],
    [
      'while npm had put the new version in place, perhaps not all of it',
      (t) => (off(t), record(t), setVersion(t.dist, '0.18.0')),
      whole,
    ],
    [
      'after npm, before the new version finished',
      (t) => (off(t), record(t, 'installed'), setVersion(t.dist, '0.18.0')),
      rest,
    ],
    [
      'after the start, before the pause was lifted',
      (t) => {
        record(t, 'installed');
        setVersion(t.dist, '0.18.0');
        t.report({ version: '0.18.0', current: null, watcherPaused: { since: SINCE, idle: true } });
      },
      rest,
    ],
  ] as [string, (t: Running) => unknown, string[]][]) {
    test(where, async () => {
      const t = await running();
      leavePause(t);
      leave(t);
      await main(['status'], t.vm);
      assert.match(
        t.output(),
        /Paused by a temper update that no longer runs, so no card starts\n {6}Fix: temper update\n/,
      );
      if (t.state.active === 'inactive') {
        assert.match(t.output(), /switched on but doesn't run \(inactive\)\n {6}Fix: temper update\n/);
      }
      const before = t.did().length;
      assert.equal(await update(t), 0, t.output());
      const switched = t
        .did()
        .slice(before)
        .filter((c) => !/^(gh|git|npm -|node|docker|loginctl|claude auth)/.test(c));
      assert.deepEqual(switched, did);
      assert.deepEqual([t.state.enabled, t.state.active, t.version()], [true, 'active', '0.18.0']);
      assert.equal(readPause(t.home), null);
      assert.match(t.output(), /Updated to temper 0\.18\.0\.$/);
    });
  }

  test("npm's folder of the version it was replacing is cleared, as npm fails on it", async () => {
    const scope = (t: Running) => dirname(dirname(t.dist));
    const t = await running({
      install: `[ ! -e "$D/../../.temper-Epl2zf0J" ] || { echo 'npm error code ENOTEMPTY' >&2; exit 1; }; ${PUT}`,
    });
    leavePause(t);
    record(t);
    off(t);
    mkdirSync(join(scope(t), '.temper-Epl2zf0J', 'dist'), { recursive: true });
    mkdirSync(join(scope(t), 'other'));
    assert.equal(await update(t), 0, t.output());
    assert.deepEqual(readdirSync(scope(t)).sort(), ['other', 'temper']);
  });

  test('also when the user has ended its pause, or npm does not answer', async () => {
    const t = await running({ latest: 'exit 1' });
    off(t);
    record(t, 'installed');
    setVersion(t.dist, '0.18.0');
    assert.equal(await update(t), 0, t.output());
    assert.deepEqual(t.did(), rest);
    assert.match(t.output(), /can't ask npm for the newest version/);
  });

  test('a stopped watcher stays stopped', async () => {
    const t = await running();
    Object.assign(t.state, { enabled: false, active: 'inactive' });
    leavePause(t);
    record(t, 'installed');
    setVersion(t.dist, '0.18.0');
    assert.equal(await update(t), 0);
    assert.deepEqual([t.state.enabled, t.state.active], [false, 'inactive']);
  });

  test('a watcher that is switched on but down is started, without any trace of an update', async () => {
    const t = await running({ latest: 'echo 0.17.0' });
    off(t);
    assert.equal(await update(t), 0);
    assert.equal(t.state.active, 'active');
  });
});

describe('temper finish-update', { concurrency: true }, () => {
  test('is left out of the help', async () => {
    const t = fakeVm();
    await main([], t.vm);
    assert.match(t.output(), /\n {2}update {5}/);
    assert.doesNotMatch(t.output(), /finish-update/);
  });

  test('changes nothing under a running watcher', async () => {
    const t = await running();
    assert.equal(await main(['finish-update'], t.vm), 1);
    assert.match(t.output(), /^The watcher is running, so nothing was changed: temper update stops it first\.$/);
    assert.deepEqual(t.did(), []);
  });

  test('the new unit keeps the claude and the folders of the old one, which this shell may not have', async () => {
    const t = await running();
    t.state.active = 'inactive';
    const bin = t.vm.env.PATH!;
    installed(t.home, bin);
    writeFileSync(
      unitPath(t.home),
      `[Service]\nExecStart="/n" "/s" "run" "--claude" "${bin}/claude"\nEnvironment="PATH=${bin}"\n`,
    );
    t.vm.env = { ...t.vm.env, PATH: '/nowhere' };
    assert.equal(await main(['finish-update'], t.vm), 0, t.output());
    const unit = readFileSync(unitPath(t.home), 'utf8');
    assert.ok(unit.includes(`"--claude" "${bin}/claude"\n`), unit);
    assert.match(unit, new RegExp(`^Environment="PATH=[^"]*${bin}[:"]`, 'm'));
  });

  test("a token in the shell doesn't reach claude", async () => {
    const seen = '[ -z "$ANTHROPIC_API_KEY" ] || exit 1; ';
    const t = await running({ env: { ANTHROPIC_API_KEY: 'sk' }, programs: { claude: seen + claude() } });
    t.state.active = 'inactive';
    assert.equal(await main(['finish-update'], t.vm), 0);
    assert.doesNotMatch(t.output(), /couldn't be updated/);
  });
});
