import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { afterEach, describe, test } from 'node:test';
import { HANG } from './helpers/build-rig.mjs';
import { alive } from './helpers/alive.mjs';
import { choiceText } from './helpers/needs-you-choices.mjs';
import {
  branchesOnGithub, commitOfProject, DONE, fails, headingsOf, isBlocked, isDone, leftInClone, noted, NOTHING_LEFT, passes,
  poll, polls, pollUntil, PROJECT, projectToTest, pushProduct, QA_SLUG, qaSessions, runsOn, script, taskOf, testedCommit,
  untilQaWorks,
} from './helpers/qa-card.mjs';
import { longCall, MINUTE, SAYS_WORKING } from './helpers/quiet-role.mjs';
import { gate } from './helpers/role-rig.mjs';
import { stopWatchers } from './helpers/team-watcher.mjs';
import { BOT_PASSWORD, fake, sessionTickets, testsNaming } from './helpers/watch-setup.mjs';

const LAST_SLUG = 'kan-6-test-the-project';
const EPIC_IS_TESTED = { epic: DONE, qa: DONE, lastQa: {} };

afterEach(stopWatchers);

const linkOf = (t, key, ticket) =>
  `[${ticket}: ${taskOf(t, key).title}](${fake.url}/dashboard/workspace/ws1/project/${t.kan.project.id}/task/${t.tasks[key].id})`;

describe('a passed run', { concurrency: 1 }, () => {
  test("QA tests on the project branch's newest commit, and the card and its Epic go to Done", async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': passes(t) });
    await pollUntil(t, () => isDone(t) && t.columnNow('epic') === 'Done', 'the Epic to be Done');
    const [run, ...others] = runsOn(t);
    assert.deepEqual([others, testedCommit(run), sessionTickets(t)], [[], commitOfProject(t), ['KAN-5']]);
    assert.match(run, /^🔧 temper:\s+## Run 1: passed\n\n\| Test \|.*\n.*\n\| J1: A click is counted \| pass \|/);
    assert.match(t.comment('qa', 'STATUS'), /the e2e tests passed: run 1\. \*\*Next:\*\* nothing: this card is done/);
    assert.match(t.comments('qa').join('\n'), /Moved to In Progress\n\nClaimed: QA runs its tests/);
    assert.deepEqual([t.needsYou('qa'), t.assignee('qa')], [[], 'u_owner']);
  });

  test('QA is told of the tests, the QA file and the docs, and of no design, plan or diff', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': passes(t) });
    await pollUntil(t, () => isDone(t), 'the run');
    const [prompt] = t.prompts();
    for (const part of [`.scratch/${QA_SLUG}/tests.md`, '.claude/skills/qa/SKILL.md', 'docs']) assert.ok(prompt.includes(part), prompt);
    assert.doesNotMatch(prompt, /design\.md|plan\.md|[0-9a-f]{40}\.\./);
    assert.match(noted(t)[0], /^clicks: 1\n### J1: A click is counted\n\nStart: [^]*\| J1\.1 \| Run `linkctl add/);
  });

  test('nothing of it is on GitHub, and nothing is left in the clone', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': passes(t) });
    await pollUntil(t, () => isDone(t), 'the run');
    assert.deepEqual(branchesOnGithub(t), ['main', PROJECT]);
    assert.deepEqual(leftInClone(t), NOTHING_LEFT);
  });

  test("the last QA card runs every Epic's tests and then its own, also when a list of cards lacks a QA card", async () => {
    const t = await projectToTest({ changes: { ...EPIC_IS_TESTED, lastQa: { tests: ['a'] } } });
    script(t, { 'KAN-6 qa card': passes(t, { ids: ['KAN-5.J1', 'J1'] }) });
    let isClaimed = false;
    t.fetch = async (url, init) => {
      isClaimed ||= String(init?.body).includes('Claimed: QA runs its tests');
      const answer = await globalThis.fetch(url, init);
      if (!isClaimed || !String(url).includes('/task/tasks/')) return answer;
      t.fetch = globalThis.fetch;
      const page = await answer.json();
      for (const column of page.data.columns) column.tasks = column.tasks.filter(({ id }) => id !== t.tasks.qa.id);
      return Response.json(page);
    };
    await pollUntil(t, () => isDone(t, 'lastQa'), 'the last run');
    assert.deepEqual([t.fetch === globalThis.fetch, t.needsYou('lastQa')], [true, []]);
    assert.match(noted(t)[0], /### KAN-5\.J1: [^]*\| KAN-5\.J1\.3 \|[^]*### J1: [^]*\| J1\.3 \|/);
    assert.match(runsOn(t, 'lastQa')[0], /\| KAN-5\.J1: A click is counted \| pass \|[^]*\| J1: A click is counted \| pass \|/);
  });

  test('a ticket that comes while the last QA card runs: Ready, and a second run after that ticket', async () => {
    const t = await projectToTest({ changes: EPIC_IS_TESTED });
    const { closed, open } = gate(t);
    const ids = ['KAN-5.J1'];
    script(t, { 'KAN-6 qa card': [passes(t, { ids, before: [closed] }), passes(t, { ids })] });
    await untilQaWorks(t, 1, 'KAN-6');
    const { id: projectId } = t.kan.project;
    const late = fake.state.addTask({ projectId, title: 'Red checks', column: 'Backlog', labels: ['type:bug'] });
    fake.state.addRelation(t.tasks.init.id, late.id, 'subtask');
    t.tasks.late = Object.assign(late, { projectId });
    open();
    await pollUntil(t, () => t.columnNow('lastQa') === 'Ready', 'the card to wait for the ticket');
    await polls(t, 3);
    assert.deepEqual([t.columnNow('lastQa'), headingsOf(t, 'lastQa')], ['Ready', ['Run 1: passed']]);
    const why = `${linkOf(t, 'late', 'KAN-7')} is not Done yet, so the tests run again after it`;
    assert.ok(t.comments('lastQa').some((text) => text.includes(`Moved to Ready\n\n${why}`)), t.comments('lastQa').join('\n'));
    await t.move('late', 'Done');
    await pollUntil(t, () => isDone(t, 'lastQa'), 'the second run');
    assert.deepEqual(headingsOf(t, 'lastQa'), ['Run 1: passed', 'Run 2: passed']);
  });
});

