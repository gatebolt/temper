import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  appendFileSync,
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
import type { TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { statePaths } from '../lib/paths.ts';
import { main } from '../lib/vm/main.ts';
import { readPause, writePause } from '../lib/vm/pause.ts';
import { recorded } from '../lib/vm/update-outcome.ts';
import { incompleteFile, timerPath, unitPath } from '../lib/vm/service.ts';
import { CLAUDE, MARKETPLACES, NOON, PLUGINS, ROOT, fakeVm, installed, knows } from './helpers/fake-vm.ts';
import { saveBot, web } from './helpers/fake-web.ts';
import {
  AWAY,
  BACK,
  CARD,
  CLEAR,
  FINISHED,
  INSTALL,
  INSTALLS,
  PUT,
  SINCE,
  SWITCH,
  VIEW,
  WAITS,
  after,
  claude,
  leavePause,
  manifest,
  onSleep,
  putPackage,
  repair,
  running,
  setVersion,
} from './helpers/update-rig.ts';
import type { Options, Running } from './helpers/update-rig.ts';
import { stopAfter } from './helpers/stop-after.ts';
import { holdLock, temperProcess } from './helpers/temper-process.ts';

process.env.TZ = 'UTC';

const helper = (name: string) => import(pathToFileURL(join(ROOT, 'test', 'helpers', name)).href);
const { waitFor } = await helper('wait-for.mjs');
const { alive } = await helper('alive.mjs');

const update = (t: Running, ...args: string[]) => main(['update', ...args], t.vm);

describe('temper update', { concurrency: 4 }, () => {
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

  test('a watcher stopped while the update waits stays stopped, on every path', async () => {
    const starts = [
      ['still on an older version', { latest: 'echo 0.17.0' }, '0.16.9'],
      ['before a newer version', {}, '0.17.0'],
      ['from before this command', { latest: 'echo 0.17.0' }, undefined],
    ] as [string, Options, string | undefined][];
    for (const [what, options, version] of starts) {
      const t = await running(options);
      t.report({ version, current: CARD, watcherPaused: null });
      onSleep(t, [() => Object.assign(t.state, { enabled: false, active: 'inactive' })]);
      assert.equal(await update(t), 0, t.output());
      assert.deepEqual([t.state.enabled, t.state.active], [false, 'inactive'], what);
      assert.match(t.output(), /The watcher is stopped: temper start switches it back on\./, what);
      assert.doesNotMatch(t.output(), /Restarted/);
    }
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
To not wait, run it again with --now. The card is cut off: LINK-20 goes to Blocked in Kaneo, and is not built again until you act on its NEEDS YOU comment.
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
    assert.equal(
      readFileSync(statePaths(t.home).events, 'utf8'),
      `2026-12-17T12:00:02.000Z update: installing temper 0.18.0; if temper is gone afterwards: ${repair(t)}\n` +
        '2026-12-17T12:00:02.000Z update: updated — 0.17.0 → 0.18.0\n',
    );
    assert.deepEqual([t.state.enabled, t.state.active, t.version()], [true, 'active', '0.18.0']);
    assert.equal(readPause(t.home), null);
    assert.equal(await update(t), 0);
    assert.match(t.output(), /\ntemper 0\.18\.0 is the newest, and the watcher runs it: nothing to update\.$/);
  });

  const NOW_STEPS = `LINK-20 is being built: the Engineer is on task 2.
Stopping the Engineer... stopped.
The watcher is off.
LINK-20 is in Blocked. To go on: move the card to Ready.`;

  // The watcher is at work on a card, and writes its steps while systemd stops it.
  function atWork(t: Running, version = '0.17.0') {
    t.report({ version, current: { ...CARD, doing: 'the Engineer is on task 2' }, watcherPaused: null });
    const { pid, stopSteps } = statePaths(t.home);
    const line = (record: object) => `${JSON.stringify(record)}\n`;
    writeFileSync(pid, '4242\n');
    writeFileSync(stopSteps, line({ kind: 'watcher', pid: 4242 }));
    const { run } = t.vm;
    t.vm.run = async (cmd, args, options) => {
      const steps = [
        { kind: 'card', ticket: 'LINK-20', doing: 'the Engineer is on task 2' },
        { kind: 'step', text: 'Stopping the Engineer... stopped.' },
        { kind: 'card-left', ticket: 'LINK-20', how: { kind: 'blocked', wayOn: 'ready' } },
        { kind: 'over' },
      ];
      if (cmd === 'systemctl' && args[1] === 'stop') appendFileSync(stopSteps, steps.map(line).join(''));
      return run(cmd, args, options);
    };
  }

  test('--now does not wait for the card, and shows each step of its stop', async () => {
    const t = await running();
    atWork(t);
    assert.equal(await update(t, '--now'), 0);
    assert.doesNotMatch(t.output(), /Waiting|type temper start/i);
    assert.ok(t.output().includes(`\n${NOW_STEPS}\nInstalling temper 0.18.0…`), t.output());
    assert.equal(t.version(), '0.18.0');
  });

  test('--now with only an older watcher to restart shows the steps too, and restarts one without a card', async () => {
    const t = await running({ latest: 'echo 0.17.0' });
    atWork(t, '0.16.9');
    assert.equal(await update(t, '--now'), 0);
    assert.ok(t.output().endsWith(`\n${NOW_STEPS}\nRestarted: the watcher runs 0.17.0.`), t.output());
    assert.deepEqual(t.did(), [SWITCH('stop'), SWITCH('start')]);
    const idle = await running({ latest: 'echo 0.17.0' });
    idle.report({ version: '0.16.9', current: null, watcherPaused: null });
    assert.equal(await update(idle, '--now'), 0);
    assert.deepEqual(idle.did(), [SWITCH('restart')]);
  });

  test('Ctrl-C while --now stops the watcher: what became of the card is told all the same', async () => {
    const t = await running();
    atWork(t);
    after(t, SWITCH('stop'), () => t.cancel());
    assert.equal(await update(t, '--now'), 130);
    assert.match(t.output(), /\nLINK-20 is in Blocked\. To go on: move the card to Ready\.\n/);
    assert.equal(t.version(), '0.17.0');
    assert.equal(t.state.active, 'active');
  });

  test('Ctrl-C while --now restarts an older watcher: the restart was all there was to do, and is done', async () => {
    const t = await running({ latest: 'echo 0.17.0' });
    atWork(t, '0.16.9');
    after(t, SWITCH('stop'), () => t.cancel());
    assert.equal(await update(t, '--now'), 130);
    assert.doesNotMatch(t.output(), /Cancelled/);
    assert.match(t.output(), /\nLINK-20 is in Blocked\..*\nRestarted: the watcher runs 0\.17\.0\.$/);
    assert.equal(t.state.active, 'active');
  });

  test('without --now a watcher that ended by itself with its card is only restarted', async () => {
    const t = await running({ latest: 'echo 0.17.0' });
    t.report({ version: '0.16.9', current: CARD, watcherPaused: null });
    onSleep(t, [() => Object.assign(t.state, { active: 'activating' })]);
    assert.equal(await update(t), 0, t.output());
    assert.deepEqual(t.did(), [SWITCH('restart')]);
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

  test('the plugins a newer temper needs are added, with their marketplaces at the pinned commits', async () => {
    const pinned = MARKETPLACES.slice(1).map(({ repo, ref }) => `plugin marketplace add ${repo}@${ref}`);
    const installs = PLUGINS.slice(2).map(({ id }) => `plugin install ${id} --scope user`);
    const before = knows({
      ...CLAUDE,
      'plugin list --json': `echo '${JSON.stringify(PLUGINS.slice(0, 2))}'`,
      'plugin marketplace list --json': `echo '${JSON.stringify(MARKETPLACES.slice(0, 1))}'`,
      'plugin marketplace update claude-plugins-official': 'true',
      'plugin update superpowers@claude-plugins-official --scope user': 'true',
      'plugin update mattpocock-skills@claude-plugins-official --scope user': 'true',
      ...Object.fromEntries([...pinned, ...installs].map((call) => [call, 'true'])),
    });
    const t = await running({ programs: { claude: before } });
    assert.equal(await update(t), 0, t.output());
    const added = t.did().filter((call) => /^claude plugin (marketplace add|install) /.test(call));
    assert.deepEqual(
      added,
      [...pinned, ...installs].map((call) => `claude ${call}`),
    );
    assert.match(t.output(), / {2}✓ Plain English and Avoid AI writing installed\n/);
    assert.match(t.output(), /Updated to temper 0\.18\.0\.$/);
  });

  test('a pinned plugin at another commit is a warning with the commands to run, and nothing is removed', async () => {
    const stale = [MARKETPLACES[0], { ...MARKETPLACES[1], ref: 'b'.repeat(40) }, MARKETPLACES[2]];
    const before = knows({
      ...CLAUDE,
      'plugin marketplace list --json': `echo '${JSON.stringify(stale)}'`,
      'plugin marketplace update claude-plugins-official': 'true',
      'plugin update superpowers@claude-plugins-official --scope user': 'true',
      'plugin update mattpocock-skills@claude-plugins-official --scope user': 'true',
    });
    const t = await running({ programs: { claude: before } });
    assert.equal(await update(t), 0, t.output());
    assert.match(
      t.output(),
      / {2}! Plain English isn't at the commit temper pins \(a98e22f\)\n {6}Fix: claude plugin marketplace remove openhands-extensions\n {11}temper install\n/,
    );
    assert.ok(!t.did().some((call) => call.includes('marketplace remove')));
    assert.match(t.output(), / {2}✓ Superpowers and Matt's skills are up to date\n/);
  });

  test('a plugin that was switched off is switched on, and said so rather than installed', async () => {
    const off = PLUGINS.map((p, n) => (n === 2 ? { ...p, enabled: false } : p));
    const before = knows({
      ...CLAUDE,
      'plugin list --json': `echo '${JSON.stringify(off)}'`,
      'plugin marketplace update claude-plugins-official': 'true',
      'plugin update superpowers@claude-plugins-official --scope user': 'true',
      'plugin update mattpocock-skills@claude-plugins-official --scope user': 'true',
      'plugin enable plain-english-content@openhands-extensions --scope user': 'true',
    });
    const t = await running({ programs: { claude: before } });
    assert.equal(await update(t), 0, t.output());
    assert.ok(t.did().includes('claude plugin enable plain-english-content@openhands-extensions --scope user'));
    assert.match(t.output(), / {2}✓ Plain English switched on\n/);
    assert.doesNotMatch(t.output(), /Plain English installed/);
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

  test('a marketplace that can not be updated is named in the warning', async () => {
    const offline = knows({
      ...CLAUDE,
      'plugin marketplace update claude-plugins-official': "echo 'no network' >&2; exit 1",
      'plugin update superpowers@claude-plugins-official --scope user': 'true',
      'plugin update mattpocock-skills@claude-plugins-official --scope user': 'true',
    });
    const t = await running({ programs: { claude: offline } });
    assert.equal(await update(t), 0);
    assert.match(
      t.output(),
      / {2}! The marketplace claude-plugins-official couldn't be updated: no network\n {6}Fix: claude plugin marketplace update claude-plugins-official\n/,
    );
  });

  test('a failed npm install starts the old version again', async () => {
    const t = await running({ install: "echo 'npm error code ENOSPC' >&2; exit 1" });
    assert.equal(await update(t), 1);
    assert.deepEqual(t.did(), [SWITCH('stop'), INSTALL, SWITCH('start')]);
    assert.equal(t.state.active, 'active');
    assert.match(readFileSync(statePaths(t.home).events, 'utf8'), /update: installing temper 0\.18\.0/);
    assert.match(t.stderr(), /^npm couldn't install temper 0\.18\.0:\n {2}npm error code ENOSPC\n/);
    assert.match(t.output(), /temper 0\.17\.0 is still installed\.\nThe watcher runs again\./);
    assert.equal(readPause(t.home), null);
    await update(t);
    assert.equal(t.did().filter((c) => c === INSTALL).length, 2);
  });

  test('an npm that leaves temper in pieces says how to repair it, and starts nothing', async () => {
    const t = await running({ install: `${AWAY}; exit 1` });
    assert.equal(await update(t), 1);
    assert.deepEqual(t.did(), [SWITCH('stop'), INSTALL]);
    assert.ok(
      t.stderr().endsWith(`temper's files may be incomplete, so the watcher stays off. To repair it: ${repair(t)}`),
      t.stderr(),
    );
    assert.equal(readPause(t.home)?.by, 'update');
  });

  // systemd's next start, 30 s after the watcher ended, which a watcher that sees another version on disk brings on.
  const laterWith = (t: Running, works: string) => {
    if (t.state.active === 'active') t.state.active = 'activating';
    if (t.state.enabled && t.state.active === 'activating' && t.version() === works) t.state.active = 'active';
  };
  const CRASHES: [string, (t: Running) => void][] = [
    ['at once', (t) => void (t.state.comes = 'activating')],
    [
      'after a while',
      (t) => {
        // The eighth look at it, of the ten that finish-update takes.
        const state = join(t.vm.env.PATH!, 'systemctl.state');
        const looks = join(t.vm.env.PATH!, 'looks');
        const file = join(t.vm.env.PATH!, 'systemctl');
        const body = readFileSync(file, 'utf8');
        rmSync(file);
        writeFileSync(
          file,
          body.replace(
            'case "$*" in',
            `if [ "$2" = is-active ] && [ -e "${looks}" ]; then
  echo x >> "${looks}"; [ "$(/usr/bin/wc -l < "${looks}")" -lt 9 ] || { active=activating; save; }
fi
[ "$2" != start ] || echo x > "${looks}"
case "$*" in`,
          ),
          { mode: 0o755 },
        );
        assert.ok(existsSync(state));
      },
    ],
  ];
  for (const [when, breaks] of CRASHES) {
    test(`a new version that ends ${when} is left to systemd, and putting the old one back is enough`, async () => {
      const t = await running();
      breaks(t);
      assert.equal(await update(t), 1, t.output());
      assert.match(
        t.output(),
        /\n {2}It ended within 10 seconds \(activating\)\.\n {2}temper: Kaneo rejected the key\n/,
      );
      assert.ok(
        t.output().endsWith(`${BACK}\nThe watcher comes up on it by itself within a minute: temper status shows it.`),
        t.output(),
      );
      assert.deepEqual([t.state.enabled, t.state.active, t.version()], [true, 'activating', '0.18.0']);
      assert.equal(readPause(t.home), null);
      assert.equal(t.did().at(-1), SWITCH('start'));

      laterWith(t, '0.17.0');
      assert.equal(t.state.active, 'activating');
      setVersion(t.dist, '0.17.0');
      laterWith(t, '0.17.0');
      assert.equal(t.state.active, 'active');
    });
  }

  test('a new version that runs but reports nothing is said to, and the way back restarts it', async () => {
    const t = await running({ silent: true });
    assert.equal(await update(t), 0);
    assert.deepEqual([t.state.enabled, t.state.active, t.version()], [true, 'active', '0.18.0']);
    assert.ok(
      t.output().endsWith(`Updated to temper 0.18.0.
The watcher runs, but hasn't reported yet: temper status shows whether it does.
If it doesn't: ${BACK.replace('To', 'to')} && temper stop && temper start`),
      t.output(),
    );
    setVersion(t.dist, '0.17.0');
    assert.equal(await main(['stop'], t.vm), 0);
    assert.equal(await main(['start'], t.vm), 0);
    assert.deepEqual([t.state.enabled, t.state.active], [true, 'active']);
  });

  test('a new version that ends without an error is not started by systemd, so the way back starts it', async () => {
    const t = await running();
    t.state.comes = 'inactive';
    assert.equal(await update(t), 1);
    assert.equal(t.state.enabled, true);
    assert.ok(t.output().endsWith(`${BACK} && temper start`), t.output());
    setVersion(t.dist, '0.17.0');
    assert.equal(await main(['start'], t.vm), 0);
    assert.equal(t.state.active, 'active');
  });

  test('when the service file changed, the way back puts the old one there too', async () => {
    const t = await running();
    const unit = unitPath(t.home);
    const own = readFileSync(unit, 'utf8');
    writeFileSync(unit, own.replace('RestartSec=30', 'RestartSec=20'));
    t.state.comes = 'activating';
    assert.equal(await update(t), 1);
    assert.equal(readFileSync(unit, 'utf8'), own);
    assert.ok(t.output().endsWith(`${BACK} && temper start`), t.output());
  });

  test('an update tried again goes to the newest version again', async () => {
    const t = await running();
    t.state.comes = 'activating';
    assert.equal(await update(t), 1);
    setVersion(t.dist, '0.17.0');
    t.state.comes = 'active';
    assert.equal(await update(t), 0, t.output());
    assert.equal(t.did().filter((c) => c === INSTALL).length, 2);
    assert.equal(t.version(), '0.18.0');
  });

  test('a new version whose own code does not run is an error, and the watcher is started all the same', async () => {
    const t = await running({
      install: [AWAY, PUT, `echo 'throw new Error("broken build")' > "$D/bin/temper"`, CLEAR].join('\n'),
    });
    assert.equal(await update(t), 1);
    assert.deepEqual(t.did(), [SWITCH('stop'), INSTALL, SWITCH('start')]);
    assert.equal(t.state.active, 'active');
    assert.match(t.output(), /broken build/);
    assert.match(t.output(), /The new version didn't finish the update\./);
    assert.ok(
      t.output().endsWith(`${BACK}\nThe watcher restarts on it by itself between two cards: temper status shows it.`),
      t.output(),
    );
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

  test('temper not on npm yet is said in words, and nothing changes', async () => {
    const npm404 = [
      'npm error code E404',
      'npm error 404 Not Found - GET https://registry.npmjs.org/@gatebolt%2ftemper - Not found',
      "npm error 404  '@gatebolt/temper@*' is not in this registry.",
    ];
    const t = await running({ latest: `printf '%s\\n' ${npm404.map((l) => `"${l}"`).join(' ')} >&2; exit 1` });
    assert.equal(await update(t), 1);
    assert.equal(
      t.output(),
      "temper: @gatebolt/temper isn't published on npm yet, so there is no version to update to (npm error code E404)",
    );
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

  // npm killed by temper's time limit, with the old package still aside.
  const limitNpm = (t: Running) => {
    const { run } = t.vm;
    t.vm.run = (cmd, args, options) =>
      run(cmd, args, {
        ...options,
        timeoutMs: cmd === 'npm' && args[0] === 'install' ? 1000 : undefined,
      });
  };

  test('an install cut off by the time limit is not taken for whole, of the same version either', async () => {
    for (const again of [false, true]) {
      const t = await running({
        install: [AWAY, PUT, '/bin/sleep 30'].join('\n'),
        latest: again ? 'echo 0.17.0' : undefined,
        limits: true,
      });
      if (again) leavePause(t);
      limitNpm(t);
      assert.equal(await update(t), 1);
      assert.match(t.output(), /npm gave no answer in 1 s/);
      assert.doesNotMatch(t.output(), /still installed/);
      assert.match(t.output(), /temper's files may be incomplete, so the watcher stays off\./);
      assert.equal(t.state.active, 'inactive');
      assert.deepEqual(readdirSync(dirname(dirname(t.dist))).sort(), ['.temper-Epl2zf0J', 'temper']);
    }
  });

  test('when the events log can not be written, a whole temper is started again and half of one is not', async () => {
    for (const half of [false, true]) {
      const t = await running();
      mkdirSync(statePaths(t.home).events);
      if (half) mkdirSync(join(dirname(dirname(t.dist)), '.temper-Epl2zf0J'));
      assert.equal(await update(t), 1);
      assert.match(t.stderr(), /temper: EISDIR/);
      assert.equal(t.state.active, half ? 'inactive' : 'active');
      assert.equal(/may be incomplete, so the watcher stays off\. To repair it: rm -rf/.test(t.stderr()), half);
      assert.equal(t.did().includes(INSTALL), false);
    }
  });

  test('npm gives up before temper stops it', async () => {
    const t = await running({
      install: `[ "$npm_config_fetch_timeout" = 30000 ] && [ "$npm_config_fetch_retries" = 1 ] || exit 1\n${INSTALLS}`,
    });
    assert.equal(await update(t), 0, t.output());
  });

  test('a stop or a pause while npm runs is respected at the end', async () => {
    const t = await running();
    after(t, INSTALL, () => {
      Object.assign(t.state, { enabled: false });
      writePause(t.home, 'user', () => NOON);
    });
    assert.equal(await update(t), 0);
    assert.deepEqual([t.state.enabled, t.state.active, t.version()], [false, 'inactive', '0.18.0']);
    assert.equal(readPause(t.home)?.by, 'user');
  });

  test('another update that runs is named, and left alone', async (ctx) => {
    const other = await temperProcess(ctx, 'update');
    try {
      const t = await running();
      leavePause(t, other.pid);
      holdLock(t.home, 'update', other.pid);
      assert.equal(await update(t), 1);
      assert.equal(t.output(), `temper update is running (pid ${other.pid}). Try again when it ends.`);
      assert.deepEqual(t.did(), []);
      assert.equal(readPause(t.home)?.pid, other.pid);
    } finally {
      await other.end();
    }
  });
});

describe("a service that runs another copy of temper than npm's", { concurrency: 4 }, () => {
  const OLD = '/old/node/lib/node_modules/@gatebolt/temper/dist/bin/temper';
  const FOUND = `The watcher's service runs another copy of temper: ${OLD}\n      Fix: temper install`;
  async function two(options?: Options, report: object = { version: '0.16.9' }) {
    const t = await running(options);
    writeFileSync(unitPath(t.home), readFileSync(unitPath(t.home), 'utf8').replace(join(t.dist, 'bin', 'temper'), OLD));
    t.report({ ...report, current: null, watcherPaused: { since: SINCE, idle: true } });
    return t;
  }

  test('update stops before it changes anything, with a newer version or without', async () => {
    for (const [latest, report] of [
      ['echo 0.18.0', { version: '0.16.9' }],
      ['echo 0.17.0', { version: '0.16.9' }],
      ['echo 0.17.0', { version: '0.17.0' }],
      ['echo 0.17.0', {}],
    ] as [string, object][]) {
      const t = await two({ latest }, report);
      assert.equal(await update(t), 1);
      assert.equal(t.output(), `  ✗ ${FOUND}`);
      assert.deepEqual(t.did(), []);
      assert.equal(readPause(t.home), null);
      assert.ok(readFileSync(unitPath(t.home), 'utf8').includes(OLD));
    }
  });

  test('status says so with the same fix, install moves the service, and then all is well', async () => {
    const t = await two({ latest: 'echo 0.17.0', fetch: web().fetch });
    saveBot(t.home);
    const said = async (...argv: string[]) => {
      const before = t.output().length;
      const code = await main(argv, t.vm);
      return [code, t.output().slice(before)] as const;
    };
    const [, text] = await said('status');
    assert.ok(text.includes(`  ! ${FOUND}\n`), text);
    assert.doesNotMatch(text, /temper update/);
    // Both at the same version, as after installing it once more under another Node.
    t.seen();
    const [, same] = await said('status');
    assert.ok(same.includes(`  ! ${FOUND}\n`), same);

    const [code, moved] = await said('install');
    assert.equal(code, 0, moved);
    assert.ok(readFileSync(unitPath(t.home), 'utf8').includes(`"${t.dist}/bin/temper" "run"`));
    assert.equal(t.did().at(-1), SWITCH('restart'));
    assert.doesNotMatch((await said('status'))[1], /another copy|still runs/);
    assert.match((await said('update'))[1], /temper 0\.17\.0 is the newest, and the watcher runs it/);
  });

  test("an update that was cut off is finished all the same: temper install can't repair its files", async () => {
    const t = await two();
    writeFileSync(incompleteFile(t.home), '');
    await main(['status'], t.vm);
    assert.match(t.output(), /another copy of temper: .*\n {6}Fix: temper update\n/);
    t.state.active = 'inactive';
    assert.equal(await update(t), 0, t.output());
    assert.ok(readFileSync(unitPath(t.home), 'utf8').includes(`"${t.dist}/bin/temper" "run"`));
    assert.deepEqual([t.state.active, t.version()], ['active', '0.18.0']);
  });

  test('what a killed update left is put right by install then, as status says', async () => {
    const t = await two();
    leavePause(t);
    t.state.active = 'inactive';
    await main(['status'], t.vm);
    assert.match(t.output(), /doesn't run \(inactive\)\n {6}Fix: temper install\n/);
    assert.match(t.output(), /Paused by a temper update that no longer runs, .*\n {6}Fix: temper install\n/);
  });
});

const events = (t: Running) => {
  try {
    return readFileSync(statePaths(t.home).events, 'utf8');
  } catch {
    return '';
  }
};

describe('the log of how a hand update ended', { concurrency: 4 }, () => {
  test('a hand update logs updated with both versions', async () => {
    const t = await running();
    assert.equal(await update(t), 0, t.output());
    assert.match(events(t), /\n[^\n]* update: updated — 0\.17\.0 → 0\.18\.0\n$/);
  });

  test('a hand update with nothing newer logs nothing to do', async () => {
    const t = await running({ latest: 'echo 0.17.0' });
    assert.equal(await update(t), 0);
    assert.match(events(t), /^\S+ update: nothing to do — 0\.17\.0 is the newest\n$/);
  });

  test('a failed npm install logs update: failed with the reason npm gave', async () => {
    const t = await running({ install: "echo 'npm error code ENOSPC' >&2; exit 1" });
    assert.equal(await update(t), 1);
    assert.match(events(t), /\n\S+ update: failed — npm error code ENOSPC\n$/);
  });

  test('a warning before the failure is not taken for its reason', async () => {
    const t = await running();
    const { code } = await recorded(t.vm, 'update', async (v) => {
      v.err('warning: the cache is old');
      v.err("npm couldn't install temper 0.18.0:");
      v.err('  npm error code ENOSPC');
      return 1;
    });
    assert.equal(code, 1);
    assert.match(events(t), /update: failed — npm error code ENOSPC\n$/);
  });

  test('with no header the last thing said is the reason', async () => {
    const t = await running();
    await recorded(t.vm, 'update', async (v) => {
      v.err('warning: the cache is old');
      v.err('npm error code ENOSPC');
      return 1;
    });
    assert.match(events(t), /update: failed — npm error code ENOSPC\n$/);
  });

  test('a warning that ends in a colon is not taken for the reason', async () => {
    const t = await running();
    await recorded(t.vm, 'update', async (v) => {
      v.err('warning, the cache is old:');
      v.err('  it was made by npm 8');
      v.err("npm couldn't install temper 0.18.0:");
      v.err('  npm error code ENOSPC');
      return 1;
    });
    assert.match(events(t), /update: failed — npm error code ENOSPC\n$/);
  });

  test('a code from a Ctrl-C logs nothing', async () => {
    const t = await running();
    const { code } = await recorded(t.vm, 'update', async () => {
      t.cancel();
      return 130;
    });
    assert.equal(code, 130);
    assert.equal(events(t), '');
  });

  test('a cancelled update logs nothing', async () => {
    const t = await running();
    t.report({ version: '0.17.0', current: CARD, watcherPaused: null });
    onSleep(t, [() => t.cancel()]);
    assert.equal(await update(t), 130);
    assert.equal(events(t), '');
  });
});

describe('Ctrl-C during an update', { concurrency: 4 }, () => {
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

// The real process, as npm's temper runs it, with npm held up until `go`. Its pause must be one the watcher has seen.
async function launch(ctx: TestContext, t: Running, ...args: string[]) {
  const child = spawn(process.execPath, [join(t.dist, 'bin', 'temper'), ...args], { env: t.vm.env, detached: true });
  stopAfter(ctx, child);
  // An npm that outlives it ends too.
  ctx.after(() => go(t));
  let printed = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (printed += chunk));
  const ended = once(child, 'exit').then(([code]) => code as number | null);
  return { child, ended, printed: () => printed };
}
const npmRuns = (t: Running) => waitFor(() => t.did().includes(INSTALL), 'npm to run');
const go = (t: Running) => writeFileSync(join(t.home, 'go'), '');

describe('an update in a process of its own', { concurrency: 4 }, () => {
  const held = { install: [AWAY, WAITS, PUT, CLEAR].join('\n') };

  test('hang-ups, however many, do not end it, and a second Ctrl-C does', async (ctx) => {
    const t = await running(held);
    leavePause(t);
    t.seen();
    const a = await launch(ctx, t, 'update');
    await npmRuns(t);
    a.child.kill('SIGHUP');
    a.child.kill('SIGHUP');
    await wait(200);
    a.child.kill('SIGHUP');
    a.child.stdout.destroy();
    a.child.stderr.destroy();
    await wait(200);
    assert.equal(a.child.exitCode, null);
    go(t);
    assert.equal(await a.ended, 130);
    assert.deepEqual([t.state.active, t.version()], ['active', '0.18.0']);
    assert.equal(readPause(t.home), null);
    assert.deepEqual(readdirSync(dirname(dirname(t.dist))), ['temper']);

    const twice = await running(held);
    leavePause(twice);
    twice.seen();
    const b = await launch(ctx, twice, 'update');
    await npmRuns(twice);
    b.child.kill('SIGINT');
    await waitFor(() => /Finishing first/.test(b.printed()), 'the first Ctrl-C to be seen');
    b.child.kill('SIGINT');
    assert.equal(await b.ended, 130);
    assert.equal(twice.state.active, 'inactive');
  });

  test("a second update refuses while the first runs, also under the user's own pause", async (ctx) => {
    const t = await running(held);
    writePause(t.home, 'user', () => NOON);
    t.seen();
    const a = await launch(ctx, t, 'update');
    await npmRuns(t);
    const did = t.did();
    // npm has the files aside, so this one runs from a copy of them.
    const second = await update(t);
    assert.equal(second, 1);
    assert.equal(t.output(), `temper update is running (pid ${a.child.pid}). Try again when it ends.`);
    assert.deepEqual(t.did(), did);
    assert.equal(t.state.active, 'inactive');
    go(t);
    assert.equal(await a.ended, 0, a.printed());
    assert.deepEqual([t.state.active, t.version()], ['active', '0.18.0']);
  });

  test('when temper alone is killed, the next waits for what it left running', async (ctx) => {
    const t = await running(held);
    leavePause(t);
    t.seen();
    const a = await launch(ctx, t, 'update');
    await npmRuns(t);
    a.child.kill('SIGKILL');
    await a.ended;
    const did = t.did();
    assert.equal(await update(t), 1);
    const [, pid] = /temper update is running \(pid (\d+)\)/.exec(t.output()) ?? [];
    assert.ok(pid && Number(pid) !== a.child.pid, t.output());
    assert.deepEqual(t.did(), did);
    go(t);
    await waitFor(() => !alive(Number(pid)), 'npm to end');
    assert.equal(await update(t), 0, t.output());
    assert.deepEqual([t.state.active, t.version()], ['active', '0.18.0']);
    assert.equal(readPause(t.home), null);
  });
});

// Each: where update was killed, what that leaves, what status says the fix is, and what the next update does.
describe('an update that was killed is completed by the next', { concurrency: 4 }, () => {
  const scope = (t: Running) => dirname(dirname(t.dist));
  const retire = (t: Running) => mkdirSync(join(scope(t), '.temper-Epl2zf0J', 'dist'), { recursive: true });
  const off = (t: Running) => void (t.state.active = 'inactive');
  const whole = [SWITCH('stop'), INSTALL, ...FINISHED, SWITCH('start')];
  const rest = [SWITCH('stop'), ...FINISHED, SWITCH('start')];
  for (const [where, leave, did] of [
    ['while it waited', () => {}, whole],
    ['after the stop', off, whole],
    ['while npm had not yet replaced anything', (t) => off(t), whole],
    ['while npm had half of it in place', (t) => (off(t), retire(t), rmSync(manifest(t.dist))), whole],
    [
      'while npm had put the new version in place, perhaps not all of it',
      (t) => (off(t), retire(t), setVersion(t.dist, '0.18.0')),
      whole,
    ],
    ['after npm, before the new version finished', (t) => (off(t), setVersion(t.dist, '0.18.0')), whole],
    [
      'after the start, before the pause was lifted',
      (t) => {
        setVersion(t.dist, '0.18.0');
        t.report({ version: '0.18.0', current: null, watcherPaused: { since: SINCE, idle: true } });
      },
      whole,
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

  test("npm's folder of the version it was replacing is cleared, as npm fails on it, and nothing else is", async () => {
    const t = await running();
    off(t);
    retire(t);
    const others = ['.temper-short', '.temper-much-too-long', '.other-Epl2zf0J', 'temper-Epl2zf0J', 'other'];
    for (const name of others) mkdirSync(join(scope(t), name));
    writeFileSync(join(scope(t), '.temper-AAAAAAAA'), 'a file');
    const outside = join(t.home, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'kept'), '');
    symlinkSync(outside, join(scope(t), '.temper-BBBBBBBB'));
    symlinkSync(outside, join(scope(t), '.temper-Epl2zf0J', 'link'));
    assert.equal(await update(t), 0, t.output());
    assert.deepEqual(
      readdirSync(scope(t)).sort(),
      [...others, '.temper-AAAAAAAA', '.temper-BBBBBBBB', 'temper'].sort(),
    );
    assert.equal(existsSync(join(outside, 'kept')), true);
  });

  test('half a package is installed again also when the pause was ended, and never started', async () => {
    const t = await running();
    off(t);
    retire(t);
    setVersion(t.dist, '0.18.0');
    assert.equal(await update(t), 0);
    assert.deepEqual(t.did(), whole);

    const offline = await running({ latest: "echo 'npm error network' >&2; exit 1" });
    off(offline);
    retire(offline);
    assert.equal(await update(offline), 1);
    assert.deepEqual(offline.did(), []);
    assert.match(offline.stderr(), /can't ask npm for the newest version: npm error network$/);

    const fails = await running({ latest: 'echo 0.17.0', install: 'exit 1' });
    const again = INSTALL.replace('0.18.0', '0.17.0');
    off(fails);
    retire(fails);
    assert.equal(await update(fails), 1);
    assert.deepEqual(fails.did(), [SWITCH('stop'), again]);
    assert.match(fails.stderr(), /temper's files may be incomplete, so the watcher stays off\. To repair it: /);
  });

  for (const by of ['update', 'user'] as const) {
    const pause = by === 'user' ? "under the user's own pause" : 'under its own pause';
    const failing = (t: Running) => {
      off(t);
      setVersion(t.dist, '0.18.0');
      if (by === 'user') writePause(t.home, 'user', () => NOON);
      else leavePause(t);
      t.seen();
    };

    test(`a repair that fails leaves the next one to install again, ${pause}`, async () => {
      const t = await running({
        install: `[ -e "$HOME/go" ] || { echo 'npm error network' >&2; exit 1; }\n${INSTALLS}`,
      });
      failing(t);
      retire(t);
      for (const again of [1, 2]) {
        assert.equal(await update(t), 1);
        assert.match(t.stderr(), /may be incomplete, so the watcher stays off\. To repair it: .*$/);
        assert.equal(t.did().filter((c) => c === INSTALL).length, again);
        assert.deepEqual(readdirSync(scope(t)), ['temper'], "npm's own sign is gone");
        assert.equal(t.did().includes(SWITCH('start')), false);
        assert.equal(readPause(t.home)?.by, by);
      }
      const before = t.output().length;
      await main(['status'], t.vm);
      assert.match(t.output().slice(before), /doesn't run \(inactive\)\n {6}Fix: temper update\n/);
      go(t);
      assert.equal(await update(t), 0, t.output());
      assert.deepEqual([t.state.active, t.version()], ['active', '0.18.0']);
      assert.equal(readPause(t.home)?.by, by === 'user' ? 'user' : undefined);
      const did = t.did().length;
      assert.equal(await update(t), 0);
      assert.equal(t.did().length, did);
    });

    test(`killed as npm's own sign was cleared and nothing was installed yet, ${pause}`, async (ctx) => {
      const t = await running({ install: [WAITS, INSTALLS].join('\n') });
      failing(t);
      retire(t);
      const a = await launch(ctx, t, 'update');
      await npmRuns(t);
      a.child.kill('SIGINT');
      await waitFor(() => /Finishing first/.test(a.printed()), 'the first Ctrl-C to be seen');
      a.child.kill('SIGINT');
      assert.equal(await a.ended, 130);
      assert.deepEqual(readdirSync(scope(t)), ['temper']);
      go(t);
      assert.equal(await update(t), 0, t.output());
      assert.equal(t.did().filter((c) => c === INSTALL).length, 2);
      assert.equal(t.state.active, 'active');
    });
  }

  test('temper start does not start files that may be incomplete, and says what does', async () => {
    const t = await running({ install: `${AWAY}; exit 1` });
    assert.equal(await update(t), 1);
    const before = t.output().length;
    assert.equal(await main(['start'], t.vm), 1);
    assert.match(t.output().slice(before), /^\ntemper's files may be incomplete: temper update repairs them\.$/);
    assert.equal(t.state.active, 'inactive');
  });

  test('Ctrl-C during a repair that has yet to begin leaves the sign of it', async () => {
    const t = await running();
    off(t);
    retire(t);
    setVersion(t.dist, '0.18.0');
    after(t, SWITCH('stop'), t.cancel);
    assert.equal(await update(t), 130);
    assert.equal(t.did().includes(SWITCH('start')), false);
    assert.equal(readPause(t.home)?.by, 'update');
  });

  test('also when the user has ended its pause, or npm does not answer', async () => {
    const t = await running({ latest: 'exit 1' });
    off(t);
    setVersion(t.dist, '0.18.0');
    assert.equal(await update(t), 0, t.output());
    assert.deepEqual(t.did(), rest);
    assert.match(t.output(), /can't ask npm for the newest version/);
  });

  test('a stopped watcher stays stopped', async () => {
    const t = await running();
    Object.assign(t.state, { enabled: false, active: 'inactive' });
    leavePause(t);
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

describe('temper finish-update', { concurrency: 4 }, () => {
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

  const setting = (t: Running, text: string) => {
    mkdirSync(join(t.home, '.config', 'temper'), { recursive: true });
    writeFileSync(join(t.home, '.config', 'temper', 'watch.json'), text);
  };

  test('finish-update puts the timer back when on', async () => {
    const t = await running();
    t.state.active = 'inactive';
    assert.equal(await main(['finish-update'], t.vm), 0, t.output());
    assert.equal(t.state.timer, 'enabled');
    assert.ok(existsSync(timerPath(t.home)));
  });

  test('finish-update removes a timer when off', async () => {
    const t = await running();
    t.state.active = 'inactive';
    assert.equal(await main(['finish-update'], t.vm), 0, t.output());
    setting(t, '{"autoUpdate": "off"}');
    t.state.active = 'inactive';
    assert.equal(await main(['finish-update'], t.vm), 0, t.output());
    assert.equal(t.state.timer, 'disabled');
    assert.ok(!existsSync(timerPath(t.home)));
  });

  test('off stays off through an update', async () => {
    const t = await running();
    setting(t, '{"autoUpdate": "off"}');
    t.state.active = 'inactive';
    assert.equal(await main(['finish-update'], t.vm), 0, t.output());
    assert.ok(!existsSync(timerPath(t.home)));
    assert.ok(!t.did().some((c) => c.includes('temper-update')));
  });

  test("a token in the shell doesn't reach claude", async () => {
    const seen = '[ -z "$ANTHROPIC_API_KEY" ] || exit 1; ';
    const t = await running({ env: { ANTHROPIC_API_KEY: 'sk' }, programs: { claude: seen + claude() } });
    t.state.active = 'inactive';
    assert.equal(await main(['finish-update'], t.vm), 0);
    assert.doesNotMatch(t.output(), /couldn't be updated/);
  });
});
