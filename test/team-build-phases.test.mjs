import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MirrorRefusal } from '../lib/githost/mirror.ts';
import { advance } from '../lib/team/build-phases.ts';
import { askUser } from '../lib/team/closing.ts';
import { turnInWords } from '../lib/team/core/ticket/story-changes.ts';
import { NOTHING_SEEN } from '../lib/team/full-memory.ts';
import { NOTHING_YET } from '../lib/team/core/ticket/built-so-far.ts';
import { needsYouText } from '../lib/team/core/ticket/needs-you.ts';
import { nextStep } from '../lib/team/core/decisions/next-step.ts';
import { IMPORT_PLANNED, IN_THREE, moved, stoppedAtWork, upTo } from './helpers/moved-pieces.ts';
import { planWith } from './helpers/follow-card.ts';

const ON_CARD = { card: 'KAN-1: Export csv', builtSoFar: NOTHING_YET };
const shownFor = (needs) => needsYouText(needs, ON_CARD);

const SECRET = 'hunter-2-secret';
const BRANCH = 'feat/KAN-1-export-csv';
const PLAN = planWith([{ n: 1, name: 'Export', model: 'Sonnet', reason: 'ordinary', files: ['lib/a.ts'], tests: [], proof: null, criteria: [] }]);

function roundBy(role, task = 'card', outcome = {}) {
  const report = { sessionId: 's1', summary: 'Did the job.', fields: {}, proof: [], findings: [], previous: [] };
  const handoff = { ...report, kind: 'done', role, task, round: 1, ...outcome };
  return { kind: 'round', handoff, startCommit: 'a', endCommit: 'b' };
}

const blocks = (text) =>
  roundBy('reviewer', 1, {
    findings: [{ id: 'R1', severity: 'blocking', location: 'lib/a.ts:3', text }],
    previous: [{ id: 'R1', status: 'still', text }],
  });

function buildWith(events, description = '') {
  return {
    card: { description },
    branch: BRANCH,
    phase: { kind: 'between', lastAtWork: 'the Reviewer (task 1)' },
    progress: { plan: PLAN, events },
    onTeam: { base: 'main' },
    seenMemory: NOTHING_SEEN,
    worktree: { isOnBranch: () => true, changedFiles: () => [] },
    o: { secrets: () => [SECRET], kaneo: { url: 'https://k.example' } },
  };
}

// The secret starts before the place where a long finding is cut, and ends after it.
const longFinding = `${'x'.repeat(1_180)} ${SECRET} is in the code ${'y'.repeat(2_000)}`;

test('a card that must ask the user is Blocked with what was tried, with secrets out before it is cut', async () => {
  const { phase, changes } = await advance(
    buildWith([
      roundBy('architect'),
      roundBy('tech-lead'),
      roundBy('engineer', 1),
      blocks('it is wrong'),
      roundBy('engineer', 1),
      blocks('it is wrong'),
      roundBy('tech-lead', 'card', { fields: { answer: 'Quote it.' } }),
      roundBy('engineer', 1),
      blocks(longFinding),
    ]),
    {},
  );
  assert.deepEqual(phase, { kind: 'closing' });
  assert.equal(changes.ending.kind, 'block');
  const text = shownFor(changes.ending.needs);
  assert.match(text, /The Reviewer has blocked 3 times in a row on task 1, the last time after a decision:/);
  assert.match(text, /decided:\nQuote it\./);
  assert.match(text, /… cut to fit/);
  assert.match(text, new RegExp(`the branch ${BRANCH}`));
  assert.doesNotMatch(text, /hunter/);
});

test('a question that only the user can answer stops the card with who asked and what, with secrets out', async () => {
  const handoff = { kind: 'question', role: 'engineer', task: 1, round: 1, sessionId: 's1', summary: 'Asked.' };
  const soFar = { startCommit: 'a', sessions: ['s1'], failedTries: [], model: 'Sonnet', reason: 'ordinary' };
  const asked = { kind: 'asked', handoff: { ...handoff, to: 'user', questions: [`Is ${SECRET} right?`] }, soFar };
  const { phase, changes } = await advance(buildWith([roundBy('architect'), roundBy('tech-lead'), asked]), {});
  assert.deepEqual(phase, { kind: 'closing' });
  const text = shownFor(changes.ending.needs);
  assert.match(text, /\*\*What happened:\*\* The Engineer \(task 1\) asks you:/);
  assert.match(text, /^Is .* right\?$/m);
  assert.doesNotMatch(text, /hunter/);
  assert.equal(turnInWords({ kind: 'ask-question', question: { handoff: asked.handoff, askedOf: 'user', whyUser: null } }),
    "temper asks you the Engineer's question");
});

