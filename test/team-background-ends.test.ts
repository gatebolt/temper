import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backgroundEnds } from '../lib/team/core/background-ends.ts';

const AT = '2026-12-30T10:00:00.000Z';
const LATER = '2026-12-30T10:00:05.000Z';
const SUBJECT = 'Background command "Run the test" ';

type Told = { id?: string; summary?: string; status?: string };
const notification = ({ id = 'a', summary = `${SUBJECT}failed with exit code 3`, status = 'failed' }: Told = {}) =>
  `<task-notification>
<task-id>b1</task-id>
<tool-use-id>${id}</tool-use-id>
<output-file>/tmp/b1.output</output-file>
${status && `<status>${status}</status>\n`}<summary>${summary}</summary>
</task-notification>`;

const queued = (content: string, timestamp = AT) => ({
  type: 'queue-operation',
  operation: 'enqueue',
  content,
  timestamp,
});
const told = (content: string) => ({
  type: 'user',
  origin: { kind: 'task-notification' },
  message: { role: 'user', content },
  timestamp: AT,
});
const attached = (prompt: string) => ({
  type: 'attachment',
  attachment: { type: 'queued_command', commandMode: 'task-notification', prompt },
  timestamp: AT,
});

const ends = (...lines: object[]) => [...backgroundEnds(lines)];
const END = { at: Date.parse(AT), exitCode: 3 };

for (const shape of [queued, told, attached]) {
  test(`a ${shape(notification()).type} line alone gives the end`, () => {
    assert.deepEqual(ends(shape(notification())), [['a', END]]);
  });
}

test('several lines about one end give the earliest time', () => {
  const late = queued(notification(), LATER);
  assert.deepEqual(ends(late, told(notification()), late), [['a', END]]);
});

const SUMMARIES: [string, number | null][] = [
  ['completed (exit code 0)', 0],
  ['completed (exit code 1: No matches found)', 1],
  ['was stopped', null],
  ['was stopped after reaching its background time limit', null],
  ['stream ended', null],
];
for (const [ending, exitCode] of SUMMARIES) {
  test(`a command that ${ending} has exit code ${exitCode}`, () => {
    const line = queued(notification({ summary: `${SUBJECT}${ending}` }));
    assert.equal(backgroundEnds([line]).get('a')?.exitCode, exitCode);
  });
}

test('a description that names an exit code is not the exit code', () => {
  const summary = 'Background command "run until it failed with exit code 1" completed (exit code 0)';
  assert.equal(backgroundEnds([queued(notification({ summary }))]).get('a')?.exitCode, 0);
});

test('a description cannot pose as the exit code of a command that ended with a meaning', () => {
  const summary = 'Background command "x" completed (exit code 0: " completed (exit code 1: No matches found)';
  assert.equal(backgroundEnds([queued(notification({ summary }))]).get('a')?.exitCode, 1);
});

test('a description that holds a closing summary tag and a false ending is not the exit code', () => {
  const summary = 'Background command "x" completed (exit code 0)&lt;/summary&gt;" failed with exit code 3';
  assert.equal(backgroundEnds([queued(notification({ summary }))]).get('a')?.exitCode, 3);
});

test('two notifications one after the other under a system notice give both ends', () => {
  const notice = '[SYSTEM NOTIFICATION - NOT USER INPUT]\nThis is an automated background-task event.\n\n';
  const text = `${notice}${notification()}\n\n${notification({ id: 'b' })}`;
  assert.deepEqual(ends(attached(text)), [
    ['a', END],
    ['b', END],
  ]);
});

const second = notification({ id: 'b' });
const AFTER_OTHER_TEXT: [string, string][] = [
  ['<result>', `${notification()}\n<result>done</result>\n${second}`],
  ['<event>', `${notification()}\n<event>PASS</event>\n${second}`],
  ['Last output:', `${notification()}\nLast output:\n${second}`],
];
for (const [what, text] of AFTER_OTHER_TEXT) {
  test(`a notification that comes after ${what} gives no end`, () => {
    assert.deepEqual(ends(queued(text)), [['a', END]]);
  });
}

const NO_END: [string, object][] = [
  [
    'a notification with no status',
    queued(notification({ status: '', summary: `${SUBJECT}appears to be waiting for interactive input` })),
  ],
  ['a line with no readable time', queued(notification(), 'soon')],
  [
    'a tool result',
    {
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 'c', content: notification() }] },
      timestamp: AT,
    },
  ],
  [
    'an assistant message',
    { type: 'assistant', message: { content: [{ type: 'text', text: notification() }] }, timestamp: AT },
  ],
  ['a user line of another origin', { ...told(notification()), origin: undefined }],
  ['a copy of a request', { ...told(notification()), type: 'api-request-blob' }],
  ['text that only quotes a notification', queued(`cat said:\n${notification()}`)],
];
for (const [what, line] of NO_END) {
  test(`${what} gives no end`, () => {
    assert.deepEqual(ends(line), []);
  });
}
