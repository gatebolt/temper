import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHandoff } from '../lib/team/core/handoff.ts';
import type { Note, NoteHeader } from '../lib/team/core/types.ts';
import { assertRefused, facts, read, type Read } from './helpers/card-handoff.ts';
import { handoffText } from './helpers/handoff-text.ts';

const toInvestigator: NoteHeader = {
  from: 'watcher',
  to: 'investigator',
  about: { role: null, task: 'card', round: 1 },
};
const ROOT_CAUSE: Note = { ...toInvestigator, reason: 'root-cause' };
const INVESTIGATE: Note = { ...toInvestigator, reason: 'investigate', problem: 'the watcher stops' };
const EVIDENCE = ['evidence:', '- lib/csv.ts:3 — the comma is written raw', '- git log -1 -- lib/csv.ts – one commit'];
const ROOT_CAUSE_LINES = [
  'cause: fields are not quoted',
  'reproduce: node --test test/csv.test.ts — 1 fail',
  ...EVIDENCE,
  'structure: no',
];
const INVESTIGATE_LINES = ['path: B', 'affects: every card', 'cause: the token expires', ...EVIDENCE];

function investigator(lines: readonly string[], note: Note, changedFiles: string[] = []): Read {
  return read('investigator', lines, { note, changedFiles });
}

test('Investigator: a root cause runs the reproduction and each command in the evidence', () => {
  const result = investigator(ROOT_CAUSE_LINES, ROOT_CAUSE);
  assert.deepEqual('proof' in result && result.proof, [
    { key: 'reproduce', command: 'node --test test/csv.test.ts', mustExit: 'fail' },
    { key: 'evidence', command: 'git log -1 -- lib/csv.ts', mustExit: 'any' },
  ]);
});

function evidence(item: string): Read {
  return investigator(['path: A', 'affects: this card', 'cause: x', 'evidence:', `- ${item}`], INVESTIGATE);
}

test('Investigator: evidence that is neither a location nor a command is refused', () => {
  const reason = 'evidence: a proof item is <command> — <result>: the comma is raw (or <file>:<line> — <what>)';
  assertRefused(evidence('the comma is raw'), 'investigator', reason);
});

for (const item of ['lib/a.ts:3-9 — x', 'lib/a.ts:3:4 — x', 'lib/a.ts:3 - x', 'lib/a.ts:3']) {
  test(`Investigator: the near-miss location "${item}" is refused, not run`, () => {
    assertRefused(evidence(item), 'investigator', `evidence: a location is <file>:<line> — <what>: ${item}`);
  });
}

test('Investigator: a bare path before the dash is read as a command', () => {
  const result = evidence('lib/a.ts — x');
  assert.deepEqual('proof' in result && result.proof, [{ key: 'evidence', command: 'lib/a.ts', mustExit: 'any' }]);
});

test('Investigator: root-cause keys are refused under an investigate note', () => {
  const result = investigator(ROOT_CAUSE_LINES, INVESTIGATE);
  assertRefused(
    result,
    'investigator',
    'unknown keys reproduce, structure; the keys are path, affects, ask, cause, evidence',
  );
});

test('Investigator: investigate keys are refused under a root-cause note', () => {
  const result = investigator(INVESTIGATE_LINES, ROOT_CAUSE);
  assertRefused(
    result,
    'investigator',
    'unknown keys path, affects; the keys are cause, reproduce, evidence, structure',
  );
});

test('Investigator: a commit is refused', () => {
  assertRefused(
    investigator(INVESTIGATE_LINES, INVESTIGATE, ['lib/csv.ts']),
    'investigator',
    'the investigator commits nothing',
  );
});

const aboutTheEngineer: NoteHeader = { ...toInvestigator, about: { role: 'engineer', task: 2, round: 1 } };
const STUCK_ENGINEER: Note = { ...aboutTheEngineer, reason: 'investigate', problem: 'the Engineer got stuck' };
const QUIET_ENGINEER: Note = {
  ...aboutTheEngineer,
  reason: 'quiet-session',
  quietMinutes: 15,
  runningNow: 'node --test test/import.test.ts, for 14 minutes',
  log: '~/.claude/projects/…/3f2a.jsonl',
  lastLook: null,
};