describe('a failed run', { concurrency: 1 }, () => {
  test('Blocks the card with the failed test, and Ready tests again what was fixed meanwhile', async () => {
    const t = await projectToTest({ files: { '.claude/temper.md': '- Install: cp clicks.txt installed.txt\n- Gates: none\n' } });
    const isInstalledAgain = { sh: 'cmp clicks.txt installed.txt' };
    script(t, { 'KAN-5 qa card': [fails(t), passes(t, { before: [isInstalledAgain] })] });
    await pollUntil(t, () => isBlocked(t), 'the failed run');
    const [needsYou] = t.needsYou('qa');
    assert.ok(needsYou.includes('**What happened:** Run 1 failed: 1 of 1 tests did not pass:\n```text\n' +
      'J1: A click is counted: failed at step 2. Expected: example.com opens. Saw: `clicks: 0`\n```\n' +
      '**Built so far:** 2 of 2 tickets of this project are Done.'), needsYou);
    assert.ok(needsYou.includes(choiceText('B', 'Fix it on the project branch',
      [`Fix it on ${PROJECT}, and push it`, 'Move this card to Ready'], 'temper runs all tests of this card again.')), needsYou);
    const [firstRun] = runsOn(t);
    assert.match(firstRun, /\| J1: A click is counted \| fail \| step 2 \| example\.com opens \| `clicks: 0` \|[^]*Screenshots: j1-step-2\.png/);
    pushProduct(t, 2);
    await t.move('qa', 'Ready');
    await pollUntil(t, () => isDone(t), 'the second run');
    const [first, second, ...others] = runsOn(t);
    assert.deepEqual([first, others, qaSessions(t)], [firstRun, [], 2]);
    assert.match(second, /## Run 2: passed/);
    assert.equal(testedCommit(second), commitOfProject(t));
    assert.notEqual(testedCommit(first), testedCommit(second));
    assert.deepEqual(noted(t).map((text) => text.split('\n')[0]), ['clicks: 1', 'clicks: 2']);
  });

  test('of the docs alone fails too', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': passes(t, { docs: 'fail — README.md names no command' }) });
    await pollUntil(t, () => isBlocked(t), 'the failed run');
    assert.match(runsOn(t)[0], /\| J1: [^|]+\| pass \|[^]*\| The docs \| fail \| +\| +\| README\.md names no command \|/);
    assert.match(t.needsYou('qa')[0], /Run 1 failed: the docs are wrong/);
  });

  test('shows no secret that QA saw, also where the text is cut', async () => {
    const t = await projectToTest();
    script(t, { 'KAN-5 qa card': fails(t, { saw: `${'x'.repeat(290)}${BOT_PASSWORD}` }) });
    await pollUntil(t, () => isBlocked(t), 'the failed run');
    const said = t.comments('qa').join('\n');
    assert.match(runsOn(t)[0], /x\*\*\*/);
    assert.equal(said.includes(BOT_PASSWORD.slice(0, 9)), false, said);
  });
});

