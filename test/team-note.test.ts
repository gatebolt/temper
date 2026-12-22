import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFindings } from '../lib/team/core/findings.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { findingIdsOf, noteFirstLine, noteText } from '../lib/team/core/note.ts';
import { restartText } from '../lib/team/core/restart.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import type { Finding, HandoffFacts, Note, NoteHeader, Restart } from '../lib/team/core/types.ts';
import { handoffText } from './helpers/handoff-text.ts';

const toEngineer: NoteHeader = { from: 'watcher', to: 'engineer', about: { role: 'engineer', task: 2, round: 2 } };
const toInvestigator: NoteHeader = {
  from: 'watcher',
  to: 'investigator',
  about: { role: 'engineer', task: 2, round: 1 },
};
const ENGINEER_LINES = 'from: watcher\nto: engineer\nabout: engineer, task 2, round 2';
const INVESTIGATOR_LINES = 'from: watcher\nto: investigator\nabout: engineer, task 2, round 1';

const blocking: Finding = { id: 'R1', severity: 'blocking', location: 'src/a.ts:4', text: 'the port is hard-coded' };
const minor: Finding = { id: 'R2', severity: 'minor', location: null, text: 'the name says nothing' };
const findingLines = 'findings:\n- blocking: R1 src/a.ts:4 the port is hard-coded\n- minor: R2 the name says nothing';

const quiet: Note = {
  ...toInvestigator,
  reason: 'quiet-session',
  quietMinutes: 15,
  runningNow: 'node --test test/import.test.ts, for 14 minutes',
  log: '~/.claude/projects/x/3f2a.jsonl',
  lastLook: null,
};

const texts: readonly [string, Note, string][] = [
  ['a root cause', { ...toInvestigator, reason: 'root-cause' }, `Root cause:\n${INVESTIGATOR_LINES}`],
  [
    'an investigation',
    { ...toInvestigator, reason: 'investigate', problem: 'the typecheck gate fails on every card' },
    `Investigate:\n${INVESTIGATOR_LINES}\nproblem: the typecheck gate fails on every card`,
  ],
  [
    'a quiet session',
    quiet,
    `Quiet session:\n${INVESTIGATOR_LINES}\nquiet for: 15 minutes\nrunning now: node --test test/import.test.ts, for 14 minutes\nlog: ~/.claude/projects/x/3f2a.jsonl\nlast look: none`,
  ],
  [
    'a quiet session running nothing, looked at before',
    { ...quiet, runningNow: null, lastLook: 'still on test 140 of 800' },
    `Quiet session:\n${INVESTIGATOR_LINES}\nquiet for: 15 minutes\nrunning now: none\nlog: ~/.claude/projects/x/3f2a.jsonl\nlast look: still on test 140 of 800`,
  ],
  [
    'a fault found',
    { ...toEngineer, reason: 'fault-found', cause: 'the port is never read', evidence: ['src/a.ts:4 — it is fixed'] },
    `Fault found:\n${ENGINEER_LINES}\ncause: the port is never read\nevidence:\n- src/a.ts:4 — it is fixed`,
  ],
  [
    'a question',
    { ...toEngineer, from: 'engineer', to: 'architect', reason: 'question', questions: ['which port?'] },
    'Question:\nfrom: engineer\nto: architect\nabout: engineer, task 2, round 2\nquestion: which port?',
  ],
  [
    'several questions',
    { ...toEngineer, from: 'engineer', to: 'architect', reason: 'question', questions: ['which port?', 'own file?'] },
    'Question:\nfrom: engineer\nto: architect\nabout: engineer, task 2, round 2\nquestion:\n- which port?\n- own file?',
  ],
  [
    'a decision needed',
    { ...toEngineer, to: 'tech-lead', reason: 'decision-needed', why: 'still open', findings: [blocking, minor] },
    `Decision needed:\nfrom: watcher\nto: tech-lead\nabout: engineer, task 2, round 2\nwhy: still open\n${findingLines}`,
  ],
  [
    'a decision needed with no findings',
    { ...toEngineer, to: 'tech-lead', reason: 'decision-needed', why: 'two tasks clash', findings: [] },
    'Decision needed:\nfrom: watcher\nto: tech-lead\nabout: engineer, task 2, round 2\nwhy: two tasks clash',
  ],
  [
    'a blocking review of a task',
    { ...toEngineer, reason: 'review-blocking', task: 2, round: 1, findings: [blocking, minor] },
    `Review blocking on task 2, round 1:\n${ENGINEER_LINES}\n${findingLines}`,
  ],
  [
    'a blocking review of the whole card',
    { ...toEngineer, reason: 'review-blocking', task: 'card', round: 3, findings: [blocking, minor] },
    `Review blocking on the whole card, round 3:\n${ENGINEER_LINES}\n${findingLines}`,
  ],
  [
    'blocking docs',
    { ...toEngineer, reason: 'docs-blocking', findings: [blocking, minor] },
    `Docs blocking:\n${ENGINEER_LINES}\n${findingLines}`,
  ],
  [
    'a blocking check',
    { ...toEngineer, reason: 'check-blocking', findings: [blocking, minor] },
    `Check blocking:\n${ENGINEER_LINES}\n${findingLines}`,
  ],
  [
    'a failed QA',
    { ...toEngineer, reason: 'qa-failed', level: 2, failures: ['C1 fail — empty file', 'the docs name no flag'] },
    `QA level 2 failed:\n${ENGINEER_LINES}\nfailures:\n- C1 fail — empty file\n- the docs name no flag`,
  ],
  [
    'a QA level',
    { from: 'watcher', to: 'qa', about: { role: null, task: 'card', round: 1 }, reason: 'qa-level', level: 3 },
    'QA level: 3\nfrom: watcher\nto: qa\nabout: the whole card, round 1',
  ],
  [
    'requested changes',
    { ...toEngineer, from: 'user', reason: 'changes-requested', changes: ['rename "Export" to "Download"'] },
    'Changes requested:\nfrom: user\nto: engineer\nabout: engineer, task 2, round 2\nchanges:\n- rename "Export" to "Download"',
  ],
  [
    'a failed land',
    { ...toEngineer, reason: 'land-failed', detail: 'the branch is behind main' },
    `Land failed:\n${ENGINEER_LINES}\ndetail: the branch is behind main`,
  ],
  [
    'a failed CI run, its log kept as written',
    { ...toEngineer, reason: 'ci-failed', log: 'not ok 1\n  expected: 2\ndone' },
    `CI failed:\n${ENGINEER_LINES}\nlog: not ok 1\n  expected: 2\ndone`,
  ],
  [
    'a conflict',
    { ...toEngineer, reason: 'conflict', files: ['lib/a.ts', 'lib/b.ts'] },
    `Conflict:\n${ENGINEER_LINES}\nfiles:\n- lib/a.ts\n- lib/b.ts`,
  ],
];

