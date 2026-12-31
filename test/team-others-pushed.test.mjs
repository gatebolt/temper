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
- Proof: node --test ${TEST}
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
    assert.match(needsYou, /\*\*A \(recommended\): Answer\*\*\n1\. On the watcher's machine[^\n]*\n2\. Run [^\n]*\n3\. If the pull conflicts[^\n]*\n4\. Run [^\n]*\n5\. Comment `Answer: …` on this card/);
    assert.match(needsYou, /\*\*B: Go on without an answer\*\*\n1\. Do steps 1 to 4 of A\n2\. Move the card to Ready\n/);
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
    const first = `${toPutRight[0].toUpperCase()}${toPutRight.slice(1)}`;
    assert.match(needsYou, new RegExp(`\\*\\*A \\(recommended\\): Keep everybody's commits, and go on\\*\\*\\n1\\. ${first}\\n`
      + `2\\. On the watcher's machine[^\\n]*\\n3\\. Run [^\\n]*\\n4\\. If the pull conflicts[^\\n]*\\n5\\. Run [^\\n]*\\n`
      + `6\\. Move the card to Ready\\n\\nThen: temper goes on where it stopped\\.`));
    assert.match(needsYou, /\*\*C: Finish it yourself\*\*\n1\. Do steps 2 to 5 of A\n/);
  });
}
