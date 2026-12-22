import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { handoffPath } from '../lib/team/core/card-files.ts';
import { STUCK_COMMAND_KEY } from '../lib/team/core/handoff.ts';
import { QUESTION, STUCK } from '../lib/team/core/handoff-lines.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { RED, TESTS } from '../lib/team/core/roles/engineer.ts';
import { GATES } from '../lib/team/core/roles/check.ts';
import { COMMIT, VERDICT } from '../lib/team/core/roles/field-checks.ts';
import { sessionFiles } from '../lib/team/role-command.ts';
import { readSessionResult } from '../lib/team/session-result.ts';
import { hermeticGit } from './helpers/hermetic.mjs';
import { closeRoleRigs, ended, openRoleRigs, RESULT, rig, until } from './helpers/role-rig.mjs';
import { waitFor } from './helpers/wait-for.mjs';

const CODE = 'src/export.txt';
const TEST = 'test/export.test.sh';
const RUN_TEST = `sh ${TEST}`;
const FILES = { [CODE]: 'one\n', [TEST]: 'exit 0\n' };

const WRITE_TEST = { edit: TEST, text: `grep -q two ${CODE}\n` };
const HALF_CODE = { edit: CODE, text: 'half\n' };
const WRITE_CODE = { edit: CODE, text: 'two\n' };
const UNDO_CODE = { edit: CODE, text: 'one\n' };
const COMMIT_ALL = { bash: 'git add -A && git commit -qm "feat: export"' };
const LOOK = { bash: 'git status --short' };
const CRASH = { exit: 3 };

const skillsOf = (role) => ROLE_SPECS[role].skills.map((skill) => ({ skill }));
const SKILLS = skillsOf('engineer');
const TEST_FIRST = [WRITE_TEST, { bash: RUN_TEST }, WRITE_CODE, { bash: RUN_TEST }, COMMIT_ALL];
const codeFirst = (writeSomeCode) => [
  writeSomeCode, WRITE_TEST, { bash: RUN_TEST }, WRITE_CODE, { bash: RUN_TEST }, COMMIT_ALL,
];

const text = (...lines) => [...lines, 'done', ''].join('\n');
const ENGINEER_LINES = [
  `${COMMIT.key}: 4f1c2ab`,
  `${RED.key}:`,
  `- ${RUN_TEST} — 1 fail`,
  `${TESTS.key}:`,
  `- ${RUN_TEST} — 1 pass`,
];
const handOver = (handoff) => ({ handoff, commit: true });
const ENGINEER_HANDOFF = handOver(text(...ENGINEER_LINES));

before(openRoleRigs);
after(closeRoleRigs);

const project = () => rig({ files: FILES });
const outsideGit = ({ worktree }, ...args) =>
  hermeticGit(['-C', worktree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args]);
const headOf = (t) => outsideGit(t, 'rev-parse', 'HEAD').trim();
const idOf = ({ order }) => order.invocation.sessionId;
const snapshotsOf = (t, session) => sessionFiles(t.options, idOf(session)).snapshots;

async function endedSession(t, actions, order = t.orderFor()) {
  const session = await t.start(actions, order);
  await ended(session);
  return session;
}

const sameRound = (t, first) => ({ ...t.orderFor(), startCommit: first.order.startCommit });

function resultOf(t, { order }, card = {}) {
  return readSessionResult(t.options, order, {
    criteria: [], designFiles: null, testFiles: [TEST], earlierSessionIdsOldestFirst: [], ...card,
  });
}

function assertBroken(result, reason) {
  assert.equal(result.kind, 'broken-tool', JSON.stringify(result));
  assert.match(result.reason, reason);
}

const codeWasFirst = (file) => ({
  kind: 'refused',
  refused: `${RED.key}: ${file} had already changed when ${RUN_TEST} failed. Undo your changes to the code, run ${RUN_TEST} so that it fails, then put the code back`,
});

