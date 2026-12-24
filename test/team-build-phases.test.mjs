import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MirrorRefusal } from '../lib/githost/github.ts';
import { advance } from '../lib/team/build-phases.ts';
import { turnInWords } from '../lib/team/core/ticket/story-changes.ts';
import { needsYouText } from '../lib/team/core/ticket/needs-you.ts';

const SECRET = 'hunter-2-secret';
const BRANCH = 'feat/KAN-1-export-csv';
const PLAN = [{ n: 1, name: 'Export', model: 'Sonnet', reason: 'ordinary', files: ['lib/a.ts'], tests: [], criteria: [] }];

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

function buildWith(events) {
  return {
    branch: BRANCH,
    phase: { kind: 'between', lastAtWork: 'the Reviewer (task 1)' },
    progress: { plan: PLAN, events },
    onTeam: { base: 'main' },
    worktree: { isOnBranch: () => true, changedFiles: () => [] },
    o: { secrets: () => [SECRET] },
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
  const text = needsYouText(changes.ending.needs);
  assert.match(text, /The Reviewer has blocked 3 times in a row on task 1, the last time after a decision:/);
  assert.match(text, /decided:\nQuote it\./);
  assert.match(text, /… cut to fit/);
  assert.match(text, new RegExp(`the branch ${BRANCH}`));
  assert.doesNotMatch(text, /hunter/);
});

test('STATUS says that the user is asked next', () => {
  assert.equal(turnInWords({ kind: 'ask-user', what: 'It failed', tried: ['once'] }), 'temper asks you how to go on');
});

test('a mirror that must be repaired before main can be asked Blocks the card, with the gate that failed', async () => {
  const question = {
    poll: () => {
      throw new MirrorRefusal('/mirrors/o/r.git', 'has a grafts file');
    },
    isAtTheGates: () => false,
  };
  const phase = { kind: 'asking-main', question, failed: 'pnpm test', lastAtWork: 'the Check' };
  const ticket = { tryToWrite: async () => true };
  const { changes } = await advance({ ...buildWith([]), phase, ticket }, {});
  const text = needsYouText(changes.ending.needs);
  assert.match(text, /gate failed: pnpm test\ntemper cannot tell whether it fails on main too, .*mirror \/mirrors\/o\/r\.git has a grafts file; remove the mirror/);
});