for (const [what, failedTest, cards, card] of [
  ['its QA card', 'J1', [['KAN-6', 'The app']],
    '[KAN-6: The app](https://k.example/dashboard/workspace/w1/project/p1/task/id-KAN-6)'],
  ['the card that the test is on', 'KAN-5.J1', [['KAN-6', 'The app'], ['KAN-5', 'Links']],
    '[KAN-5: Links](https://k.example/dashboard/workspace/w1/project/p1/task/id-KAN-5)'],
  ['a card that is gone', 'KAN-5.J1', [['KAN-6', 'The app']], 'KAN-5 (no longer on the board)'],
])
  test(`a question about a Bug card that a test led to names ${what}`, () => {
    const description = `Found by: [KAN-6: The app](https://k.example/6) (run 1, ${failedTest})\n\nTry: 1 of 2`;
    const handoff = { kind: 'question', role: 'investigator', task: 'card', to: 'user', questions: ['Is it a bug?'] };
    const step = { kind: 'ask-question', question: { handoff, askedOf: 'user', whyUser: null } };
    const onBoard = cards.map(([ticket, title]) => ({ id: `id-${ticket}`, ticket, title }));
    const ctx = { workspaceId: 'w1', projectId: 'p1', cards: onBoard };
    const { choices } = askUser(step, buildWith([], description), ctx);
    assert.equal(choices[1].steps[0], `If the test is wrong, put it right on ${card}`);
  });

