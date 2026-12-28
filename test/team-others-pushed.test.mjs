import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { claimed, rewriteOnGithub, tickAlone } from './helpers/build-checks.mjs';
import {
  bash, closeBuildRigs, CODE, commit, DONE, openBuildRigs, report, teamScript, TEST, writeFile,
} from './helpers/build-rig.mjs';
import { codeOf, decides, fix, RUN_TEST, session, sessionsBy, testOf } from './helpers/fix-sessions.mjs';
import { gate } from './helpers/role-rig.mjs';
import { waitFor } from './helpers/wait-for.mjs';

before(openBuildRigs);
after(closeBuildRigs);

const DESIGN_KEYS = 'design: .scratch/export-csv/design.md\nfiles: 4';
const DESIGN = '.scratch/kan-1-export-csv/design.md';
const PLAN = '.scratch/kan-1-export-csv/plan.md';
const PLANS = session(writeFile(PLAN, `### Task 1: Write ${CODE}
- Model: Sonnet — an ordinary change
- Files: ${CODE}, ${TEST}
- Tests: ${TEST}
- Criteria: C1, C2`), commit(PLAN), report());
const FIRST_BUILD = session(
  writeFile(TEST, testOf(1)), bash(RUN_TEST), writeFile(CODE, codeOf(1)), bash(RUN_TEST), commit(CODE, TEST), report(),
);
const STILL_OPEN = session(report(1,
  ['verdict: clean', 'verdict: blocking'], ['- R1 fixed', '- R1 still — it is wrong'],
  ['findings:', `findings:\n- blocking: R1 ${CODE}:1 it is wrong`]));

for (const [what, role, task, round, sessionsBefore, lastSession, reason] of [
  ['a question', 'architect', 'card', 1, {},
    session(report(0, ['to: watcher', 'to: user'], [DESIGN_KEYS, 'question: Which columns?'])),
    /The Architect asks you:\n```text\nWhich columns\?/],
  ['a stuck role', 'architect', 'card', 1, {},
    session(bash('false'), report(0, [DESIGN_KEYS, 'command: false\nstuck: it exits 1'])),
    /The Architect .* got stuck/],
  ['a fix that failed after the decision', 'reviewer', 1, 3,
    { 'tech-lead card': [PLANS, decides('Quote every field.')], 'engineer 1': [FIRST_BUILD, fix(2), fix(3)],
      'reviewer 1': [session(report()), STILL_OPEN] },
    STILL_OPEN, /The Reviewer has blocked 3 times in a row on task 1, the last time after a decision/],
]) {
  test(`${what} can still be answered when others have pushed, after the commands that keep both`, async () => {
    const t = await claimed();
    const { closed, open } = gate(t);
    const worker = `${role} ${task}`;
    const sessions = [...(sessionsBefore[worker] ?? []), [closed, ...lastSession]];
    t.script(teamScript('KAN-1', { work: { ...sessionsBefore, [worker]: sessions } }));
    await t.pollUntil(() => sessionsBy(t, role, task).length === round, `${worker} to run`);
    rewriteOnGithub(t);
    open();
    await waitFor(async () => (await tickAlone(t)) === 'finished', 'the build to finish');
    const [needsYou, ...others] = t.needsYou();
    assert.deepEqual(others, []);
    assert.match(needsYou, reason);
    assert.match(needsYou, /- A \(recommended\): first, whatever you then choose, keep both: on the watcher's machine/);
    assert.match(needsYou, /- B: comment `Answer: \.\.\.` on this card with your answer/);
  });
}

for (const [what, apiError, toPutRight] of [
  ['login', 'authentication_failed', "on the watcher's machine, as the watcher's user, run claude and then /login, or do what the error says"],
  ['billing', 'billing_error', 'check the billing of the Claude account'],
]) {
  test(`a ${what} problem is still to be put right when others have pushed, before the commands that keep both`, async () => {
    const t = await claimed();
    const { closed, open } = gate(t);
    const resultEvent = { ...DONE.resultEvent, is_error: true, result: 'it said no' };
    t.script(teamScript('KAN-1', { work: { 'architect card': [writeFile(DESIGN, '## Files'), closed, { apiError, resultEvent }] } }));
    await t.untilRunning('architect card');
    rewriteOnGithub(t);
    open();
    await waitFor(async () => (await tickAlone(t)) === 'finished', 'the build to finish');
    const [needsYou, ...others] = t.needsYou();
    assert.deepEqual(others, []);
    const [first] = needsYou.split('\n').filter((line) => line.startsWith('- A (recommended): '));
    assert.ok(first.startsWith(`- A (recommended): ${toPutRight}. Then keep both: on the watcher's machine`), needsYou);
    assert.match(first, /, then move the card to Ready: temper goes on where it stopped\.$/);
  });
}
