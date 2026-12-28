import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { loopAlive } from '../lib/loop-lock.ts';
import { statePaths } from '../lib/paths.ts';
import { main } from '../lib/vm/main.ts';
import { isLeftBy, readPause, writePause } from '../lib/vm/pause.ts';
import { enable, readStatus, removeUnit, serviceState, unitText, writeUnit } from '../lib/vm/service.ts';
import { GONE, NOON, ROOT, fakeVm, installed, putPrograms } from './helpers/fake-vm.ts';
import { holdLock, temperProcess } from './helpers/temper-process.ts';

process.env.TZ = 'UTC';

const CLAUDE = '/home/watcher/.local/bin/claude';
const BUILDING = {
  version: '0.17.0',
  current: { ticket: 'LINK-20', phase: 'tests', startedAt: '2026-12-17T11:48:00.000Z' },
  watcherPaused: null,
};
const SHOWN_LATER = "The boards aren't read yet. temper status shows soon which cards wait for you.";
const IDLE = { ...BUILDING, current: null };

async function running(options: Parameters<typeof fakeVm>[0] = {}) {
  const t = fakeVm(options);
  await writeUnit(t.vm, CLAUDE);
  await enable(t.vm);
  return { ...t, unit: join(t.home, '.config', 'systemd', 'user', 'temper-watch.service') };
}

test('pause keeps the watcher from starting cards, and names the one still finishing', async () => {
  const t = await running();
  t.report(BUILDING);
  assert.equal(await main(['pause'], t.vm), 0);
  assert.deepEqual(readPause(t.home), { since: '2026-12-17T12:00:00.000Z', by: 'user' });
  assert.equal(
    t.output(),
    [
      'Paused: no new card starts until temper resume, not even after a reboot.',
      'LINK-20 is still finishing. Open PRs are still followed.',
    ].join('\n'),
  );
  assert.equal(t.state.active, 'active');
});

test('a second pause keeps the time of the first', async () => {
  const t = await running();
  t.report(IDLE);
  await main(['pause'], t.vm);
  await t.vm.sleep(60_000);
  assert.equal(await main(['pause'], t.vm), 0);
  assert.equal(readPause(t.home)?.since, '2026-12-17T12:00:00.000Z');
  assert.match(t.output(), /Already paused since 12:00: no new card starts until temper resume/);
});

test("pausing while another command has the watcher paused makes the pause the user's, from the same time", async () => {
  const t = await running();
  writePause(t.home, 'update', () => NOON - 60_000);
  assert.equal(await main(['pause'], t.vm), 0);
  assert.deepEqual(readPause(t.home), { since: '2026-12-17T11:59:00.000Z', by: 'user' });
});

test('pause and resume on a watcher that is off say so', async () => {
  const t = await running();
  t.report(BUILDING);
  t.state.active = 'inactive';
  assert.equal(await main(['pause'], t.vm), 0);
  assert.doesNotMatch(t.output(), /LINK-20/);
  assert.match(t.output(), /The watcher is stopped: temper start switches it back on\.$/);
  assert.equal(await main(['resume'], t.vm), 0);
  assert.match(t.output(), /\ntemper is off\. Type: temper start$/);
  assert.equal(readPause(t.home), null);
  assert.equal(t.state.active, 'inactive');

  const bare = fakeVm();
  assert.equal(await main(['pause'], bare.vm), 0);
  assert.match(bare.output(), /No watcher is installed on this VM: run temper install\.$/);
  assert.equal(readPause(bare.home)?.by, 'user');
});

test('resume ends a pause, and says when there is none', async () => {
  const t = await running();
  await main(['pause'], t.vm);
  assert.equal(await main(['resume'], t.vm), 0);
  assert.equal(readPause(t.home), null);
  assert.match(t.output(), /Resumed: the watcher takes cards again\.$/);
  assert.equal(await main(['resume'], t.vm), 0);
  assert.match(t.output(), /Not paused, so there is nothing to resume\.$/);
});