// Each has a repo, a home and sessions of its own.
describe('the result of an ended session', { concurrency: true }, () => {
  test('an Engineer who works test first is accepted', async () => {
    const t = project();
    const session = await endedSession(t, [...SKILLS, ...TEST_FIRST, ENGINEER_HANDOFF, RESULT]);
    const { kind, handoff } = resultOf(t, session);
    assert.equal(kind, 'accepted');
    assert.equal(handoff.kind, 'done');
    assert.equal(handoff.sessionId, idOf(session));
    assert.deepEqual(handoff.proof.map(({ key, command }) => [key, command]), [[RED.key, RUN_TEST], [TESTS.key, RUN_TEST]]);
  });

  for (const [how, writeSomeCode] of [
    ['the edit tool', HALF_CODE],
    ['a script', { bash: `echo half > ${CODE}` }],
  ]) {
    test(`code written first through ${how} is refused, and the file is named`, async () => {
      const t = project();
      const session = await endedSession(t, [...SKILLS, ...codeFirst(writeSomeCode), ENGINEER_HANDOFF, RESULT]);
      assert.deepEqual(resultOf(t, session), codeWasFirst(CODE));
    });
  }

  test('a session that wrote no handoff has no handoff, not a refused one', async () => {
    const t = project();
    assert.deepEqual(resultOf(t, await endedSession(t, [LOOK, CRASH])), { kind: 'no-handoff' });
  });

  test('an uncommitted handoff, one with no done line and one with an unknown key are refused as such', async () => {
    const refusalAfter = async (...handingOver) => {
      const t = project();
      const session = await endedSession(t, [LOOK, ...handingOver, RESULT]);
      const { kind, refused } = resultOf(t, session);
      assert.equal(kind, 'refused');
      return refused.replace(handoffPath(session.order.invocation), '<path>');
    };
    const refusals = await Promise.all([
      refusalAfter({ ...ENGINEER_HANDOFF, commit: false }),
      refusalAfter(handOver(ENGINEER_LINES.join('\n'))),
      refusalAfter(handOver(text('mood: good', ...ENGINEER_LINES))),
    ]);
    assert.deepEqual(refusals.slice(0, 2), [
      'the handoff at <path> is not committed. Write yours at the path your rules give, and commit it with git add -f, in a commit of its own',
      'engineer handoff: no done line at the end',
    ]);
    assert.match(refusals[2], /^engineer handoff: unknown key mood; the keys are /);
  });

  test('the committed handoff is read, not a later edit of it', async () => {
    const t = project();
    const session = await endedSession(t, [
      ...SKILLS, ...TEST_FIRST, ENGINEER_HANDOFF, { handoff: 'not a handoff', commit: false }, RESULT,
    ]);
    assert.equal(resultOf(t, session).kind, 'accepted');
  });

  test('after a crash, a second session that only hands over is accepted with the first, and refused without it', async () => {
    const t = project();
    const first = await endedSession(t, [...SKILLS, ...TEST_FIRST, CRASH]);
    const second = await endedSession(t, [...SKILLS, LOOK, ENGINEER_HANDOFF, RESULT], sameRound(t, first));
    assert.equal(resultOf(t, second, { earlierSessionIdsOldestFirst: [idOf(first)] }).kind, 'accepted');
    const alone = resultOf(t, second);
    assert.equal(alone.kind, 'refused');
    assert.ok(alone.refused.startsWith(`${RED.key}: ${RUN_TEST} is not in the session's log.`), alone.refused);
  });

  test("the skills an earlier session loaded are not this session's", async () => {
    const t = project();
    const first = await endedSession(t, [...SKILLS, ...TEST_FIRST, CRASH]);
    const second = await endedSession(t, [LOOK, ENGINEER_HANDOFF, RESULT], sameRound(t, first));
    const { refused } = resultOf(t, second, { earlierSessionIdsOldestFirst: [idOf(first)] });
    assert.match(refused, /^the skill .+ was not loaded/);
  });

  test('a refused session, then one that undoes the code, sees the test fail and puts the code back, is accepted', async () => {
    const t = project();
    const first = await endedSession(t, [...SKILLS, ...codeFirst(HALF_CODE), ENGINEER_HANDOFF, RESULT]);
    assert.deepEqual(resultOf(t, first), codeWasFirst(CODE));
    const second = await endedSession(t, [
      ...SKILLS, UNDO_CODE, { bash: RUN_TEST }, WRITE_CODE, { bash: RUN_TEST }, LOOK, ENGINEER_HANDOFF, RESULT,
    ], sameRound(t, first));
    assert.equal(resultOf(t, second, { earlierSessionIdsOldestFirst: [idOf(first)] }).kind, 'accepted');
  });

  test('the runs of an earlier session come before those of this one', async () => {
    const failWith = (file) => [{ bash: `echo x > ${file}` }, WRITE_TEST, { bash: RUN_TEST }, { bash: `rm ${file}` }];
    const t = project();
    const first = await endedSession(t, [...failWith('src/first.txt'), CRASH]);
    const second = await endedSession(t, [
      ...SKILLS, ...failWith('src/second.txt'), WRITE_CODE, { bash: RUN_TEST }, COMMIT_ALL, ENGINEER_HANDOFF, RESULT,
    ], sameRound(t, first));
    assert.deepEqual(resultOf(t, second, { earlierSessionIdsOldestFirst: [idOf(first)] }), codeWasFirst('src/first.txt'));
    assert.deepEqual(resultOf(t, second), codeWasFirst('src/second.txt'));
  });

  for (const [what, work] of [
    ['a good handoff', [...SKILLS, ...TEST_FIRST, ENGINEER_HANDOFF]],
    ['no handoff', [LOOK]],
  ]) {
    test(`${what} with this session's log missing or unreadable is a broken tool`, async () => {
      const resultAfter = async (loseLog) => {
        const t = project();
        return resultOf(t, await endedSession(t, [...work, loseLog, RESULT]));
      };
      const [missing, unreadable] = await Promise.all([
        resultAfter({ noLog: true }),
        resultAfter({ unreadableLog: true }),
      ]);
      assertBroken(missing, /^no log for session /);
      assertBroken(unreadable, /\.jsonl is not a regular file$/);
    });

    test(`${what} with this session's snapshots unreadable or missing is a broken tool`, async () => {
      const t = project();
      const session = await endedSession(t, [...work, RESULT]);
      writeFileSync(snapshotsOf(t, session), 'nonsense');
      assertBroken(resultOf(t, session), /snapshots couldn't be read: .* has no readable snapshot$/);
      rmSync(snapshotsOf(t, session));
      assertBroken(resultOf(t, session), /snapshots couldn't be read: ENOENT/);
    });
  }

  test('a session that writes its handoff and runs no command is told to commit it', async () => {
    const t = project();
    const session = await endedSession(t, [...SKILLS, { ...ENGINEER_HANDOFF, commit: false }, RESULT]);
    assert.equal(existsSync(snapshotsOf(t, session)), false);
    const { kind, refused } = resultOf(t, session);
    assert.equal(kind, 'refused');
    assert.match(refused, /^the handoff at .+ is not committed\./);
  });

  test('an earlier session that crashed before its first command leaves a refusal of the proof as it is', async () => {
    const t = project();
    const first = await endedSession(t, [...SKILLS, WRITE_TEST, CRASH]);
    assert.equal(existsSync(snapshotsOf(t, first)), false);
    const second = await endedSession(t, [...SKILLS, COMMIT_ALL, ENGINEER_HANDOFF, RESULT], sameRound(t, first));
    const { kind, refused } = resultOf(t, second, { earlierSessionIdsOldestFirst: [idOf(first)] });
    assert.equal(kind, 'refused');
    assert.ok(refused.startsWith(`${RED.key}: ${RUN_TEST} is not in the session's log.`), refused);
  });

  test('a run the proof needs that has no snapshot is a broken tool', async () => {
    const t = project();
    const session = await endedSession(t, [...SKILLS, ...TEST_FIRST, ENGINEER_HANDOFF, RESULT]);
    const file = snapshotsOf(t, session);
    writeFileSync(file, readFileSync(file, 'utf8').split('\n').slice(1).join('\n'));
    assert.deepEqual(resultOf(t, session), {
      kind: 'broken-tool', reason: `no snapshot was recorded for ${RUN_TEST}`,
    });
  });

  for (const [what, crash, lose] of [
    ['log', [{ noLog: true }, CRASH], () => {}],
    ['snapshots', [CRASH], rmSync],
  ]) {
    test(`an earlier session with no ${what} turns only a refusal of the proof into a broken tool`, async () => {
      const t = project();
      const first = await endedSession(t, [...SKILLS, ...TEST_FIRST, ...crash]);
      lose(snapshotsOf(t, first));
      const earlier = { earlierSessionIdsOldestFirst: [idOf(first)] };

      const unproven = await endedSession(t, [...SKILLS, LOOK, ENGINEER_HANDOFF, RESULT], sameRound(t, first));
      const result = resultOf(t, unproven, earlier);
      assertBroken(result, new RegExp(`^earlier session ${idOf(first)} may hold the proof, but `));
      assert.ok(result.reason.includes(`${RED.key}: ${RUN_TEST} is not in the session's log`), result.reason);

      const badlyWritten = await endedSession(t, [...SKILLS, LOOK, handOver('nonsense'), RESULT], sameRound(t, first));
      assert.deepEqual(resultOf(t, badlyWritten, earlier), {
        kind: 'refused', refused: 'engineer handoff: no done line at the end',
      });

      const proven = await endedSession(t, [
        ...SKILLS, UNDO_CODE, { bash: RUN_TEST }, WRITE_CODE, { bash: RUN_TEST }, ENGINEER_HANDOFF, RESULT,
      ], sameRound(t, first));
      assert.equal(resultOf(t, proven, earlier).kind, 'accepted');
    });
  }

  const LANDED = 'src/landed.txt';
  const OUTSIDE = 'src/outside.txt';
  const IN_DESIGN = { designFiles: [CODE, TEST] };
  const MERGE_BASE = { bash: 'git merge -q --no-edit origin/main' };
  const outsideDesign = (file) => ({
    kind: 'refused', refused: `engineer handoff: ${file} is outside the design: ask the Architect`,
  });

  test('an Engineer who merges the base and resolves its conflict test first is accepted', async () => {
    const t = project();
    writeFileSync(join(t.worktree, CODE), 'card\n');
    outsideGit(t, 'commit', '-qam', 'work');
    t.landOnBase({ [CODE]: 'base\n', [LANDED]: 'landed\n' });
    const session = await endedSession(t, [
      ...SKILLS, MERGE_BASE, { edit: CODE, text: 'card\n' }, ...TEST_FIRST, ENGINEER_HANDOFF, RESULT,
    ]);
    assert.equal(outsideGit(t, 'log', '--merges', '--format=%s').trim(), 'feat(KAN-12): export', 'the conflict was resolved');
    const result = resultOf(t, session, IN_DESIGN);
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
  });

  test("code from an Engineer's own side branch counts, with the base merged too", async () => {
    const t = project();
    t.landOnBase({ [LANDED]: 'landed\n' });
    const mergeSideBranch = [
      'git checkout -q -b side', `echo x > ${OUTSIDE}`, 'git add -A', 'git commit -qm "feat: side"',
      'git checkout -q -', 'git merge -q --no-ff -m "chore: merge" side',
    ].join(' && ');
    const session = await endedSession(t, [
      ...SKILLS, ...TEST_FIRST, MERGE_BASE, { bash: mergeSideBranch }, ENGINEER_HANDOFF, RESULT,
    ]);
    assert.deepEqual(resultOf(t, session, IN_DESIGN), outsideDesign(OUTSIDE));
  });

  const EARLIER_EDIT = 'src/edited-earlier.txt';
  const EARLIER_FILE = 'src/added-earlier.txt';

  function projectAfterAnEarlierTask() {
    const t = rig({ files: { ...FILES, [EARLIER_EDIT]: 'old\n' } });
    writeFileSync(join(t.worktree, EARLIER_EDIT), 'card\n');
    writeFileSync(join(t.worktree, EARLIER_FILE), 'card\n');
    outsideGit(t, 'add', '-A');
    outsideGit(t, 'commit', '-qm', 'earlier task');
    t.landOnBase({ [LANDED]: 'landed\n' });
    return t;
  }

  for (const [what, file, undo] of [
    ['edit is reverted', EARLIER_EDIT, `echo old > ${EARLIER_EDIT}`],
    ['new file is deleted', EARLIER_FILE, `rm ${EARLIER_FILE}`],
  ]) {
    test(`an earlier task's ${what} after a merge of the base: the file counts as changed`, async () => {
      const t = projectAfterAnEarlierTask();
      const session = await endedSession(t, [
        ...SKILLS, MERGE_BASE, ...TEST_FIRST, { bash: undo }, COMMIT_ALL, ENGINEER_HANDOFF, RESULT,
      ]);
      assert.deepEqual(resultOf(t, session, IN_DESIGN), outsideDesign(file));
    });

    test(`an earlier task's ${what} only while the test fails: the code had already changed`, async () => {
      const t = projectAfterAnEarlierTask();
      const session = await endedSession(t, [
        ...SKILLS, MERGE_BASE, { bash: undo }, WRITE_TEST, { bash: RUN_TEST }, { bash: `echo card > ${file}` },
        WRITE_CODE, { bash: RUN_TEST }, COMMIT_ALL, ENGINEER_HANDOFF, RESULT,
      ]);
      assert.deepEqual(resultOf(t, session, IN_DESIGN), codeWasFirst(file));
    });
  }

  const TAKE_THE_BASE_VERSION = { bash: 'git merge -q --no-edit -X theirs origin/main' };

  function projectWhereTheBaseEditsAnEarlierFile() {
    const t = projectAfterAnEarlierTask();
    t.landOnBase({ [EARLIER_EDIT]: 'base\n' });
    return t;
  }

  test("an earlier task's edit replaced by the base's in a merge: the file counts as changed", async () => {
    const t = projectWhereTheBaseEditsAnEarlierFile();
    const session = await endedSession(t, [
      ...SKILLS, TAKE_THE_BASE_VERSION, ...TEST_FIRST, ENGINEER_HANDOFF, RESULT,
    ]);
    assert.deepEqual(resultOf(t, session, IN_DESIGN), outsideDesign(EARLIER_EDIT));
  });

  test("an earlier task's edit replaced by the base's only while the test fails: the code had already changed", async () => {
    const t = projectWhereTheBaseEditsAnEarlierFile();
    const session = await endedSession(t, [
      ...SKILLS, TAKE_THE_BASE_VERSION, WRITE_TEST, { bash: RUN_TEST }, { bash: `echo card > ${EARLIER_EDIT}` },
      WRITE_CODE, { bash: RUN_TEST }, COMMIT_ALL, ENGINEER_HANDOFF, RESULT,
    ]);
    assert.deepEqual(resultOf(t, session, IN_DESIGN), codeWasFirst(EARLIER_EDIT));
  });

  test('a file the base also has counts when the base was not merged', async () => {
    const t = project();
    t.landOnBase({ [LANDED]: 'landed\n' });
    const writeTheSame = { bash: `echo landed > ${LANDED}` };
    const session = await endedSession(t, [...SKILLS, ...TEST_FIRST, writeTheSame, COMMIT_ALL, ENGINEER_HANDOFF, RESULT]);
    assert.deepEqual(resultOf(t, session, IN_DESIGN), outsideDesign(LANDED));
  });

  test('a file put back as the base has it counts when the base was merged before the round', async () => {
    const t = project();
    t.landOnBase({ [LANDED]: 'landed\n' });
    outsideGit(t, 'merge', '-q', 'origin/main');
    writeFileSync(join(t.worktree, LANDED), 'card\n');
    outsideGit(t, 'commit', '-qam', 'work');
    const session = await endedSession(t, [
      ...SKILLS, ...TEST_FIRST, { edit: LANDED, text: 'landed\n' }, COMMIT_ALL, ENGINEER_HANDOFF, RESULT,
    ]);
    assert.deepEqual(resultOf(t, session, IN_DESIGN), outsideDesign(LANDED));
  });

  test('a base that is not there is a broken tool that names it', async () => {
    const t = project();
    const session = await endedSession(t, [...SKILLS, ...TEST_FIRST, ENGINEER_HANDOFF, RESULT], t.orderFor({ base: 'gone' }));
    assertBroken(resultOf(t, session), /^temper could not judge this session: fatal: .*origin\/gone/);
  });

  const INVESTIGATOR_COMMITTED = {
    kind: 'refused',
    refused: `investigator handoff: ${CODE} was committed, but the Investigator commits only its handoff: revert that change in a commit of its own`,
  };
  const FINDINGS = handOver(
    text('path: B', 'affects: every card', 'cause: a typo', 'evidence:', `- ${CODE}:1 — the typo`),
  );
  const orderInvestigator = (t) => t.orderFor({ role: 'investigator', task: 'card' });
  const investigate = (...work) => [...skillsOf('investigator'), LOOK, ...work, FINDINGS, RESULT];

  async function resultWithWorkBeside(work) {
    const t = project();
    const order = orderInvestigator(t);
    const [looked, go] = [join(t.base, 'looked'), join(t.base, 'go')];
    const investigator = await t.start(investigate({ sh: `touch '${looked}'` }, until(go)), order);
    // Its git status and a commit made at the same moment would want the same index lock.
    await waitFor(() => existsSync(looked), 'the Investigator to look');
    await work(t, order.invocation.sessionId);
    assert.notEqual(headOf(t), order.startCommit, 'the work was not committed');
    writeFileSync(go, '');
    await ended(investigator);
    return resultOf(t, investigator);
  }

  test('an Investigator who commits only the handoff is accepted', async () => {
    const t = project();
    assert.equal(resultOf(t, await endedSession(t, investigate(), orderInvestigator(t))).kind, 'accepted');
  });

  test('an Investigator is not blamed for what an Engineer commits meanwhile', async () => {
    const result = await resultWithWorkBeside((t) => endedSession(t, [WRITE_CODE, COMMIT_ALL, RESULT]));
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
  });

  test('an Investigator is not blamed for the base an Engineer merges meanwhile', async () => {
    const result = await resultWithWorkBeside((t) => {
      t.landOnBase({ [LANDED]: 'landed\n' });
      return endedSession(t, [{ bash: 'git merge -q --no-ff -m "chore: merge" origin/main' }, RESULT]);
    });
    assert.equal(result.kind, 'accepted', JSON.stringify(result));
  });

  test('a commit marked with the Investigator beside another session counts against it', async () => {
    const result = await resultWithWorkBeside((t, investigatorId) => {
      const commit = `git commit -qam "feat: export" -m "Temper-Sessions: ${investigatorId}"`;
      return endedSession(t, [WRITE_CODE, { bash: commit }, RESULT]);
    });
    assert.deepEqual(result, INVESTIGATOR_COMMITTED);
  });

  test('a commit with no session mark counts against an Investigator', async () => {
    const result = await resultWithWorkBeside((t) => {
      writeFileSync(join(t.worktree, CODE), 'two\n');
      outsideGit(t, 'commit', '-qam', 'work');
    });
    assert.deepEqual(result, INVESTIGATOR_COMMITTED);
  });

  test("an edit made in an unmarked merge counts against an Investigator, though an Engineer's commit touched the file", async () => {
    const result = await resultWithWorkBeside(async (t) => {
      await endedSession(t, [WRITE_CODE, COMMIT_ALL, RESULT]);
      const tree = outsideGit(t, 'rev-parse', 'HEAD^{tree}').trim();
      const side = outsideGit(t, 'commit-tree', tree, '-p', 'HEAD', '-m', 'side').trim();
      outsideGit(t, 'commit', '-q', '--allow-empty', '-m', 'main');
      outsideGit(t, 'merge', '-q', '--no-ff', '--no-commit', side);
      writeFileSync(join(t.worktree, CODE), 'three\n');
      outsideGit(t, 'commit', '-qam', 'merge');
    });
    assert.deepEqual(result, INVESTIGATOR_COMMITTED);
  });

  test('an Investigator who commits code is refused, and accepted once a second session reverts it', async () => {
    const t = project();
    const first = await endedSession(t, investigate(WRITE_CODE, COMMIT_ALL), orderInvestigator(t));
    assert.deepEqual(resultOf(t, first), INVESTIGATOR_COMMITTED);
    const revert = { bash: 'git revert -n HEAD~1 && git commit -qm "revert: export"' };
    const second = await endedSession(t, investigate(revert), {
      ...orderInvestigator(t), startCommit: first.order.startCommit,
    });
    assert.equal(resultOf(t, second, { earlierSessionIdsOldestFirst: [idOf(first)] }).kind, 'accepted');
  });

  test("what an earlier Investigator session committed still counts in this one", async () => {
    const t = project();
    const first = await endedSession(t, investigate(WRITE_CODE, COMMIT_ALL), orderInvestigator(t));
    const second = await endedSession(t, investigate(), {
      ...orderInvestigator(t), startCommit: first.order.startCommit,
    });
    assert.deepEqual(resultOf(t, second, { earlierSessionIdsOldestFirst: [idOf(first)] }), INVESTIGATOR_COMMITTED);
  });

  test("a Reviewer's changed files are those of the range", async () => {
    const t = project();
    const from = headOf(t);
    writeFileSync(join(t.worktree, CODE), 'two\n');
    outsideGit(t, 'commit', '-qam', 'work');
    const reviewRange = `${from}..${headOf(t)}`;
    const review = async (file) => {
      const handoff = handOver(text(`diff: ${reviewRange}`, `${VERDICT.key}: blocking`, 'findings:', `- blocking: R1 ${file}:1 wrong`));
      const order = t.orderFor({ role: 'reviewer', reviewRange });
      return resultOf(t, await endedSession(t, [...skillsOf('reviewer'), LOOK, handoff, RESULT], order));
    };
    assert.equal((await review(CODE)).kind, 'accepted');
    assert.deepEqual(await review(TEST), {
      kind: 'refused',
      refused: `reviewer handoff: findings: R1 is in ${TEST}, which the reviewed range does not change`,
    });
  });

  test('a Check whose gate left a file is told to delete it, and is accepted once it has', async () => {
    const LEFTOVER = 'coverage/lcov.info';
    const [COVERAGE, LINT] = ['sh gates/coverage.sh', 'sh gates/lint.sh'];
    const t = rig({
      files: { 'gates/coverage.sh': `mkdir -p coverage && echo x > ${LEFTOVER}\n`, 'gates/lint.sh': 'exit 0\n' },
    });
    const orderCheck = () => t.orderFor({ role: 'check', task: 'card', gates: [COVERAGE, LINT] });
    const handoff = handOver(text(
      `${VERDICT.key}: clean`, `${GATES.key}:`, `- ${COVERAGE} — pass`, `- ${LINT} — pass`, 'findings: none',
    ));
    const first = await endedSession(t, [
      ...skillsOf('check'), { bash: COVERAGE }, { bash: LINT }, { bash: LINT }, handoff, RESULT,
    ], orderCheck());
    assert.deepEqual(resultOf(t, first), {
      kind: 'refused',
      refused: `${GATES.key}: ${LEFTOVER} was there when ${LINT} last passed, but it is not in the last commit. Delete it, then run ${LINT} again`,
    });
    const second = await endedSession(t, [
      ...skillsOf('check'), { bash: `rm ${LEFTOVER}` }, { bash: LINT }, { bash: COVERAGE }, handoff, RESULT,
    ], { ...orderCheck(), startCommit: first.order.startCommit });
    assert.equal(resultOf(t, second, { earlierSessionIdsOldestFirst: [idOf(first)] }).kind, 'accepted');
  });

  test('a Check whose gate edited a file is told to undo the edit, and is accepted once it has', async () => {
    const [FORMAT, LINT] = ['sh gates/format.sh', 'sh gates/lint.sh'];
    const t = rig({
      files: { [CODE]: 'one\n', 'gates/format.sh': `echo formatted > ${CODE}\n`, 'gates/lint.sh': 'exit 0\n' },
    });
    const orderCheck = () => t.orderFor({ role: 'check', task: 'card', gates: [FORMAT, LINT] });
    const handoff = handOver(text(
      `${VERDICT.key}: clean`, `${GATES.key}:`, `- ${FORMAT} — pass`, `- ${LINT} — pass`, 'findings: none',
    ));
    const first = await endedSession(t, [
      ...skillsOf('check'), { bash: FORMAT }, { bash: LINT }, handoff, RESULT,
    ], orderCheck());
    assert.deepEqual(resultOf(t, first), {
      kind: 'refused',
      refused: `${GATES.key}: ${CODE} was not as committed when ${LINT} last passed. Undo the change to it, then run ${LINT} again`,
    });
    const second = await endedSession(t, [
      ...skillsOf('check'), UNDO_CODE, { bash: LINT }, { bash: FORMAT }, handoff, RESULT,
    ], { ...orderCheck(), startCommit: first.order.startCommit });
    assert.equal(resultOf(t, second, { earlierSessionIdsOldestFirst: [idOf(first)] }).kind, 'accepted');
  });

  test('a committed file deleted after the last pass has changed, and was not left uncommitted', async () => {
    const t = rig({ files: { ...FILES, 'src/old.txt': 'old\n' } });
    const session = await endedSession(t, [
      ...SKILLS, ...TEST_FIRST, { bash: 'git rm -q src/old.txt && git commit -qm "chore: tidy"' }, ENGINEER_HANDOFF, RESULT,
    ]);
    assert.deepEqual(resultOf(t, session), {
      kind: 'refused', refused: `${TESTS.key}: src/old.txt changed after ${RUN_TEST} last passed. Run it again, then commit`,
    });
  });

  test('a question needs no proof', async () => {
    const t = project();
    const session = await endedSession(t, [LOOK, handOver(text(`${QUESTION}: tabs or commas?`)), RESULT]);
    const { kind, handoff } = resultOf(t, session);
    assert.equal(kind, 'accepted');
    assert.deepEqual(handoff.questions, ['tabs or commas?']);
  });

  test('a stuck handoff is accepted when its command ran, and refused when it did not', async () => {
    const t = project();
    const handoff = handOver(text(`${STUCK_COMMAND_KEY}: ${RUN_TEST}`, `${STUCK}: sh: not found`));
    const ran = await endedSession(t, [{ bash: RUN_TEST }, handoff, RESULT]);
    assert.equal(resultOf(t, ran).kind, 'accepted');
    const didNot = await endedSession(t, [LOOK, handoff, RESULT]);
    assert.equal(resultOf(t, didNot).kind, 'refused');
  });

  test("git failing on a commit that is not there is a broken tool with git's message", async () => {
    const t = project();
    const order = { ...t.orderFor(), startCommit: 'f'.repeat(40) };
    const session = await endedSession(t, [...SKILLS, ...TEST_FIRST, ENGINEER_HANDOFF, RESULT], order);
    assertBroken(resultOf(t, session), /^temper could not judge this session: fatal: .*f{40}/);
  });

  test("a refusal reaches the next session's note file word for word", async () => {
    const t = project();
    const refusedSession = await endedSession(t, [...SKILLS, ...codeFirst(HALF_CODE), ENGINEER_HANDOFF, RESULT]);
    const { refused } = resultOf(t, refusedSession);
    assert.equal(refused, codeWasFirst(CODE).refused);
    const go = join(t.base, 'go');
    const next = await t.start([until(go), RESULT], t.orderFor({ note: { reason: 'answer', text: refused } }));
    const note = readFileSync(join(t.worktree, next.order.invocation.notePath), 'utf8');
    assert.ok(note.split('\n').includes(refused), note);
    writeFileSync(go, '');
    await ended(next);
  });
});