describe('the user, while QA runs', { concurrency: 1 }, () => {
  const whileQaWorks = async (change) => {
    const t = await projectToTest();
    const { closed, open } = gate(t);
    script(t, { 'KAN-5 qa card': passes(t, { before: [closed] }) });
    await untilQaWorks(t);
    change(t);
    await polls(t, 2);
    open();
    return t;
  };

  test('edits a test: the edit stays, the run is about the old text, and the comment says so', async () => {
    const edited = testsNaming(['KAN-3', 'KAN-4']).replace('A click is counted', 'Two clicks are counted');
    const t = await whileQaWorks((one) => { taskOf(one, 'qa').description = edited; });
    await pollUntil(t, () => isDone(t), 'the run');
    const [run] = runsOn(t);
    assert.equal(taskOf(t, 'qa').description, edited);
    assert.match(run, /\| J1: A click is counted \| pass \|/);
    assert.match(run, /\nChanged on the card since this run began: J1\. This run tested them as they were\. Move this card to Ready to test them as they are now$/);
  });

  for (const column of ['Done', 'Backlog']) {
    test(`moves the card to ${column}: QA is stopped, and no run is written`, async () => {
      const t = await projectToTest();
      script(t, { 'KAN-5 qa card': [HANG] });
      await untilQaWorks(t);
      await t.move('qa', column);
      await polls(t, 4);
      assert.deepEqual([t.columnNow('qa'), runsOn(t), t.needsYou('qa'), alive(t.calls()[0].pid)], [column, [], [], false]);
    });
  }
});

test('a card whose tests cannot be read names the card and the line, and runs once it is right', async () => {
  const t = await projectToTest({ changes: EPIC_IS_TESTED });
  const right = taskOf(t, 'qa').description;
  taskOf(t, 'qa').description = right.replace('| 2 ', '| 5 ');
  script(t, { 'KAN-6 qa card': passes(t, { ids: ['KAN-5.J1'] }) });
  await pollUntil(t, () => isBlocked(t, 'lastQa'), 'the question');
  const [needsYou] = t.needsYou('lastQa');
  const link = linkOf(t, 'qa', 'KAN-5');
  assert.ok(needsYou.includes(`temper cannot read the tests on ${link}:`), needsYou);
  assert.match(needsYou, /expected step 2, got "\| 5 /);
  assert.ok(needsYou.includes(choiceText('A (recommended)', 'Put it right',
    [`On ${link}, put right what the lines above name`, 'Move this card to Ready'], 'temper runs its tests.')), needsYou);
  taskOf(t, 'qa').description = right;
  await t.move('lastQa', 'Ready');
  await pollUntil(t, () => isDone(t, 'lastQa'), 'the run');
  assert.match(noted(t)[0], /### KAN-5\.J1: /);
  assert.equal(t.prompts()[0].includes(`.scratch/${LAST_SLUG}/tests.md`), true);
});

test('a quiet QA is looked at like any role', async () => {
  const t = await projectToTest();
  const call = longCall(t, 'cat clicks.txt');
  script(t, { 'KAN-5 qa card': passes(t, { before: [call.action] }), 'KAN-5 investigator card': SAYS_WORKING });
  await pollUntil(t, call.hasStarted, 'QA to be quiet');
  await poll(t);
  writeFileSync(t.clockFile, String(15 * MINUTE));
  await pollUntil(t, () => t.comment('qa', 'STATUS').includes('The Investigator looked at QA'), 'the look');
  assert.deepEqual([t.columnNow('qa'), alive(t.calls()[0].pid)], ['In Progress', true]);
  call.end();
  await pollUntil(t, () => isDone(t), 'the run');
  assert.deepEqual(headingsOf(t), ['Run 1: passed']);
});