test('a secret that starts before the place where a long question is cut, and ends after it, is not shown in part', async () => {
  const handoff = { kind: 'question', role: 'engineer', task: 1, round: 1, sessionId: 's1', summary: 'Asked.', to: 'user' };
  const soFar = { startCommit: 'a', sessions: ['s1'], failedTries: [], model: 'Sonnet', reason: 'ordinary' };
  const question = `${'x'.repeat(5_990)} ${SECRET} ${'y'.repeat(2_000)}`;
  const asked = { kind: 'asked', handoff: { ...handoff, questions: [question] }, soFar };
  const { changes } = await advance(buildWith([roundBy('architect'), roundBy('tech-lead'), asked]), {});
  const text = shownFor(changes.ending.needs);
  assert.match(text, /x \*\*\* y+\n… cut to fit\n```\n/);
  assert.doesNotMatch(text, /hunter/);
});

async function noteCommittedAfter(events) {
  const committed = [];
  const build = buildWith(events);
  Object.assign(build.worktree, {
    path: '/w', commitNote: (invocation) => committed.push(invocation), head: () => 'c', baseInBranch: () => 'm',
  });
  build.card = { ticket: 'KAN-1' };
  build.onTeam = { base: 'main', ticket: 'KAN-1', slug: 'kan-1', gates: [] };
  build.o = { ...build.o, now: () => 0, limits: { cardCostLimitUsd: null }, paths: { cards: '/no-such-folder' }, home: '/no-such-folder', env: {} };
  const { phase } = await advance(build, {});
  assert.equal(phase.kind, 'ordered');
  assert.equal(committed.length, 1);
  return committed[0];
}

test('the answer that a role goes on with has its secrets out before its note is committed', async () => {
  const handoff = { kind: 'question', role: 'architect', task: 'card', round: 1, sessionId: 's1', summary: 'Asked.' };
  const soFar = { startCommit: 'a', sessions: ['s1'], failedTries: [], model: 'Opus', reason: 'ordinary' };
  const asked = { kind: 'asked', handoff: { ...handoff, to: 'researcher', questions: [`Is ${SECRET} right?`] }, soFar };
  const report = roundBy('researcher', 'card', { fields: { recommendation: `use ${SECRET}`, research: `.scratch/${SECRET}.md` } });
  const committed = await noteCommittedAfter([asked, { ...report, kind: 'answered' }]);
  assert.equal(committed.retryNotes[0].reason, 'answered');
  const text = JSON.stringify(committed);
  assert.match(text, /use \*\*\*/);
  assert.doesNotMatch(text, /hunter/);
});

test('the root cause of a bug has its secrets out before a note with it is committed', async () => {
  const fields = {
    cause: `it logs in with ${SECRET}`, reproduce: `node a.js — ${SECRET}`, evidence: [`env — ${SECRET}`], structure: 'no',
  };
  const committed = await noteCommittedAfter([
    { kind: 'built-as', type: 'bug', docsOnly: false }, roundBy('investigator', 'card', { fields }),
  ]);
  const [{ reason, cause, reproduce, evidence }] = committed.retryNotes;
  assert.deepEqual([reason, cause, reproduce, evidence],
    ['root-cause-found', 'it logs in with ***', 'node a.js — ***', ['env — ***']]);
});

test('what stood open when docs-only came off has its secrets out before a note with it is committed', async () => {
  const handoff = { kind: 'question', role: 'tech-writer', task: 'card', round: 1, sessionId: 's1', summary: 'Asked.' };
  const soFar = { startCommit: 'a', sessions: ['s1'], failedTries: [], model: 'Sonnet', reason: 'only text' };
  const committed = await noteCommittedAfter([
    { kind: 'built-as', type: 'chore', docsOnly: true },
    { kind: 'asked', handoff: { ...handoff, to: 'user', questions: [`Is ${SECRET} right?`] }, soFar },
    { kind: 'built-as', type: 'chore', docsOnly: false },
  ]);
  const [{ reason, open }] = committed.retryNotes;
  assert.deepEqual([reason, open], ['left-docs-only', ['The Tech writer asked: Is *** right?']]);
});

test('a card that must ask the user after red CI shows the checks and the error at the end of the log', async () => {
  const built = [
    roundBy('architect'), roundBy('tech-lead'), roundBy('engineer', 1), roundBy('reviewer', 1), roundBy('tech-writer'),
    { kind: 'base-merged' }, roundBy('qa'), { kind: 'scratch-cleared' }, roundBy('check'),
  ];
  const nothingToFix = roundBy('engineer', 'card', { fields: { 'nothing-to-fix': 'by chance' } });
  // The secret starts before the place where the log is cut, and ends after it.
  const log = `${SECRET} ${'y'.repeat(1_150)}\n${'x'.repeat(8)}`;
  const redCi = (error) => ({ kind: 'landing-failed', failure: { reason: 'ci-failed', commit: 'c1',
    checks: ['CI / test', 'ci/ext'], log: `${'an old line\n'.repeat(500)}${log}\n${error}` } });
  const { changes } = await advance(
    buildWith([...built, redCi('first error'), nothingToFix, redCi('second error'),
      roundBy('tech-lead', 'card', { fields: { answer: 'Run it once more.' } }), nothingToFix, redCi('third error')]),
    {},
  );
  const text = shownFor(changes.ending.needs);
  for (const error of ['first', 'second', 'third']) assert.match(text, new RegExp(`\n${error} error\n`));
  assert.equal(text.match(/CI failed on commit c1: CI \/ test, ci\/ext\n/g)?.length, 3);
  assert.doesNotMatch(text, /hunter|secret/);
});

test('a card whose half built piece the user put on hold is Blocked until they move its sub-ticket', async () => {
  const half = stoppedAtWork(upTo('engineer 3 r1', IN_THREE, IMPORT_PLANNED));
  const held = moved(half, 'KAN-3', 'held');
  const { phase, changes } = await advance({ ...buildWith([]), progress: held }, {});
  assert.deepEqual(phase, { kind: 'closing' });
  assert.equal(changes.ending.needs.wayOn, 'sub-ticket');
  assert.match(shownFor(changes.ending.needs), /This card waits for KAN-3 \(Import\)/);
  assert.equal(turnInWords(nextStep(held)), 'temper waits for a move of a sub-ticket');
});

test('what is dropped is named by its ticket alone, as the name of a piece can have a secret in it', () => {
  const half = stoppedAtWork(upTo('engineer 3 r1', IN_THREE, IMPORT_PLANNED));
  const drops = nextStep(moved(half, 'KAN-3', 'left-out'));
  const piece = { ...drops.piece, name: 'Import with hunter*2' };
  assert.equal(turnInWords({ ...drops, piece }), 'temper drops what is not finished of KAN-3');
});

test('STATUS says that the user is asked next', () => {
  assert.equal(turnInWords({ kind: 'ask-user', what: 'It failed', tried: [{ text: 'once', log: null }] }), 'temper asks you how to go on');
});

test('a mirror that must be repaired before main can be asked Blocks the card, with the gate that failed', async () => {
  const question = {
    poll: () => {
      throw new MirrorRefusal('/mirrors/o/r.git', 'has a grafts file');
    },
    isAtTheGates: () => false,
  };
  const phase = { kind: 'asking-base', question, failed: 'pnpm test', lastAtWork: 'the Check' };
  const ticket = { tryToWrite: async () => true };
  const { changes } = await advance({ ...buildWith([]), phase, ticket }, {});
  const text = shownFor(changes.ending.needs);
  assert.match(text, /gate failed: pnpm test\ntemper cannot tell whether it fails on main too, .*mirror \/mirrors\/o\/r\.git has a grafts file; remove the mirror/);
});
