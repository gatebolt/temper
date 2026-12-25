import { fileOutsideDesign } from '../design.ts';
import { itemsOf } from '../handoff-lines.ts';
import { DASH } from '../line-format.ts';
import { findingIdsOf, isFixRound } from '../note.ts';
import { proofUnder } from '../proof.ts';
import type { DoneHandoff, HandoffFacts, KeyRule, Note, RoleContext, RoleSpec, TextFormat } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';
import { COMMIT } from './field-checks.ts';

export const TEST_FAILED: KeyRule = {
  key: 'test-failed-before-code',
  meaning: 'this test was run before the code was written, and it failed',
  shape: 'list',
  required: true,
  proof: 'fail',
};
export const TEST_PASSED: KeyRule = {
  key: 'test-passed-after-code',
  meaning: 'this test was run after the code was written, and it passed',
  shape: 'list',
  required: true,
  proof: 'pass',
};

export const WHY_NO_TEST: KeyRule = {
  key: 'no-failing-test',
  meaning: 'why no test can fail before this fix',
  shape: 'list',
  required: false,
};
export const NOTHING_TO_FIX: KeyRule = {
  key: 'nothing-to-fix',
  meaning: 'why red CI needs no change',
  shape: 'value',
  required: false,
};

const WHOLE_ROUND = 'the whole round';
const REASON_DASH = new RegExp(` ${DASH} `);
const REASON_FOR_FINDING: TextFormat = { shape: '<id> — <why>', pattern: new RegExp(`^\\S+ ${DASH} .+$`) };
const REASON_FOR_ROUND: TextFormat = {
  shape: `${WHOLE_ROUND} — <why>`,
  pattern: new RegExp(`^${WHOLE_ROUND} ${DASH} .+$`),
};

// A chore changes no behaviour, so it has no test that could fail first.
function keys({ cardType, note }: RoleContext): readonly KeyRule[] {
  if (cardType === 'chore') return [COMMIT, TEST_PASSED];
  return isFixRound(note) ? fixRoundKeys(note) : [COMMIT, TEST_FAILED, TEST_PASSED];
}

// Red CI may need no change at all, so then there is nothing to commit or test.
function fixRoundKeys(note: Note | null): KeyRule[] {
  const itemFormat = findingIdsOf(note).length > 0 ? REASON_FOR_FINDING : REASON_FOR_ROUND;
  const failedOrWhyNot = [
    { ...TEST_FAILED, required: false },
    { ...WHY_NO_TEST, itemFormat },
  ];
  if (note?.reason !== 'ci-failed') return [COMMIT, ...failedOrWhyNot, TEST_PASSED];
  return [unlessNothingToFix(COMMIT), ...failedOrWhyNot, NOTHING_TO_FIX, unlessNothingToFix(TEST_PASSED)];
}

function unlessNothingToFix(rule: KeyRule): KeyRule {
  return { ...rule, required: { unlessGiven: NOTHING_TO_FIX.key } };
}

function nothingToFixProblem({ fields }: DoneHandoff, { changedFiles }: HandoffFacts): string | null {
  const [changed] = changedFiles;
  if (fields[NOTHING_TO_FIX.key] === undefined || changed === undefined) return null;
  return `${NOTHING_TO_FIX.key}: but ${changed} changed`;
}

// With a failing test listed, code cannot tell which finding it shows, so the Reviewer looks for the rest.
function reasonsProblem({ fields, proof }: DoneHandoff, { cardType, note }: HandoffFacts): string | null {
  if (cardType === 'chore' || !isFixRound(note) || fields[NOTHING_TO_FIX.key] !== undefined) return null;
  const ids = findingIdsOf(note);
  const subjects = ids.length > 0 ? ids : [WHOLE_ROUND];
  const explained = itemsOf(fields[WHY_NO_TEST.key]).map((item) => item.split(REASON_DASH)[0]);
  const stranger = explained.find((subject) => !subjects.includes(subject));
  if (stranger !== undefined) return `${WHY_NO_TEST.key}: ${stranger} is not in the note`;
  if (proofUnder(TEST_FAILED.key, proof).length > 0) return null;
  const unexplained = subjects.find((subject) => !explained.includes(subject));
  return unexplained === undefined ? null : `${WHY_NO_TEST.key}: ${unexplained} has no test and no reason`;
}

function failedTestProblem({ proof }: DoneHandoff): string | null {
  const passed = proofUnder(TEST_PASSED.key, proof).map(({ command }) => command);
  const unpaired = proofUnder(TEST_FAILED.key, proof).find(({ command }) => !passed.includes(command));
  return unpaired === undefined
    ? null
    : `${TEST_FAILED.key}: ${unpaired.command} is not under ${TEST_PASSED.key}: run it after your last edit and list it there too`;
}

