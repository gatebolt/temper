import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionNotes } from '../lib/session-comment.ts';
import { summaryLines } from '../lib/session-record.ts';

const KEYS = [{ name: 'temper KAN-1 sid-1', id: 'k1', start: 'temp', createdAt: 0, deletedAt: 1000 }];
const READABLE_LINKS = [{ name: 'sid-1.jsonl.gz', url: 'http://x/y' }, { name: 'sid-1.log.md', url: 'http://x/z' }];

const START = Date.UTC(2026, 11, 16, 12, 0, 0);
const summaryOf = ({ slowest = 5, silences = 10, timeline = 40 } = {}) => ({
  slowest: Array.from({ length: slowest }, (_, i) => ({ call: `Bash npm run gate-${i} -- --everything ${'x'.repeat(100)}`,
    ms: (10 - i) * 60_000, agent: 'main' })),
  silences: Array.from({ length: silences }, (_, i) => ({ from: START + i * 600_000, ms: (4 + i) * 60_000, agent: 'reviewer' })),
  timeline: Array.from({ length: timeline }, (_, i) => ({ at: START + i * 60_000,
    text: `build: step ${i} — ${'a long description of what happened in this step '.repeat(2)}` })),
});

test('lists the versions, the warning, each key and the transcript', () => {
  const lines = sessionNotes({ versions: 'Versions: x', warning: 'updated mid-session', keys: KEYS,
    transcript: { links: READABLE_LINKS.slice(0, 1) } });
  assert.deepEqual(lines, [
    'Versions: x',
    'updated mid-session',
    'Keys: temper KAN-1 sid-1 (id k1, starts temp) 1970-01-01T00:00:00.000Z → 1970-01-01T00:00:01.000Z',
    'Transcript: [sid-1.jsonl.gz](http://x/y)',
  ]);
});

test('says none for no keys and none found for no transcript', () => {
  assert.deepEqual(sessionNotes({}), ['Keys: none', 'Transcript: none found']);
});

test('the summary comes first in its own code block, without its heading', () => {
  const summary = summaryOf({ slowest: 1, silences: 0, timeline: 1 });
  const lines = sessionNotes({ summary });
  assert.deepEqual(lines.slice(0, 3), ['Summary:', '```', 'Slowest commands:']);
  assert.ok(!lines.includes('## Summary'));
  const end = lines.indexOf('```', 2);
  assert.deepEqual(lines.slice(2, end), summaryLines(summary, { timeZone: 'UTC' }).slice(1));
});

test('an empty summary adds nothing', () => {
  assert.ok(!sessionNotes({ summary: { slowest: [], silences: [], timeline: [] } }).join('\n').includes('Summary'));
});

test('the Transcript line links the readable record after the raw parts, or says why it is not attached', () => {
  assert.match(sessionNotes({ transcript: { links: READABLE_LINKS } }).join('\n'),
    /^Transcript: \[sid-1\.jsonl\.gz\]\(http:\/\/x\/y\), \[sid-1\.log\.md\]\(http:\/\/x\/z\)$/m);
  assert.match(sessionNotes({ transcript: { links: READABLE_LINKS.slice(0, 1), readable: 'it broke' } }).join('\n'),
    /^Transcript: \[sid-1\.jsonl\.gz\]\(http:\/\/x\/y\); readable record not attached — it broke$/m);
});

test('over the room, the timeline gives way first and every silence stays', () => {
  const room = 4000;
  const text = sessionNotes({ transcript: { links: READABLE_LINKS }, summary: summaryOf({ timeline: 400 }), room }).join('\n');
  assert.ok(text.length <= room, `${text.length}`);
  assert.match(text, /^- … \d+ earlier$/m);
  assert.match(text, /^\(more in the readable record\)$/m);
  assert.equal((text.match(/ · reviewer$/gm) ?? []).length, 10, 'every silence kept');
});

test('a cut summary points to the readable record only when it is attached', () => {
  const summary = summaryOf({ timeline: 400 });
  const room = 4000;
  const attached = sessionNotes({ transcript: { links: READABLE_LINKS }, summary, room }).join('\n');
  assert.match(attached, /^\(more in the readable record\)$/m);
  assert.doesNotMatch(attached, /^\(cut to fit\)$/m);
  for (const transcript of [{ links: READABLE_LINKS.slice(0, 1), readable: 'it broke' }, { links: READABLE_LINKS.slice(0, 1) },
    { note: 'not kept' }, undefined]) {
    const text = sessionNotes({ transcript, summary, room }).join('\n');
    assert.match(text, /^\(cut to fit\)$/m, JSON.stringify(transcript));
    assert.doesNotMatch(text, /readable record\)$/m);
  }
});
