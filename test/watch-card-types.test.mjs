import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { runCycle } from '../lib/watch/cycle.ts';
import { memoOf } from '../lib/watch/options.ts';
import { planPath } from '../lib/team/core/card-files.ts';
import {
  bash, CODE, commit, FAILS, GATE, GOOD_WORK, HANG, report, teamScript, writeFile,
} from './helpers/build-rig.mjs';
import { codeOf, session } from './helpers/fix-sessions.mjs';
import { kill, pullRequests, rolesThatRan, TEAM } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { count, fake, setup, story } from './helpers/watch-setup.mjs';

const PLAN = planPath('kan-1-export-csv');
const PLAN_WITHOUT_TESTS = `### Task 1: Write ${CODE}
- Model: Sonnet — an ordinary change
- Files: ${CODE}
- Tests: none
- Criteria: C1, C2`;
const TIDIES = [
  bash(GATE), writeFile(CODE, codeOf(1)), bash(GATE), commit(CODE),
  report(1, ['- node --test test/export-csv.test.ts — 3 pass', `- ${GATE} — it runs`]),
];
const CHORE_WORK = {
  'tech-lead card': session(writeFile(PLAN, PLAN_WITHOUT_TESTS), commit(PLAN), report()),
  'engineer 1': session(...TIDIES),
};
const ENGINEER_DIES = { ...CHORE_WORK, 'engineer 1': [[FAILS], CHORE_WORK['engineer 1']] };
const NEEDS_FAILING_TEST = /test-failed-before-code/;
const AS_CHORE = '- temper: builds it as a chore';
const TRIES = { tries: 400 };

const poll = (t) => runCycle(t.opts);
const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what, TRIES);
const inReview = (t) => pollUntil(t, () => t.columnNow('s') === 'In Review', 'the card to be in review');
const untilStopped = (t) =>
  pollUntil(t, () => t.columnNow('s') === 'Blocked' && memoOf(t.opts).build === null, 'the card to stop');
const untilRole = (t, worker) => pollUntil(t, () => rolesThatRan(t).includes(worker), `${worker} to start`);
const restart = (t) => { t.opts = { ...t.opts }; };
const progressOf = (t) => t.comment('s', 'PROGRESS');
const promptsOf = (t, worker) => t.prompts().filter((_, i) => rolesThatRan(t)[i] === worker);

async function cardOfType(type, work = {}) {
  const t = await setup({ cards: [story({ type })], gates: GATE, script: teamScript('KAN-1', { work }) });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  return t;
}

function takeProgressAway(t) {
  const { comments } = fake.state;
  for (let i = comments.length - 1; i >= 0; i -= 1) {
    if (comments[i].content.includes('**PROGRESS**')) comments.splice(i, 1);
  }
  rmSync(join(t.state, 'cards', 'KAN-1.story.json'));
}

async function labelAsStory(t) {
  const label = fake.state.taskLabels.find(({ taskId, name }) => taskId === t.tasks.s.id && name === 'type:chore');
  label.name = 'type:story';
  assert.equal((await t.card('s')).type, 'story');
}

// With its plan without tests, only a Chore gets there.
async function assertBuiltAsChore(t) {
  await inReview(t);
  assert.equal(count(progressOf(t), AS_CHORE), 1, progressOf(t));
  for (const prompt of promptsOf(t, 'engineer 1')) assert.doesNotMatch(prompt, NEEDS_FAILING_TEST);
}

describe('a card is built as what it is', { concurrency: 1 }, () => {
  test('an Improvement goes from Ready to In Review with the roles of a Story', async () => {
    const t = await cardOfType('improvement');
    await inReview(t);
    assert.deepEqual(rolesThatRan(t), TEAM);
    assert.deepEqual(pullRequests(t).map(({ title }) => title), ['feat(KAN-1): export csv']);
    assert.match(progressOf(t), /^done:\n- temper: builds it as an improvement\n- architect, /m);
    assert.match(promptsOf(t, 'engineer 1')[0], NEEDS_FAILING_TEST);
    assert.deepEqual(t.needsYou('s'), []);
  });

  test('a Chore does too, with a task that has no tests', async () => {
    const t = await cardOfType('chore', CHORE_WORK);
    await assertBuiltAsChore(t);
    assert.deepEqual(rolesThatRan(t), TEAM);
    assert.deepEqual(pullRequests(t).map(({ title }) => title), ['refactor(KAN-1): export csv']);
    assert.match(progressOf(t), /^done:\n- temper: builds it as a chore\n- architect, /m);
    assert.deepEqual(t.needsYou('s'), []);
  });

  test('a Chore that is labelled as a Story while it is Blocked goes on as a Chore after a restart', async () => {
    const t = await cardOfType('chore', ENGINEER_DIES);
    await untilStopped(t);
    await labelAsStory(t);
    restart(t);
    await t.move('s', 'Ready');
    await assertBuiltAsChore(t);
    assert.equal(promptsOf(t, 'engineer 1').length, 2);
  });

  test('a Chore goes on as one when temper was killed while its Architect worked', async () => {
    const architect = [[HANG], session(...GOOD_WORK['architect card'])];
    const t = await cardOfType('chore', { ...CHORE_WORK, 'architect card': architect });
    await untilRole(t, 'architect card');
    await kill(t);
    await untilStopped(t);
    await t.move('s', 'Ready');
    await assertBuiltAsChore(t);
  });

  test('a Chore whose PROGRESS and story file were deleted goes on from its reports as a Chore', async () => {
    const architect = [session(...GOOD_WORK['architect card']), session(report(5))];
    const t = await cardOfType('chore', { ...ENGINEER_DIES, 'architect card': architect });
    await untilStopped(t);
    restart(t);
    takeProgressAway(t);
    await t.move('s', 'Ready');
    await assertBuiltAsChore(t);
    assert.match(progressOf(t), /temper: could not tell where the card was: "PROGRESS was not there/);
  });

  test('the event is on the card once when Kaneo loses the reply to the first PROGRESS', async () => {
    const t = await cardOfType('chore', { 'architect card': [HANG] });
    let lost = 0;
    t.fetch = async (url, init) => {
      const reply = await globalThis.fetch(url, init);
      if (lost > 0 || !init?.body?.includes?.('**PROGRESS**')) return reply;
      lost += 1;
      throw new TypeError('fetch failed');
    };
    await assert.rejects(untilRole(t, 'architect card'), { code: 'NETWORK' });
    await untilRole(t, 'architect card');
    assert.equal(lost, 1);
    assert.equal(count(t.comments('s').join('\n'), AS_CHORE), 1, t.comments('s').join('\n'));
  });
});