// A fix that merges main also merges files that no design of this card names, such as the docs.
function designProblem({ changedFiles, changedByCardAndMain, designFiles, note }: HandoffFacts): string | null {
  const merged = isFixRound(note) ? changedByCardAndMain : [];
  const heldToDesign = changedFiles.filter((file) => !merged.includes(file));
  const outside = fileOutsideDesign(heldToDesign, designFiles);
  return outside === undefined ? null : `${outside} is outside the design: ask the Architect`;
}

function validate(handoff: DoneHandoff, facts: HandoffFacts): string | null {
  return (
    nothingToFixProblem(handoff, facts) ??
    failedTestProblem(handoff) ??
    reasonsProblem(handoff, facts) ??
    designProblem(facts)
  );
}

const storyHandoff = [
  'from: engineer',
  'to: watcher',
  'about: task 1, round 1',
  'summary: Added the CSV export; its tests failed first and now pass.',
  'commit: 4f1c2ab',
  'test-failed-before-code:',
  '- node --test test/export-csv.test.ts — 1 fail, toCsv is not defined',
  'test-passed-after-code:',
  '- node --test test/export-csv.test.ts — 3 pass',
  'done',
  '',
].join('\n');

const choreHandoff = [
  'from: engineer',
  'to: watcher',
  'about: task 1, round 1',
  'summary: Tidied the export tests; all three pass.',
  'commit: 2d8e4a1',
  'test-passed-after-code:',
  '- node --test test/export-csv.test.ts — 3 pass',
  'done',
  '',
].join('\n');

const fixHandoff = [
  'from: engineer',
  'to: watcher',
  'about: task 1, round 2',
  'summary: Quoted the fields that hold a comma, with a test that failed first, and renamed a helper.',
  'commit: 7a3c9e2',
  'test-failed-before-code:',
  '- node --test test/export-csv.test.ts — 1 fail, a field with a comma split into two columns',
  'no-failing-test:',
  '- R2 — a rename changes no behaviour',
  'test-passed-after-code:',
  '- node --test test/export-csv.test.ts — 4 pass',
  'done',
  '',
].join('\n');

const conflictHandoff = [
  'from: engineer',
  'to: watcher',
  'about: task 1, round 2',
  'summary: Merged the base and solved the conflict; all tests pass.',
  'commit: 5b8d1f0',
  'no-failing-test:',
  '- the whole round — only the conflict was solved',
  'test-passed-after-code:',
  '- node --test test/export-csv.test.ts — 4 pass',
  'done',
  '',
].join('\n');

const nothingToFixHandoff = [
  'from: engineer',
  'to: watcher',
  'about: task 1, round 2',
  'summary: Read the CI log; the code is sound and nothing needs to change.',
  'nothing-to-fix: the runner ran out of disk space before any test started',
  'done',
  '',
].join('\n');

const fixNoteHeader = { to: 'engineer', about: { role: null, task: 1, round: 2 } } as const;

const reviewNote: Note = {
  ...fixNoteHeader,
  from: 'reviewer',
  reason: 'review-blocking',
  task: 1,
  round: 1,
  findings: [
    { id: 'R1', severity: 'blocking', location: 'lib/export/csv.ts:12', text: 'a comma is not quoted' },
    { id: 'R2', severity: 'blocking', location: 'lib/export/rows.ts:4', text: 'the name of the helper misleads' },
  ],
};

const conflictNote: Note = { ...fixNoteHeader, from: 'watcher', reason: 'conflict', files: ['lib/export/csv.ts'] };

const ciNote: Note = {
  ...fixNoteHeader,
  from: 'watcher',
  reason: 'ci-failed',
  checks: ['CI / test'],
  log: 'no space left on device',
};

export const engineer: RoleSpec = {
  role: 'engineer',
  skills: ['superpowers:test-driven-development', 'temper:stack-skills'],
  findingPrefix: null,
  keys,
  validate,
  examples: [
    { text: storyHandoff, facts: STORY_FACTS, task: 1, round: 1 },
    { text: choreHandoff, facts: { ...STORY_FACTS, cardType: 'chore' }, task: 1, round: 1 },
    { text: fixHandoff, facts: { ...STORY_FACTS, note: reviewNote }, task: 1, round: 2 },
    { text: conflictHandoff, facts: { ...STORY_FACTS, note: conflictNote }, task: 1, round: 2 },
    {
      text: nothingToFixHandoff,
      facts: { ...STORY_FACTS, note: ciNote, changedFiles: [], committedFiles: [] },
      task: 1,
      round: 2,
    },
  ],
};
