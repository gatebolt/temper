import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aboutText, expectedAbout, headerLines } from '../lib/team/core/parties.ts';

const about = { role: null, task: 2, round: 1 } as const;

test('aboutText: a task and its round', () => {
  assert.equal(aboutText(about), 'task 2, round 1');
});

test('aboutText: the whole card', () => {
  assert.equal(aboutText({ role: null, task: 'card', round: 2 }), 'the whole card, round 2');
});

test("aboutText: another role's work names the role first", () => {
  assert.equal(aboutText({ role: 'engineer', task: 2, round: 1 }), 'engineer, task 2, round 1');
});

test('headerLines: from, to and about, in that order', () => {
  assert.deepEqual(headerLines({ from: 'user', to: 'qa', about }), ['from: user', 'to: qa', 'about: task 2, round 1']);
});

test("expectedAbout: a look at a quiet session is about the note's work, not the session's own", () => {
  const note = {
    from: 'watcher',
    to: 'investigator',
    about: { role: 'engineer', task: 2, round: 1 },
    reason: 'quiet-session',
    quietMinutes: 15,
    runningNow: null,
    log: 'session.jsonl',
    worktree: '/w/.claude/worktrees/kan-1-export-csv',
    lastLook: null,
  } as const;
  assert.deepEqual(expectedAbout({ task: 'card', round: 1 }, note), note.about);
});
