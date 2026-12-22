import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aboutText, expectedAbout, headerLines, replyTo } from '../lib/team/core/header.ts';
import type { About, CardType, Note, NoteHeader, Party, Role } from '../lib/team/core/types.ts';

for (const [about, text] of [
  [{ role: 'engineer', task: 2, round: 1 }, 'engineer, task 2, round 1'],
  [{ role: null, task: 2, round: 1 }, 'task 2, round 1'],
  [{ role: null, task: 'card', round: 1 }, 'the whole card, round 1'],
  [{ role: 'qa', task: 'card', round: 3 }, 'qa, the whole card, round 3'],
] satisfies [About, string][]) {
  test(`aboutText: ${text}`, () => {
    assert.equal(aboutText(about), text);
  });
}

test('headerLines: from, to and about, in that order', () => {
  assert.deepEqual(headerLines({ from: 'engineer', to: 'user', about: { role: null, task: 'card', round: 2 } }), [
    'from: engineer',
    'to: user',
    'about: the whole card, round 2',
  ]);
});

const toEngineer: NoteHeader = {
  from: 'architect',
  to: 'engineer',
  about: { role: 'qa', task: 'card', round: 3 },
};
const question: Note = { ...toEngineer, reason: 'question', questions: ['which port?'] };
const rootCause: Note = { ...toEngineer, reason: 'root-cause' };

for (const note of [
  question,
  { ...toEngineer, reason: 'investigate', problem: 'lint fails' },
  { ...toEngineer, reason: 'quiet-session', quietMinutes: 15, runningNow: null, log: 'a.jsonl', lastLook: null },
  { ...toEngineer, reason: 'decision-needed', why: 'still open', findings: [] },
] satisfies Note[]) {
  test(`expectedAbout: a ${note.reason} note says what the handoff is about`, () => {
    assert.deepEqual(expectedAbout({ task: 2, round: 1 }, note), { role: 'qa', task: 'card', round: 3 });
  });
}

for (const [what, note] of [
  ['no note', null],
  ['a note that gives the session its own work', rootCause],
] satisfies [string, Note | null][]) {
  test(`expectedAbout: with ${what}, the handoff is about the session's own task and round`, () => {
    assert.deepEqual(expectedAbout({ task: 2, round: 1 }, note), { role: null, task: 2, round: 1 });
  });
}

for (const [what, role, cardType, note, to] of [
  ['an answer goes to the asker', 'researcher', 'spike', question, 'architect'],
  ["a spike's research goes to the user", 'researcher', 'spike', null, 'user'],
  ["a spike's research after another note goes to the watcher", 'researcher', 'spike', rootCause, 'watcher'],
  ["a story's research goes to the watcher", 'researcher', 'story', null, 'watcher'],
  ["another role's work on a spike goes to the watcher", 'check', 'spike', null, 'watcher'],
] satisfies [string, Role, CardType, Note | null, Party][]) {
  test(`replyTo: ${what}`, () => {
    assert.equal(replyTo(role, { cardType, note }), to);
  });
}