const OFF = 'temper is off. It stays off until you type: temper start';

// A watcher that runs, and what it writes about its stop while systemd ends it.
async function stopping(current: object | null, records: object[] = [{ kind: 'over' }], options = {}) {
  const t = await running(options);
  t.report({ ...BUILDING, current });
  const { pid, stopSteps } = statePaths(t.home);
  writeFileSync(pid, '4242\n');
  writeFileSync(stopSteps, `${JSON.stringify({ kind: 'watcher', pid: 4242 })}\n`);
  const { run } = t.vm;
  t.vm.run = async (cmd, args, opts) => {
    if (args.includes('disable')) for (const one of records) appendFileSync(stopSteps, `${JSON.stringify(one)}\n`);
    return run(cmd, args, opts);
  };
  return t;
}

test('stop shows each step without a question, with and without a terminal', async () => {
  for (const tty of [true, false]) {
    const current = { ...BUILDING.current, doing: 'the Engineer is on task 2' };
    const records = [
      { kind: 'card', ticket: 'LINK-20', doing: current.doing },
      { kind: 'step', text: 'Stopping the Engineer... stopped.' },
      { kind: 'step', text: 'Saving its unfinished work... saved on the branch and on GitHub.' },
      { kind: 'step', text: 'Writing PROGRESS on the card... written.' },
      { kind: 'card-left', ticket: 'LINK-20', how: { kind: 'blocked', wayOn: 'ready' } },
      { kind: 'over' },
    ];
    const t = await stopping(current, records, { tty });
    assert.equal(await main(['stop'], t.vm), 0);
    assert.deepEqual([t.state.enabled, t.state.active], [false, 'inactive']);
    assert.equal(
      t.output(),
      `LINK-20 is being built: the Engineer is on task 2.
Stopping the Engineer... stopped.
Saving its unfinished work... saved on the branch and on GitHub.
Writing PROGRESS on the card... written.
${OFF}
LINK-20 is in Blocked. To go on: type temper start, then move the card to Ready.`,
    );
  }
});

test('stop without a card only says that temper is off', async () => {
  const t = await stopping(null);
  assert.equal(await main(['stop'], t.vm), 0);
  assert.equal(t.output(), OFF);
});

test('stop while a pull request is being opened says that, not that the card is being built', async () => {
  const t = await stopping({ ...BUILDING.current, phase: 'land' });
  assert.equal(await main(['stop'], t.vm), 0);
  assert.equal(
    t.output(),
    `LINK-20's pull request is being opened.\n${OFF}\nLINK-20's pull request is opened once temper runs again.`,
  );
});

test('stop on a watcher that is off already, or on its way, leaves it off for good and shows no step', async () => {
  for (const [active, said] of [
    ['inactive', 'Already off.'],
    ['failed', 'Already off.'],
    ['deactivating', 'temper is stopping already.'],
  ]) {
    const t = await stopping(BUILDING.current);
    t.state.active = active;
    assert.equal(await main(['stop'], t.vm), 0);
    assert.deepEqual([t.state.enabled, t.state.active], [false, 'inactive'], active);
    assert.equal(t.output(), `${said}\n${OFF}`);
  }
});

test('stop between two automatic restarts names the card that the last watcher could not finish', async () => {
  for (const [current, about] of [
    [BUILDING.current, ['temper had ended by itself while LINK-20 was being built. temper start puts it right.']],
    [null, []],
  ] as [object | null, string[]][]) {
    const t = await stopping(current, []);
    t.state.active = 'activating';
    assert.equal(await main(['stop'], t.vm), 0);
    assert.deepEqual([t.state.enabled, t.state.active], [false, 'inactive']);
    assert.equal(t.output(), [OFF, ...about].join('\n'));
  }
});

