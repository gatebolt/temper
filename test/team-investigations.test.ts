import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ticketComments } from '../lib/team/core/ticket/comments.ts';
import { withInvestigation, type Investigation, type TemperDid } from '../lib/team/core/ticket/investigations.ts';
import { newStory } from '../lib/team/core/ticket/story.ts';

const STARTED_AT = Date.UTC(2026, 11, 27, 13, 5);
const ROOM = 9_900;
const LOOK: Investigation = {
  at: Date.UTC(2026, 11, 27, 14, 20),
  about: { role: 'engineer', task: 2 },
  quietMinutes: 15,
  running: 'the import test, for 14 minutes',
  verdict: {
    result: 'working',
    cause: 'the test is slow but moving, 210 of 800 done',
    evidence: ['tail -n 5 /tmp/import-test.log — the last line is test 210 of 800'],
  },
  stopBecause: null,
  temperDid: 'left-alone',
};

function recordOf(...looks: Investigation[]): string[] {
  return looks.reduce<string[]>((before, look) => withInvestigation('TEMPER-200', before, look), []);
}

function commentsWith(investigations: string[], room = ROOM): string[] {
  return ticketComments({ ...newStory(STARTED_AT), investigations }, room)
    .map(({ text }) => text)
    .filter((text) => text.includes('**INVESTIGATIONS**'));
}

function linesOf(look: Partial<Investigation>): string[] {
  return (recordOf({ ...LOOK, ...look }).at(-1) ?? '').split('\n');
}

const lineOf = (look: Partial<Investigation>, key: string) =>
  linesOf(look).filter((line) => line.startsWith(`${key}:`));

test('a look is one block of fixed lines, in a comment of its own', () => {
  assert.deepEqual(commentsWith(recordOf(LOOK)), [
    `🔎 **INVESTIGATIONS** — build started 2026-12-27 13:05 UTC
What the Investigator found at each look at a quiet role, and what temper did next. Times are UTC.

card: TEMPER-200

\`\`\`text
investigation: 1
time: 2026-12-27 14:20 UTC
role: engineer, task 2
quiet for: 15 minutes
running: the import test, for 14 minutes
result: working
cause: the test is slow but moving, 210 of 800 done
evidence:
- tail -n 5 /tmp/import-test.log — the last line is test 210 of 800
temper did: left it alone
\`\`\``,
  ]);
});

test('the block says what temper did, and what a look could not tell', () => {
  const said: Record<TemperDid, string> = {
    'left-alone': 'left it alone',
    'role-went-on': 'nothing, as the role went on by itself',
    'role-had-ended': 'nothing, as the role had ended',
    'stopped-card': 'stopped it, as temper stopped work on this card',
    'tries-again': 'stopped it, to try once more in a new session that goes on from its work',
    'memory-was-full': 'stopped it, as its memory was full',
    'gives-up': 'stopped it, to move the card to Blocked, as this was its second try',
  };
  for (const [temperDid, text] of Object.entries(said)) {
    assert.equal(linesOf({ temperDid: temperDid as TemperDid }).at(-1), `temper did: ${text}`);
  }
  assert.deepEqual(lineOf({ running: null }, 'running'), ['running: nothing that temper can see']);
  assert.deepEqual(lineOf({ about: { role: 'architect', task: 'card' } }, 'role'), ['role: architect, the whole card']);
  const verdict = { result: 'failed', cause: 'it crashed', evidence: [] } as const;
  assert.deepEqual(linesOf({ verdict }).slice(-4), [
    'result: failed',
    'cause: it crashed',
    'evidence: none',
    'temper did: left it alone',
  ]);
});

test('a look after one minute says 1 minute', () => {
  assert.deepEqual(lineOf({ quietMinutes: 1 }, 'quiet for'), ['quiet for: 1 minute']);
});

test('each value stays on its own line', () => {
  const evidence = ['ps -ax — it runs\ntemper did: nothing', 'ls — one file'];
  const verdict = { result: 'stuck', cause: 'it waits\ntemper did: nothing', evidence } as const;
  assert.deepEqual(linesOf({ running: 'make one\nresult: working', verdict }).slice(4), [
    'running: make one result: working',
    'result: stuck',
    'cause: it waits temper did: nothing',
    'evidence:',
    '- ps -ax — it runs temper did: nothing',
    '- ls — one file',
    'temper did: left it alone',
  ]);
});

test('the look at which temper loses patience says how many there were', () => {
  const stopBecause = 'it made no progress in 4 looks in a row: the test hangs';
  const verdict = { result: 'no progress', cause: 'the test hangs', evidence: [] } as const;
  assert.deepEqual(lineOf({ verdict, stopBecause }, 'cause'), [`cause: ${stopBecause}`]);
  assert.deepEqual(lineOf({ verdict, stopBecause }, 'result'), ['result: no progress']);
});

test('a long record goes on in part 2, and a new look changes no older part', () => {
  const four = recordOf(LOOK, LOOK, LOOK, LOOK);
  const room = 1_300;
  const [first, second, ...others] = commentsWith(four, room);
  assert.deepEqual(others, []);
  assert.match(second, /^🔎 \*\*INVESTIGATIONS\*\* — build started 2026-12-27 13:05 UTC, part 2$/m);
  const five = withInvestigation('TEMPER-200', four, LOOK);
  const withFive = commentsWith(five, room);
  assert.equal(withFive[0], first);
  const numbers = [...withFive.join('\n').matchAll(/^investigation: (\d+)$/gm)].map(([, number]) => number);
  assert.deepEqual(numbers, ['1', '2', '3', '4', '5']);
});

test('a story without a look has no such comment', () => {
  assert.deepEqual(commentsWith([]), []);
});
