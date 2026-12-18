import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { CommandRunning, isUnderLock, lockHolder, locked } from '../lib/vm/lock.ts';
import { fakeVm } from './helpers/fake-vm.ts';
import { stopAfter } from './helpers/stop-after.ts';
import { holdLock, temperProcess } from './helpers/temper-process.ts';

const skip = !existsSync('/proc/self/stat') && 'no /proc';
const files = (home: string) =>
  existsSync(statePaths(home).state) ? readdirSync(statePaths(home).state).filter((f) => f.startsWith('command')) : [];
const started = (pid: number) => readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[19];

async function program(ctx: TestContext) {
  const child = spawn('sleep', ['30']);
  stopAfter(ctx, child);
  await once(child, 'spawn');
  return {
    pid: child.pid!,
    end: async () => {
      child.kill('SIGKILL');
      await once(child, 'exit');
    },
  };
}

test('the lock is held while the command works, and given back however it ends', async () => {
  const t = fakeVm();
  assert.equal(lockHolder(t.home), null);
  assert.equal(await locked(t.vm, 'prune', async () => lockHolder(t.home)?.by), 'prune');
  assert.deepEqual(files(t.home), []);
  const fails = locked(t.vm, 'install', async () => {
    throw new Error('it broke');
  });
  await assert.rejects(fails, /it broke/);
  assert.deepEqual(files(t.home), []);
});

test('a live command keeps another out, and its lock is left as it is', async (ctx) => {
  const t = fakeVm();
  const other = await temperProcess(ctx, 'prune');
  holdLock(t.home, 'prune', other.pid);
  const says = `temper prune is running (pid ${other.pid}). Try again when it ends.`;
  let ran = false;
  await assert.rejects(
    locked(t.vm, 'update', async () => (ran = true)),
    (err) => err instanceof CommandRunning && err.message === says,
  );
  assert.equal(ran, false);
  assert.deepEqual(lockHolder(t.home), { by: 'prune', pid: other.pid });
  await other.end();
  assert.equal(lockHolder(t.home), null);
  await locked(t.vm, 'update', async () => assert.equal(lockHolder(t.home)?.by, 'update'));
});

test('the programs a command runs are recorded while they run, and only then', async () => {
  const t = fakeVm({ programs: { npm: 'exit 3' } });
  const record = () => JSON.parse(readFileSync(join(statePaths(t.home).state, 'command.json'), 'utf8'));
  await locked(t.vm, 'update', async (vm) => {
    const runs = vm.run('npm', []);
    assert.equal(record().children.length, 1);
    assert.equal((await runs).status, 3);
    assert.deepEqual(record(), { by: 'update', pid: process.pid, children: [] });
  });
});

test('a command that is gone holds the lock for as long as a program it started runs', async (ctx) => {
  const t = fakeVm();
  const npm = await program(ctx);
  holdLock(t.home, 'update', 0, [{ pid: npm.pid, started: null }]);
  // No pid of 0 is ever a lock's: the same with one that is gone.
  assert.equal(lockHolder(t.home), null);
  const gone = await program(ctx);
  await gone.end();
  holdLock(t.home, 'update', gone.pid, [{ pid: npm.pid, started: null }]);
  assert.deepEqual(lockHolder(t.home), { by: 'update', pid: npm.pid });
  await assert.rejects(
    locked(t.vm, 'update', async () => {}),
    CommandRunning,
  );
  await npm.end();
  assert.equal(await locked(t.vm, 'update', async () => 'ran'), 'ran');
});

test('a program is told from another that got its pid', { skip }, async (ctx) => {
  const t = fakeVm();
  const gone = await program(ctx);
  await gone.end();
  const npm = await program(ctx);
  holdLock(t.home, 'update', gone.pid, [{ pid: npm.pid, started: started(npm.pid) }]);
  assert.equal(lockHolder(t.home)?.pid, npm.pid);
  holdLock(t.home, 'update', gone.pid, [{ pid: npm.pid, started: '1' }]);
  assert.equal(lockHolder(t.home), null);
  await npm.end();
});

test('a command that started this one is not another one', { skip }, async (ctx) => {
  const t = fakeVm();
  const lock = new URL('../lib/vm/lock.ts', import.meta.url).href;
  const asks = `import(${JSON.stringify(lock)}).then((m) => console.log(JSON.stringify(m.commandByProcess(${JSON.stringify(t.home)}))))`;
  // As `temper install`, with a shell between it and the one that looks.
  const script = join(t.home, 'temper');
  writeFileSync(
    script,
    `console.log(require('node:child_process').spawnSync('sh', ['-c', '"$0" -e "$1"; true', process.execPath, ${JSON.stringify(asks)}], { encoding: 'utf8' }).stdout);`,
  );
  const env = { ...process.env, HOME: t.home };
  const found = () => JSON.parse(spawnSync(process.execPath, [script, 'install'], { encoding: 'utf8', env }).stdout);
  assert.equal(found(), null);
  const other = await temperProcess(ctx, 'prune', { HOME: t.home });
  assert.deepEqual(found(), { by: 'prune', pid: other.pid });
});

test('a command that lost its lock leaves what the next holder wrote', async () => {
  const t = fakeVm();
  await locked(t.vm, 'update', async () => holdLock(t.home, 'prune', process.ppid));
  const { state } = statePaths(t.home);
  assert.equal(readFileSync(join(state, 'command.pid'), 'utf8'), `${process.ppid}\n`);
  assert.equal(JSON.parse(readFileSync(join(state, 'command.json'), 'utf8')).by, 'prune');
});

test("a lock under this process's own pid that it didn't take is from before, and a program of the lock's knows it", async () => {
  const t = fakeVm();
  holdLock(t.home, 'update', process.pid);
  assert.equal(lockHolder(t.home), null);
  assert.equal(isUnderLock(t.home), false);
  holdLock(t.home, 'update', process.ppid, [{ pid: process.pid, started: null }]);
  assert.equal(isUnderLock(t.home), true);
});
