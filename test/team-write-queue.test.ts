import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWriteQueue } from '../lib/team/write-queue.ts';

// A clock that moves only when the queue sleeps.
function fakeClock() {
  const clock = { t: 0, sleeps: [] as number[] };
  return {
    clock,
    now: () => clock.t,
    sleep: async (ms: number) => {
      clock.sleeps.push(ms);
      clock.t += ms;
    },
  };
}

test('101 writes in a minute wait for the next minute', async () => {
  const { clock, now, sleep } = fakeClock();
  const q = createWriteQueue({ perMinute: 100, now, sleep, say: () => {} });
  const at: number[] = [];
  for (let i = 0; i < 101; i++) q.push(async () => void at.push(clock.t));
  await q.flush();
  assert.equal(at.length, 101);
  assert.ok(at.slice(0, 100).every((t) => t === 0));
  assert.equal(at[100], 60_000);
  assert.deepEqual(clock.sleeps, [60_000]);
});

test('writes spread over the minute wait only until the oldest leaves it', async () => {
  const { clock, now, sleep } = fakeClock();
  const q = createWriteQueue({ perMinute: 2, now, sleep, say: () => {} });
  q.push(async () => {});
  await q.flush();
  clock.t = 30_000;
  q.push(async () => {});
  q.push(async () => {});
  await q.flush();
  assert.deepEqual(clock.sleeps, [30_000]);
});

test('a failed write is retried in order and never dropped', async () => {
  const { clock, now, sleep } = fakeClock();
  const said: string[] = [];
  const q = createWriteQueue({ perMinute: 100, now, sleep, say: (line) => said.push(line) });
  const done: string[] = [];
  let failures = 2;
  q.push(async () => void done.push('a'));
  q.push(async () => {
    if (failures-- > 0) throw new Error('kaneo said 503');
    done.push('b');
  });
  q.push(async () => void done.push('c'));
  await q.flush();
  assert.deepEqual(done, ['a', 'b', 'c']);
  assert.equal(said.length, 2);
  assert.match(said[0], /kaneo said 503/);
  // Each retry waits longer than the one before.
  assert.equal(clock.sleeps.length, 2);
  assert.ok(clock.sleeps[1] > clock.sleeps[0]);
});

test('a write refused for good is said once, recorded and dropped, and the writes behind it run', async () => {
  const { clock, now, sleep } = fakeClock();
  const said: string[] = [];
  const q = createWriteQueue({ perMinute: 100, now, sleep, say: (line) => said.push(line) });
  const done: string[] = [];
  for (const status of [403, 404, 400]) {
    q.push(async () => {
      throw Object.assign(new Error(`refused ${status}`), { status });
    });
  }
  q.push(async () => void done.push('after'));
  await q.flush();
  assert.deepEqual(done, ['after']);
  assert.equal(said.length, 3);
  assert.match(said[0], /refused 403/);
  assert.deepEqual(
    q.failed().map((f) => f.error),
    ['refused 403', 'refused 404', 'refused 400'],
  );
  assert.deepEqual(clock.sleeps, []);
});

test('a rate limit, a timeout, a server error and a network error are tried again', async () => {
  const { now, sleep } = fakeClock();
  const q = createWriteQueue({ perMinute: 100, now, sleep, say: () => {} });
  const done: number[] = [];
  for (const status of [429, 408, 503, undefined]) {
    let failed = false;
    q.push(async () => {
      if (!failed) {
        failed = true;
        throw Object.assign(new Error('try later'), { status });
      }
      done.push(status ?? 0);
    });
  }
  await q.flush();
  assert.deepEqual(done, [429, 408, 503, 0]);
  assert.deepEqual(q.failed(), []);
});

test('flush with nothing queued resolves at once', async () => {
  const { now, sleep } = fakeClock();
  await createWriteQueue({ perMinute: 100, now, sleep, say: () => {} }).flush();
});