function aboutEngineer(note: Note, lines: readonly string[]): Read {
  const text = handoffText({ from: 'investigator', about: 'engineer, task 2, round 1' }, lines);
  return readHandoff('card.investigator.r1.s1.md', text, { ...facts, note });
}

test('Investigator: the agreed path C handoff is read', () => {
  const result = aboutEngineer(STUCK_ENGINEER, [
    'path: C',
    'affects: this card',
    'ask: tech-lead',
    'cause: tasks 2 and 3 both change the same function',
    'evidence:',
    '- src/token.ts:12 — both tasks edit this function',
  ]);
  assert.equal('fields' in result && result.fields.ask, 'tech-lead');
});

for (const [what, lines, reason] of [
  [
    'path C with no ask',
    ['path: C'],
    'ask is missing, expected "ask: <value>", one of architect, tech-lead, when path is C',
  ],
  ['path A with an ask', ['path: A', 'ask: tech-lead'], 'ask is given only when path is C'],
  ['path B with an ask', ['path: B', 'ask: tech-lead'], 'ask is given only when path is C'],
] satisfies [string, string[], string][]) {
  test(`Investigator: ${what} is refused`, () => {
    const result = aboutEngineer(STUCK_ENGINEER, [...lines, 'affects: this card', 'cause: x', ...EVIDENCE]);
    assertRefused(result, 'investigator', reason);
  });
}

for (const [what, look, lines] of [
  [
    'working and moving',
    { look: 'working', progress: 'yes' },
    [
      'look: working',
      'progress: yes',
      'cause: the tests are slow but moving, from 140 of 800 at the last look to 210 now',
      'evidence:',
      '- tail -n 5 /tmp/import-test.log — the last line is test 210 of 800',
      '- ps -o etime,pcpu -p 4121 — running for 31 minutes at 98% CPU',
    ],
  ],
  [
    'working but not moving',
    { look: 'working', progress: 'no' },
    [
      'look: working',
      'progress: no',
      'cause: still on test 140 of 800, the same as the last look',
      'evidence:',
      '- tail -n 5 /tmp/import-test.log — the last line is still test 140 of 800',
      '- ps -o etime,pcpu -p 4121 — running for 46 minutes at 0% CPU',
    ],
  ],
  [
    'cannot tell',
    { look: 'working', progress: 'no' },
    [
      'look: working',
      'progress: no',
      'cause: the process is alive, but nothing shows whether it is moving',
      'evidence:',
      '- ps -o etime,pcpu -p 4121 — running for 20 minutes at 3% CPU',
    ],
  ],
  [
    'stuck',
    { look: 'stuck', progress: undefined },
    [
      'look: stuck',
      'cause: the test is waiting for a database that never started',
      'evidence:',
      '- docker ps — no database container is running',
    ],
  ],
] satisfies [string, { look: string; progress: string | undefined }, string[]][]) {
  test(`Investigator: the agreed look that is ${what} is read`, () => {
    const result = aboutEngineer(QUIET_ENGINEER, lines);
    assert.ok('fields' in result, 'refused' in result ? result.refused : '');
    assert.deepEqual({ look: result.fields.look, progress: result.fields.progress }, look);
  });
}

for (const [what, lines, reason] of [
  ['no look', [], 'look is missing, expected "look: <value>", one of working, stuck'],
  ['another look', ['look: slow'], 'look: slow is not one of working, stuck'],
  [
    'working with no progress line',
    ['look: working'],
    'progress is missing, expected "progress: <value>", one of yes, no, when look is working',
  ],
  ['another progress', ['look: working', 'progress: maybe'], 'progress: maybe is not one of yes, no'],
  ['stuck with a progress line', ['look: stuck', 'progress: no'], 'progress is given only when look is working'],
  ['a path', ['look: stuck', 'path: B'], 'unknown key path; the keys are look, progress, cause, evidence'],
] satisfies [string, string[], string][]) {
  test(`Investigator: on a quiet session, ${what} is refused`, () => {
    assertRefused(aboutEngineer(QUIET_ENGINEER, [...lines, 'cause: x', ...EVIDENCE]), 'investigator', reason);
  });
}
