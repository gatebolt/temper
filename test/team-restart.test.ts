import assert from 'node:assert/strict';
import { test } from 'node:test';
import { restartText } from '../lib/team/core/restart.ts';
import type { NoteHeader, Restart } from '../lib/team/core/types.ts';

const answerHeader: NoteHeader = { from: 'architect', to: 'engineer', about: { role: null, task: 2, round: 1 } };
const retryHeader: NoteHeader = { from: 'watcher', to: 'engineer', about: { role: 'engineer', task: 2, round: 1 } };
const RETRY_HEADER_LINES = ['from: watcher', 'to: engineer', 'about: engineer, task 2, round 1'];

for (const [what, restart, lines] of [
  [
    'an answer repeats its question',
    { ...answerHeader, reason: 'answer', questions: ['Own file?'], answer: 'yes' },
    ['Answer:', 'from: architect', 'to: engineer', 'about: task 2, round 1', 'question: Own file?', 'answer: yes'],
  ],
  [
    'an answer to several questions lists each one',
    { ...answerHeader, reason: 'answer', questions: ['Own file?', 'Which port?'], answer: 'yes, and 8080' },
    [
      'Answer:',
      'from: architect',
      'to: engineer',
      'about: task 2, round 1',
      'question:',
      '- Own file?',
      '- Which port?',
      'answer: yes, and 8080',
    ],
  ],
  [
    'a retry with nothing saved',
    { ...retryHeader, reason: 'retry', attempt: 2, why: 'stopped, the database never started', savedCommit: null },
    ['Retry:', ...RETRY_HEADER_LINES, 'attempt: 2 of 2', 'why: stopped, the database never started'],
  ],
  [
    'a retry names the saved work',
    { ...retryHeader, reason: 'retry', attempt: 1, why: 'the usage limit', savedCommit: '4f1c2ab' },
    ['Retry:', ...RETRY_HEADER_LINES, 'attempt: 1 of 2', 'why: the usage limit', 'saved work: 4f1c2ab'],
  ],
  [
    'a refused handoff',
    {
      ...retryHeader,
      reason: 'handoff-refused',
      attempt: 2,
      why: 'test-passed-after-code is missing',
      savedCommit: null,
    },
    ['Handoff refused:', ...RETRY_HEADER_LINES, 'attempt: 2 of 2', 'why: test-passed-after-code is missing'],
  ],
] satisfies [string, Restart, string[]][]) {
  test(`restartText: ${what}`, () => {
    assert.equal(restartText(restart), lines.join('\n'));
  });
}
