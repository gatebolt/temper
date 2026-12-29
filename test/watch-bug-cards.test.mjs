import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { memoOf } from '../lib/watch/options.ts';
import { bash, cleanReview, CODE, GATE, HANG, report } from './helpers/build-rig.mjs';
import { setPullRequest } from './helpers/finished-card.mjs';
import { asksUser, cleanCheckOf, fix, session } from './helpers/fix-sessions.mjs';
import { kill, pullRequests, rolesThatRan, TEAM } from './helpers/team-watcher.mjs';
import {
  cardOfType, inReview, pollUntil, polls, progressOf, promptsOf, restart, timesRan, untilRole, untilStopped,
} from './helpers/typed-cards.mjs';

const INVESTIGATOR = 'investigator card';
const REPRODUCE = 'node missing.js';
const EVIDENCE = 'git log --oneline -1';
const FINDS_CAUSE = session(bash(REPRODUCE), bash(EVIDENCE), report(0,
  ['node --test test/export-csv.test.ts', REPRODUCE],
  ['- lib/export/csv.ts:12 — the fields are joined as they are\n', ''],
  ['git log --oneline -1 -- lib/export/csv.ts', EVIDENCE]));
const ASKS = session(asksUser('investigator', 'Which file did you export?'));
const ASKS_THEN_FINDS = { [INVESTIGATOR]: [ASKS, FINDS_CAUSE], 'tech-lead card': [HANG] };
const ANSWER = 'The one with a comma in a name.';
const CHECK_BLOCKS = session(bash(GATE), report(0,
  ['- pnpm typecheck — no errors\n- pnpm lint — clean\n- pnpm test — 42 pass', `- ${GATE} — it runs`],
  ['verdict: clean', 'verdict: blocking\nask: architect'], ['- minor: K1', `- blocking: K1 ${CODE}:1`]));
const AFTER_THE_CAUSE = TEAM.filter((worker) => worker !== 'architect card');
const ROOT_CAUSE_ON_TOP = /Its first line is `Root cause found:`\./;
const ACCEPTED = /^- investigator, the whole card, round 1: passed, /m;

const notesOf = (t) => t.comment('s', 'NOTES');

async function bugThatAsks() {
  const t = await cardOfType('bug', ASKS_THEN_FINDS);
  await untilStopped(t);
  assert.deepEqual(rolesThatRan(t), [INVESTIGATOR]);
  assert.match(t.needsYou('s')[0], /The Investigator asks you:\n```text\nWhich file did you export\?/);
  assert.match(t.needsYou('s')[0], /\*\*A \(recommended\): Help it find the bug\*\*/);
  return t;
}

async function assertInvestigatorWentOn(t) {
  await untilRole(t, 'tech-lead card');
  assert.deepEqual(rolesThatRan(t), [INVESTIGATOR, INVESTIGATOR, 'tech-lead card']);
  assert.match(progressOf(t), ACCEPTED);
}

describe('a Bug starts with its root cause', { concurrency: 1 }, () => {
  test('and goes from Ready to In Review without an Architect, with the cause told after the Check too', async () => {
    const t = await cardOfType('bug', {
      [INVESTIGATOR]: FINDS_CAUSE, 'check card': [CHECK_BLOCKS, cleanCheckOf(GATE)],
      'engineer card': fix(2), 'reviewer card': session(...cleanReview),
    });
    await inReview(t);
    assert.deepEqual(rolesThatRan(t),
      [INVESTIGATOR, ...AFTER_THE_CAUSE, 'engineer card', 'reviewer card', 'qa card', 'check card']);
    assert.deepEqual(pullRequests(t).map(({ title }) => title), ['fix(KAN-1): export csv']);
    assert.match(progressOf(t), /^done:\n- temper: builds it as a bug\n- investigator, /m);
    for (const worker of ['tech-lead card', 'engineer 1', 'reviewer 1', 'engineer card', 'reviewer card']) {
      assert.match(promptsOf(t, worker)[0], ROOT_CAUSE_ON_TOP, worker);
    }
    assert.match(notesOf(t), new RegExp(`Root cause found:\n[^]*\nreproduce: ${REPRODUCE} — `));
    assert.deepEqual(t.needsYou('s'), []);
  });

  test('and goes on with the Investigator when temper was killed while it worked', async () => {
    const t = await cardOfType('bug', { [INVESTIGATOR]: [[HANG], FINDS_CAUSE], 'tech-lead card': [HANG] });
    await untilRole(t, INVESTIGATOR);
    await kill(t);
    await untilStopped(t);
    await t.move('s', 'Ready');
    await assertInvestigatorWentOn(t);
  });

  test('and goes on in the same round with the answer that came after a restart, once', async () => {
    const t = await bugThatAsks();
    restart(t);
    await t.say('s', `Answer: ${ANSWER}`);
    await assertInvestigatorWentOn(t);
    assert.ok(notesOf(t).includes(`answer: ${ANSWER}`), notesOf(t));
    await polls(t, 5);
    assert.equal(timesRan(t, INVESTIGATOR), 2);
  });

  test('and builds nothing when the user moves it to Done, whose draft they then close', async () => {
    const t = await bugThatAsks();
    await pollUntil(t, () => pullRequests(t).length === 1, 'the draft pull request');
    await t.move('s', 'Done');
    await polls(t, 5);
    restart(t);
    await polls(t, 5);
    setPullRequest(t, { state: 'CLOSED' });
    await polls(t, 5);
    assert.deepEqual([t.columnNow('s'), rolesThatRan(t)], ['Done', [INVESTIGATOR]]);
    assert.equal(memoOf(t.opts).finishedCards.size + memoOf(t.opts).stoppedCards.size, 0);
  });

  test('and goes on without an answer when the user moves it to Backlog and then to Ready', async () => {
    const t = await bugThatAsks();
    await t.move('s', 'Backlog');
    await polls(t, 3);
    assert.deepEqual(rolesThatRan(t), [INVESTIGATOR]);
    await t.move('s', 'Ready');
    await assertInvestigatorWentOn(t);
    assert.match(notesOf(t), /answer: none: the card was moved to Ready without one\./);
  });
});
