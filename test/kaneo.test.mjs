import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '../lib/kaneo.mjs';

function rig(responses = []) {
  let t = 0;
  const sleeps = [];
  const starts = [];
  const queue = [...responses];
  const fetch = async () => {
    starts.push(t);
    const r = queue.shift() ?? { status: 200, headers: {}, body: '{}' };
    return {
      status: r.status,
      ok: r.status >= 200 && r.status < 300,
      headers: { get: (k) => r.headers[k] ?? null },
      text: async () => r.body,
    };
  };
  const sleep = async (ms) => { sleeps.push(ms); t += ms; };
  const client = createClient({ url: 'http://k', token: 'tok', fetch, sleep, now: () => t });
  return { client, sleeps, starts, setNow: (v) => { t = v; } };
}

test('the 80th request in a minute waits for the window', async () => {
  const { client, sleeps, starts } = rig();
  for (let i = 0; i < 80; i++) await client.request('GET', '/x');
  assert.ok(sleeps.reduce((a, b) => a + b, 0) >= 60_000);
  assert.equal(starts[78], 0);
  assert.ok(starts[79] >= 60_000);
});

test('requests spread over a minute never wait', async () => {
  const { client, sleeps, setNow } = rig();
  for (let i = 0; i < 80; i++) {
    setNow(i * 1000);
    await client.request('GET', '/x');
  }
  assert.deepEqual(sleeps, []);
});

test('recentRequests counts the last minute', async () => {
  const { client, setNow } = rig();
  for (let i = 0; i < 5; i++) await client.request('GET', '/x');
  assert.equal(client.recentRequests(), 5);
  setNow(61_000);
  assert.equal(client.recentRequests(), 0);
});

test('a 429 still backs off by retry-after', async () => {
  const { client, sleeps, starts } = rig([{ status: 429, headers: { 'retry-after': '3' }, body: '' }]);
  await client.request('GET', '/x');
  assert.deepEqual(sleeps, [3000]);
  assert.equal(starts.length, 2);
  assert.equal(client.recentRequests(), 2);
});