test('Ctrl-C while temper stops does not keep it on, and is answered', async () => {
  const t = await stopping(null);
  const { run } = t.vm;
  t.vm.run = async (cmd, args, options) => {
    if (args.includes('disable')) t.cancel();
    return run(cmd, args, options);
  };
  assert.equal(await main(['stop'], t.vm), 0);
  assert.deepEqual([t.state.enabled, t.state.active], [false, 'inactive']);
  assert.equal(t.output(), `temper stops all the same. Ctrl-C once more leaves this command.\n${OFF}`);
});

test('stop with no watcher installed has nothing to do', async () => {
  const t = fakeVm();
  assert.equal(await main(['stop'], t.vm), 0);
  assert.match(t.output(), /No watcher is installed on this VM, so there is nothing to stop\./);
});

test('start undoes stop, and is safe to run twice', async () => {
  const t = await running();
  await main(['stop'], t.vm);
  assert.equal(await main(['start'], t.vm), 0);
  assert.deepEqual([t.state.enabled, t.state.active], [true, 'active']);
  assert.match(t.output(), /Started: the watcher is on, and comes back after a reboot\.\nThe boards aren't read yet\./);
  assert.equal(await main(['start'], t.vm), 0);
  assert.match(t.output(), /Already running\.\nThe boards aren't read yet\./);
  assert.equal(t.state.active, 'active');
});

test('resume while temper is off names temper start, also without a pause', async () => {
  const t = await running();
  t.state.active = 'inactive';
  assert.equal(await main(['resume'], t.vm), 0);
  assert.equal(t.output(), 'temper is off. Type: temper start');
  assert.equal(t.state.active, 'inactive');
});

const seconds = (n: number) => new Date(NOON + n * 1000).toISOString();
const WAITING = [
  { ticket: 'LINK-18', needs: 'ready' },
  { ticket: 'LINK-17', needs: 'answer' },
  { ticket: 'LINK-16', needs: 'none' },
  { ticket: 'LINK-15', needs: null },
];
const ALL_WAITING =
  'Waiting for you: LINK-18 (move it to Ready), LINK-17 (answer its question), LINK-16 (see the card), LINK-15 (see the card).';

type Watched = { active?: string; begunAt?: number; whileItStarts?: (t: Awaited<ReturnType<typeof running>>) => void };

// What the watcher has reported after so many seconds. `begunAt`: when it took its lock.
async function startMeets(
  ctx: TestContext,
  reports: Record<number, object>,
  { active = 'inactive', begunAt = 0, whileItStarts = () => {} }: Watched = {},
) {
  const t = await running();
  t.state.active = active;
  const watcher = await temperProcess(ctx, 'run');
  const { sleep, run } = t.vm;
  const arrive = () => {
    const second = (t.vm.now() - NOON) / 1000;
    if (second === Math.max(begunAt, 0)) takeLock(t.home, watcher.pid, begunAt);
    if (reports[second]) t.report(reports[second]);
  };
  t.vm.run = async (cmd, args, options) => {
    const r = await run(cmd, args, options);
    if (args.includes('enable')) {
      whileItStarts(t);
      arrive();
    }
    return r;
  };
  t.vm.sleep = async (ms, options) => {
    await sleep(ms, options);
    arrive();
  };
  assert.equal(await main(['start'], t.vm), 0);
  return { t, last: t.output().split('\n').at(-1), waited: (t.vm.now() - NOON) / 1000 };
}

function takeLock(home: string, pid: number, second: number) {
  const file = statePaths(home).pid;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${pid}\n`);
  const at = new Date(seconds(second));
  utimesSync(file, at, at);
}

test('start ends with the cards that wait for the user, once this watcher has read the boards', async (ctx) => {
  const { last, waited } = await startMeets(ctx, {
    0: { updatedAt: seconds(-60), waitsForUser: [{ ticket: 'LINK-1', needs: 'ready' }] },
    2: { updatedAt: seconds(2), waitsForUser: null },
    3: { updatedAt: seconds(3), waitsForUser: WAITING },
  });
  assert.equal(last, ALL_WAITING);
  assert.equal(waited, 3);
});

test('start says when no card waits', async (ctx) => {
  const { last } = await startMeets(ctx, { 1: { updatedAt: seconds(1), waitsForUser: [], skipped: [] } });
  assert.equal(last, 'No card waits for you.');
});

test('start waits 30 seconds for the boards at most, also with the report of an older temper', async (ctx) => {
  const { last, waited } = await startMeets(ctx, { 0: { updatedAt: seconds(1), blocked: ['LINK-18'] } });
  assert.equal(last, SHOWN_LATER);
  assert.equal(waited, 30);
});

test('start on a watcher that runs already shows its list at once', async (ctx) => {
  const report = { updatedAt: seconds(-20), waitsForUser: WAITING };
  const { last, waited } = await startMeets(ctx, { 0: report }, { active: 'active', begunAt: -60 });
  assert.equal(last, ALL_WAITING);
  assert.equal(waited, 0);
});

test('start on a watcher that has just begun does not show the list of the one before it', async (ctx) => {
  const { last, waited } = await startMeets(
    ctx,
    {
      0: { updatedAt: seconds(-86_400), waitsForUser: [{ ticket: 'LINK-1', needs: 'ready' }] },
      2: { updatedAt: seconds(2), waitsForUser: WAITING },
    },
    { active: 'active', begunAt: -1 },
  );
  assert.equal(last, ALL_WAITING);
  assert.equal(waited, 2);
});

for (const [what, leavesLock] of [
  ['ends', false],
  ['is killed, and leaves its lock', true],
] as const) {
  test(`start while a stop is under way waits for the new watcher, when the old one ${what}`, async (ctx) => {
    const old = await temperProcess(ctx, 'run');
    await old.end();
    const { last, waited } = await startMeets(
      ctx,
      { 3: { updatedAt: seconds(3), waitsForUser: WAITING } },
      {
        active: 'deactivating',
        begunAt: 2,
        whileItStarts: (t) => {
          t.report({ updatedAt: seconds(0), waitsForUser: [] });
          if (leavesLock) takeLock(t.home, old.pid, -600);
        },
      },
    );
    assert.equal(last, ALL_WAITING);
    assert.equal(waited, 3);
  });
}

test('start names each board that temper could not read', async (ctx) => {
  const skipped = [
    { name: 'KAN (o/app)', reason: 'could not fetch:\nno route', passes: true, fix: null },
    { name: 'APP (o/other)', reason: 'Kaneo refused a request (403)' },
  ];
  const notRead =
    'Not read: KAN (o/app): could not fetch: no route\nNot read: APP (o/other): Kaneo refused a request (403)';
  for (const [waitsForUser, line] of [
    [WAITING, ALL_WAITING],
    [[], 'No card waits for you on the boards that temper could read.'],
  ] as const) {
    const { t } = await startMeets(ctx, { 1: { updatedAt: seconds(1), waitsForUser, skipped } });
    assert.ok(t.output().endsWith(`\n${line}\n${notRead}`), t.output());
  }
});

test('Ctrl-C while start waits for the boards ends the wait, and says that temper is on', async () => {
  const t = await running();
  t.state.active = 'inactive';
  const { sleep } = t.vm;
  t.vm.sleep = (ms, options) => {
    t.cancel();
    return sleep(ms, options);
  };
  assert.equal(await main(['start'], t.vm), 0);
  assert.equal(t.state.active, 'active');
  assert.ok(t.output().endsWith('a reboot.\ntemper is on. temper status shows which cards wait for you.'), t.output());
});

test('start on a paused watcher says it is still paused, and how to resume', async () => {
  const t = await running();
  writePause(t.home, 'user', () => NOON - 26 * 3_600_000);
  await main(['stop'], t.vm);
  assert.equal(await main(['start'], t.vm), 0);
  assert.match(
    t.output(),
    /Still paused since 2026-12-16 10:00: no new card starts until temper resume\.\nThe boards aren't read yet\./,
  );
  assert.equal(readPause(t.home)?.by, 'user');
});

test('start renews a service file that differs, so that another version of temper runs as its own', async () => {
  const t = await running();
  await main(['start'], t.vm);
  const own = readFileSync(t.unit, 'utf8');
  const other = own.replace('RestartSec=30', 'RestartSec=5');
  for (const [active, said] of [
    ['inactive', /Started: the watcher is on, and comes back after a reboot\.\nThe boards aren't read yet\./],
    ['activating', /temper logs shows why it ended\.\nThe boards/],
    ['active', /Already running\.\nIts service file was renewed, and counts from its next start\.\nThe boards/],
  ] as [string, RegExp][]) {
    writeFileSync(t.unit, other);
    t.state.active = active;
    assert.equal(await main(['start'], t.vm), 0);
    assert.equal(readFileSync(t.unit, 'utf8'), own);
    assert.match(t.output(), said);
    assert.deepEqual(t.calls('systemctl').at(-2)!.args, ['--user', 'daemon-reload']);
    assert.equal(t.state.active, 'active');
  }
  assert.equal(await main(['start'], t.vm), 0);
  assert.match(t.output(), /Already running\.\nThe boards aren't read yet\./);
});

test('start still switches the watcher on when its service file can not be renewed', async () => {
  const t = fakeVm({ programs: { claude: GONE } });
  installed(t.home);
  assert.equal(await main(['start'], t.vm), 0);
  assert.match(t.stderr(), /^The service file couldn't be renewed: Claude Code isn't installed$/);
  assert.equal(t.state.active, 'active');
});

test("start leaves another copy's service file as it is, and says which copy runs", async () => {
  for (const script of ['/plugins/temper/bin/temper-watch', '/usr/lib/node_modules/@gatebolt/temper/dist/bin/temper']) {
    const t = await running();
    const other = readFileSync(t.unit, 'utf8').replace(`${ROOT}/bin/temper`, script);
    writeFileSync(t.unit, other);
    Object.assign(t.state, { enabled: false, active: 'inactive' });
    assert.equal(await main(['start'], t.vm), 0);
    assert.equal(readFileSync(t.unit, 'utf8'), other);
    assert.deepEqual([t.state.enabled, t.state.active], [true, 'active']);
    assert.equal(
      t.output(),
      `Started: the watcher is on, and comes back after a reboot.
The service runs another copy of temper: ${script}. temper install moves it to this one.
${SHOWN_LATER}`,
    );
  }
});

test('start with no unit says to install', async () => {
  const t = fakeVm();
  assert.equal(await main(['start'], t.vm), 1);
  assert.equal(t.output(), 'No watcher is installed on this VM: run temper install.');
});

test('a switch that systemd refuses is reported, and nothing claims to have worked', async () => {
  for (const [name, verb] of [
    ['stop', 'disable'],
    ['start', 'enable'],
  ]) {
    const refuses = `case "$2" in is-active) echo active ;; daemon-reload) ;; *) echo 'Access denied' >&2; exit 1 ;; esac`;
    const t = fakeVm({ programs: { systemctl: refuses } });
    installed(t.home);
    assert.equal(await main([name], t.vm), 1);
    assert.equal(t.output(), `temper: systemctl --user ${verb} --now temper-watch failed: Access denied`);
  }
});

test('when systemctl can not answer, every switch says why and how to fix it, and changes nothing', async () => {
  for (const name of ['pause', 'resume', 'stop', 'start']) {
    const t = await running();
    if (name === 'resume') writePause(t.home, 'user', () => NOON);
    const before = readPause(t.home);
    t.state.fail = 'Failed to connect to bus: No medium found';
    assert.equal(await main([name], t.vm), 1);
    assert.equal(t.stdout(), '');
    assert.match(t.stderr(), /^temper: .*Failed to connect to bus: No medium found.*$/);
    assert.match(t.stderr(), /machinectl shell watcher@/);
    assert.match(t.stderr(), /export XDG_RUNTIME_DIR=\/run\/user\/\$\(id -u\)/);
    assert.deepEqual(readPause(t.home), before);
    assert.equal(t.calls('systemctl').at(-1)!.args[1], 'is-active');
  }
});

test('resume and start refuse while another command is at work, and stop and pause do not', async (ctx) => {
  for (const by of ['update', 'rotate', 'prune', 'install'] as const) {
    const t = await running();
    const other = await temperProcess(ctx, by);
    const file = statePaths(t.home).pause;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ since: '2026-12-17T12:00:00.000Z', by: 'update', pid: other.pid }));
    holdLock(t.home, by, other.pid);
    const refusal = `temper ${by} is running (pid ${other.pid}). Try again when it ends.`;
    try {
      const calls = t.calls('systemctl').length;
      assert.equal(await main(['resume'], t.vm), 1);
      assert.equal(await main(['start'], t.vm), 1);
      assert.equal(t.output(), `${refusal}\n${refusal}`);
      assert.equal(t.calls('systemctl').length, calls);
      assert.equal(readPause(t.home)?.by, 'update');
      assert.equal(await main(['pause'], t.vm), 0);
      assert.equal(readPause(t.home)?.by, 'user');
      assert.equal(await main(['stop'], t.vm), 0);
      assert.deepEqual([t.state.enabled, t.state.active], [false, 'inactive']);
    } finally {
      await other.end();
    }
    assert.equal(await main(['start'], t.vm), 0);
    assert.equal(await main(['resume'], t.vm), 0);
    assert.equal(readPause(t.home), null);
  }
});

test("a command's pause is left behind once its command has ended, whoever holds the lock then", async (ctx) => {
  const t = fakeVm();
  assert.equal(isLeftBy(t.home, 'update'), false);
  writePause(t.home, 'user');
  assert.equal(isLeftBy(t.home, 'user'), false);
  writePause(t.home, 'update');
  assert.equal(isLeftBy(t.home, 'update'), true);
  assert.equal(isLeftBy(t.home, 'rotate'), false);
  const other = await temperProcess(ctx, 'update');
  try {
    holdLock(t.home, 'update', other.pid);
    assert.equal(isLeftBy(t.home, 'update'), false);
    holdLock(t.home, 'rotate', other.pid);
    assert.equal(isLeftBy(t.home, 'update'), true);
  } finally {
    await other.end();
  }
});

test('start says when the watcher keeps ending by itself', async () => {
  const t = await running();
  t.state.active = 'activating';
  assert.equal(await main(['start'], t.vm), 0);
  assert.match(t.output(), /^The watcher ended by itself and systemd is starting it again/);
  assert.doesNotMatch(t.output(), /Already running/);
});

test('the unit runs this temper, in words systemd reads back and the lock knows as a watcher', async () => {
  const t = await running();
  const text = readFileSync(t.unit, 'utf8');
  assert.ok(text.includes(`ExecStart="${process.execPath}" "${ROOT}/bin/temper" "run" "--claude" "${CLAUDE}"\n`), text);
  assert.match(text, /\nRestart=on-failure\nRestartSec=30\nTimeoutStopSec=90\n/);
  const argv = [.../^ExecStart=(.*)$/m.exec(text)![1].matchAll(/"([^"]*)"/g)].map((m) => `${m[1]}\0`).join('');
  assert.equal(loopAlive(process.ppid, { commandLine: () => argv }), true);
});

test('writeUnit says whether the file changed, and has systemd read it every time', async () => {
  const t = fakeVm({ pluginDir: '/p 100%/a$b' });
  assert.equal(await writeUnit(t.vm, CLAUDE), true);
  assert.equal(await writeUnit(t.vm, CLAUDE), false);
  assert.equal(await writeUnit(t.vm, '/opt/claude'), true);
  assert.deepEqual(
    t.calls('systemctl').map((c) => c.args),
    Array(3).fill(['--user', 'daemon-reload']),
  );
  const text = readFileSync(join(t.home, '.config', 'systemd', 'user', 'temper-watch.service'), 'utf8');
  assert.ok(text.includes('"/p 100%%/a$$b/bin/temper" "run" "--claude" "/opt/claude"\n'), text);
});

test("paths in the unit are quoted as systemd reads them, with node's folder first", () => {
  const node = '/opt/n v/bin/node';
  const claude = '/c/"x"/claude';
  const text = unitText({ node, script: '/p 100%/a$b/temper', claude, folders: ['/opt/n v/bin', '/c/"x"', '/100%$'] });
  assert.ok(
    text.includes('ExecStart="/opt/n v/bin/node" "/p 100%%/a$$b/temper" "run" "--claude" "/c/\\"x\\"/claude"\n'),
    text,
  );
  assert.ok(text.includes('Environment="PATH=/opt/n v/bin:/c/\\"x\\":/100%%$"\n'), text);
});

test("the unit's PATH has the folders where each tool was found, in order and once each", async () => {
  const t = fakeVm({ programs: { gh: GONE, git: GONE } });
  const bin = t.vm.env.PATH!;
  const [one, two, link] = ['one', 'two', 'link'].map((name) => join(dirname(t.home), name));
  // The fake systemctl works only from the VM's own folder.
  putPrograms(one, { gh: GONE, npm: GONE, systemctl: GONE });
  putPrograms(two, { systemctl: GONE });
  // As fnm's folder for one shell: it leads to the folder of the node itself.
  symlinkSync(bin, link);
  t.vm.env.PATH = `relative:${one}:${two}:${link}`;
  await writeUnit(t.vm, join(bin, 'claude'));
  const text = readFileSync(join(t.home, '.config', 'systemd', 'user', 'temper-watch.service'), 'utf8');
  const folders = [dirname(process.execPath), bin, two, one, '/usr/local/bin', '/usr/bin', '/bin'];
  assert.ok(text.includes(`Environment="PATH=${[...new Set(folders)].join(':')}"\n`), text);
});

test('removeUnit switches the service off and removes it, and does nothing the second time', async () => {
  const t = await running();
  await removeUnit(t.vm);
  assert.equal(existsSync(t.unit), false);
  assert.deepEqual([t.state.enabled, t.state.active], [false, 'inactive']);
  assert.equal(await serviceState(t.vm), 'missing');
  const calls = t.calls('systemctl').length;
  await removeUnit(t.vm);
  assert.equal(t.calls('systemctl').length, calls);
});

test('the service is running while systemd has it on, starting or reloading', async () => {
  const t = await running();
  for (const [active, expected] of [
    ['active', 'running'],
    ['activating', 'running'],
    ['reloading', 'running'],
    ['refreshing', 'running'],
    ['deactivating', 'stopped'],
    ['inactive', 'stopped'],
    ['failed', 'stopped'],
  ]) {
    t.state.active = active;
    assert.equal(await serviceState(t.vm), expected, active);
  }
});

test('a status file that is missing, cut short or not a report is null', () => {
  const t = fakeVm();
  assert.equal(readStatus(t.vm), null);
  t.report(BUILDING);
  assert.equal(readStatus(t.vm)?.current?.ticket, 'LINK-20');
  for (const text of ['', '{"version": "0.1', 'null', '[]', '7']) {
    writeFileSync(statePaths(t.home).status, text);
    assert.equal(readStatus(t.vm), null, text);
  }
});