for (const [what, note, text] of texts) {
  test(`noteText: ${what}`, () => {
    assert.equal(noteText(note), text);
  });
}

const reviewNote: Note = { ...toEngineer, reason: 'review-blocking', task: 2, round: 1, findings: [blocking, minor] };

for (const note of [
  reviewNote,
  { ...toEngineer, reason: 'check-blocking', findings: [blocking, minor] },
  { ...toEngineer, reason: 'docs-blocking', findings: [blocking, minor] },
] satisfies Note[]) {
  test(`findingIdsOf: a ${note.reason} note gives its finding ids in order`, () => {
    assert.deepEqual(findingIdsOf(note), ['R1', 'R2']);
  });
}

for (const note of [null, { ...toInvestigator, reason: 'root-cause' }] satisfies (Note | null)[]) {
  test(`findingIdsOf: ${note === null ? 'no note' : `a ${note.reason} note`} gives no ids`, () => {
    assert.deepEqual(findingIdsOf(note), []);
  });
}

const refused: Restart = {
  ...toEngineer,
  reason: 'handoff-refused',
  attempt: 2,
  why: 'test-passed-after-code is missing',
  savedCommit: null,
};
const answer: Restart = { ...toEngineer, from: 'architect', reason: 'answer', questions: ['Own file?'], answer: 'yes' };

const fault: Restart = {
  ...toEngineer,
  from: 'investigator',
  reason: 'fault-found',
  cause: 'the port is never read',
  evidence: ['src/a.ts:4 — it is fixed'],
  savedCommit: 'saved1',
};

test('a fault above a note reads as a fault note does, with the saved work', () => {
  const { savedCommit, ...note } = fault;
  assert.equal(savedCommit, 'saved1');
  assert.equal(noteText(reviewNote, [fault]), `${noteText(note)}\nsaved work: saved1\n\n${noteText(reviewNote)}`);
});

test('a refused handoff keeps the original job underneath', () => {
  const text = noteText(reviewNote, [refused]);
  assert.match(
    text,
    /^Handoff refused:\n[^]*attempt: 2 of 2\nwhy: test-passed-after-code is missing\n\nReview blocking on task 2, round 1:\n/,
  );
  assert.ok(text.endsWith(`\n\n${noteText(reviewNote)}`));
});

test('several restarts come in the order given, above the note', () => {
  assert.equal(
    noteText(reviewNote, [refused, answer]),
    [restartText(refused), restartText(answer), noteText(reviewNote)].join('\n\n'),
  );
});

test('a restart of a role that had no note stands alone', () => {
  assert.equal(noteText(null, [answer]), restartText(answer));
});

test('the first line is that of the first restart, or of the note when there is none', () => {
  assert.equal(noteFirstLine(reviewNote, [refused, answer]), 'Handoff refused:');
  assert.equal(noteFirstLine(null, [answer]), 'Answer:');
  assert.equal(noteFirstLine(reviewNote), 'Review blocking on task 2, round 1:');
});

test('noteText: its finding lines read back as the findings they came from', () => {
  const lines = noteText(reviewNote).split('\n');
  const items = lines.slice(lines.indexOf('findings:') + 1).map((line) => line.slice('- '.length));
  assert.deepEqual(readFindings(items, 'R'), [blocking, minor]);
});

const replyFacts: HandoffFacts = { ...STORY_FACTS, note: reviewNote, reviewRange: '9b2e0d1..4f1c2ab' };

function reply(previous: readonly string[]): ReturnType<typeof readHandoff> {
  const lines = [
    'diff: 9b2e0d1..4f1c2ab',
    'verdict: clean',
    'findings: none',
    'previous:',
    ...previous.map((answer) => `- ${answer}`),
  ];
  return readHandoff(
    '2.reviewer.r2.s1.md',
    handoffText({ from: 'reviewer', about: 'task 2, round 2' }, lines),
    replyFacts,
  );
}

test('a review reply that answers every finding of the note is read', () => {
  const result = reply(['R1 fixed', 'R2 still — the name is unchanged']);
  assert.equal('kind' in result && result.kind, 'done');
});

test('a review reply that skips a finding of the note is refused, naming it', () => {
  assert.deepEqual(reply(['R1 fixed']), { refused: 'reviewer handoff: previous does not answer R2' });
});
