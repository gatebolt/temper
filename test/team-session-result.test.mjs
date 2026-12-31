import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { committedFile } from '../lib/team/card-branch.ts';
import { handoffPathFor, sourceCopiesDir } from '../lib/team/core/card-files.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { qaLines } from '../lib/team/core/qa-lines.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { screenshotsOf } from '../lib/team/core/roles/qa.ts';
import { repoFileOf, sourcesIn } from '../lib/team/core/sources.ts';
import { ROLES } from '../lib/team/core/types.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { isUnaccepted, readSessionResult, whyTryAgain } from '../lib/team/session-result.ts';
import { fakeBin } from './helpers/fake-bin.mjs';
import { startLines } from './helpers/handoff-text.ts';
import { hermeticGit } from './helpers/hermetic.mjs';
import { closeRoleRigs, ended, HANG, NOTE, openRoleRigs, RESULT, rig } from './helpers/role-rig.mjs';
import { tempDir } from './helpers/temp-dir.ts';
import { waitFor } from './helpers/wait-for.mjs';

const TEST = 'test/export.sh';
const CODE = 'lib/export.sh';
const RUN_TEST = `sh ${TEST}`;
const FILES = {
  '.gitignore': '.scratch/\n',
  'README.md': '# fixture\n',
  'gates/cover.sh': 'mkdir -p coverage && date > coverage/report.txt\n',
  'gates/lint.sh': 'true\n',
};
const GATES = ['sh gates/cover.sh', 'sh gates/lint.sh'];

const write = (file, text) => `mkdir -p "$(dirname '${file}')" && echo '${text}' > '${file}'`;
const WRITE_TEST = write(TEST, `. ./${CODE} && to_csv`);
const WRITE_CODE = write(CODE, 'to_csv() { echo a,b; }');
// On macOS the first run of each card hook takes a quarter of a second, so only one test commits through them.
const COMMIT = "git -c core.hooksPath=/dev/null commit -qm 'feat: export a csv'";
const COMMIT_ALL = `git add -A && ${COMMIT}`;
const COMMIT_THROUGH_HOOKS = "git add -A && git commit -qm 'feat: export a csv'";

const edit = (command) => ({ sh: command });
const bash = (command) => ({ bash: command });
const loadSkills = (role) => ROLE_SPECS[role].skills.map((skill) => ({ skill }));

const handoffText = (role, keys) => [...startLines(role, { about: 'task 1, round 1' }), ...keys, 'done'].join('\n');
const engineerHandoff = handoffText('engineer', [
  'commit: 4f1c2ab',
  'test-failed-before-code:', `- ${RUN_TEST} — to_csv is not there`,
  'test-passed-after-code:', `- ${RUN_TEST} — a,b`,
]);
const checkHandoff = handoffText('check', [
  'verdict: clean', 'gates:', ...GATES.map((gate) => `- ${gate} — passed`), 'findings: none',
]);
const question = [
  ...startLines('engineer', { to: 'architect', about: 'task 1, round 1' }),
  'question:', '- Quote every field, or only those with a comma? I would quote those with a comma.', 'done',
].join('\n');

const CONFLICT = {
  from: 'watcher', to: 'engineer', about: { role: null, task: 1, round: 1 }, reason: 'conflict', files: [CODE],
};

const writeHandoff = ({ invocation }, text) => {
  const file = handoffPathFor(invocation);
  return edit(`mkdir -p "$(dirname '${file}')" && cat > '${file}' <<'EOF'\n${text}\nEOF`);
};
const commitHandoff = ({ invocation }) =>
  bash(`git add -f '${handoffPathFor(invocation)}' && ${COMMIT}`);
const handOver = (order, text) => [writeHandoff(order, text), commitHandoff(order)];

const TEST_FIRST = [edit(WRITE_TEST), bash(RUN_TEST), edit(WRITE_CODE), bash(RUN_TEST), bash(COMMIT_ALL)];
const engineerWork = (order, work = TEST_FIRST) => [
  ...loadSkills('engineer'), ...work, ...handOver(order, engineerHandoff),
];

const git = (t, ...args) => hermeticGit(['-C', t.worktree, ...args]).trim();
const startCommitOf = (t) => git(t, 'rev-parse', 'HEAD');

function commitFile(t, file, text = 'new\n') {
  mkdirSync(dirname(join(t.worktree, file)), { recursive: true });
  writeFileSync(join(t.worktree, file), text);
  hermeticGit(['-C', t.worktree, 'add', file]);
  hermeticGit(['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-C', t.worktree, 'commit', '-qm', 'one file']);
  return startCommitOf(t);
}

// The clone, which has main checked out, holds the worktree.
const commitToMain = (t, file, text) => commitFile({ worktree: join(t.worktree, '..', '..', '..') }, file, text);

function roundOf(startCommit, facts = {}) {
  return {
    startCommit, base: { atStart: startCommit, now: startCommit }, byOthers: [], reviewed: null, earlierSessionIds: [],
    criteria: ['C1'], designFiles: null, testFiles: [TEST], mustChangeDocs: false, isAfterCodeFinding: false,
    ...facts,
  };
}

function reviewedIn({ invocation: { reviewRange } }) {
  if (reviewRange === null) return null;
  const [from, to] = reviewRange.split('..');
  return { from, to, base: { atStart: from, now: from } };
}

async function resultOf(t, order, actions, facts) {
  const round = roundOf(startCommitOf(t), { reviewed: reviewedIn(order), ...facts });
  const end = await ended(await t.start([...actions, RESULT], order));
  return readSessionResult(t.options, order, end, round);
}

async function engineerResult(work, facts) {
  const t = rig({ files: FILES });
  const order = t.orderFor();
  return resultOf(t, order, engineerWork(order, work), facts);
}

function assertAccepted(result, role = 'engineer') {
  assert.equal(result.kind, 'accepted', JSON.stringify(result));
  assert.equal(result.handoff.role, role);
}

const snapshotsOf = (t, { invocation }) => roleSessionFiles(t.options, invocation.sessionId).snapshots;
const NO_TREE = 'e'.repeat(40);
const TWO_LINE_SECRET = 'BEGIN KEY\nhunter2';
function loseTrees(file, { onlyFirst = false, tree = NO_TREE } = {}) {
  const pattern = onlyFirst ? /"tree":"\w+"/ : /"tree":"\w+"/g;
  writeFileSync(file, readFileSync(file, 'utf8').replace(pattern, `"tree":${JSON.stringify(tree)}`));
}

before(openRoleRigs);
after(closeRoleRigs);

// Each test has a repo, a home and sessions of its own.
describe('the result of an ended role session', { concurrency: 4 }, () => {
  test('an Engineer who wrote the test first is accepted, with the handoff', async () => {
    const result = await engineerResult();
    assertAccepted(result);
    assert.deepEqual(result.handoff.proof.map(({ command, mustExit }) => [command, mustExit]),
      [[RUN_TEST, 'fail'], [RUN_TEST, 'pass']]);
  });

  test('an Engineer who edits through scripts and commits between two commands is accepted', async () => {
    assertAccepted(await engineerResult([
      bash(WRITE_TEST), bash(COMMIT_THROUGH_HOOKS), bash(RUN_TEST),
      bash(WRITE_CODE), bash(COMMIT_THROUGH_HOOKS), bash(RUN_TEST),
    ]));
  });

  test('a worktree reached through a link is the folder the log names', async () => {
    const t = rig({ files: FILES });
    const link = join(t.base, 'link');
    symlinkSync(t.worktree, link);
    const order = { ...t.orderFor(), worktree: link };
    assertAccepted(await resultOf(t, order, engineerWork(order)));
  });

  for (const [what, work, refused] of [
    ['code written before the test failed',
      [edit(write(CODE, 'to_csv() { false; }')), ...TEST_FIRST],
      `test-failed-before-code: ${CODE} had already changed when ${RUN_TEST} failed: undo the code, run the test so that it fails, then put the code back`],
    ['a code change through a script before the test failed',
      [bash(write(CODE, 'to_csv() { false; }')), ...TEST_FIRST],
      `test-failed-before-code: ${CODE} had already changed when ${RUN_TEST} failed: undo the code, run the test so that it fails, then put the code back`],
    ['a change after the last pass, in a file with a space and é in its name',
      [...TEST_FIRST, edit(write('lib/résumé data.sh', 'true')), bash(COMMIT_ALL)],
      `test-passed-after-code: lib/résumé data.sh is not the same in the commit as when ${RUN_TEST} ran: commit your work or undo that change, then run ${RUN_TEST} again`],
    ['a tracked file deleted after the last pass',
      [...TEST_FIRST, bash(`git rm -q README.md && ${COMMIT}`)],
      `test-passed-after-code: README.md is not the same in the commit as when ${RUN_TEST} ran: commit your work or undo that change, then run ${RUN_TEST} again`],
    ['a test whose result a pipe hides',
      [edit(WRITE_TEST), bash(`${RUN_TEST} | tail -3`), edit(WRITE_CODE), bash(`${RUN_TEST} | tail -3`)],
      `test-failed-before-code: you ran "${RUN_TEST} | tail -3", which does not show the result of ${RUN_TEST}: run exactly ${RUN_TEST} in a call of its own, with your code undone if you wrote any`],
    ['a test that ran only in the background',
      [edit(WRITE_TEST), { background: RUN_TEST }],
      `test-failed-before-code: ${RUN_TEST} ran in the background, so its result was not recorded: run it in the foreground, with a timeout long enough for it to finish (at most 1200000)`],
    ['a file left uncommitted',
      [edit(WRITE_TEST), bash(RUN_TEST), edit(WRITE_CODE), edit(write('notes.txt', 'x')), bash(RUN_TEST),
        bash(`git add lib test && ${COMMIT}`)],
      `test-passed-after-code: notes.txt was there when ${RUN_TEST} passed, but it is not in the commit: commit it or delete it, then run ${RUN_TEST} again`],
  ]) {
    test(`${what} is refused`, async () => {
      assert.deepEqual(await engineerResult(work), { kind: 'refused', refused });
    });
  }

  for (const [what, note, kind] of [
    ['a fix round', CONFLICT, 'accepted'],
    ['a first build', null, 'refused'],
  ]) {
    test(`on ${what}, a test that already failed before the code is ${kind}`, async () => {
      const t = rig({ files: { ...FILES, [TEST]: `. ./${CODE} && to_csv\n` } });
      const order = t.orderFor({ note });
      const work = [bash(RUN_TEST), edit(WRITE_CODE), bash(RUN_TEST), bash(COMMIT_ALL)];
      const result = await resultOf(t, order, engineerWork(order, work));
      assert.equal(result.kind, kind, JSON.stringify(result));
    });
  }

  test('on a fix round, a run that failed because the test was not there yet is refused', async () => {
    const t = rig({ files: FILES });
    const order = t.orderFor({ note: CONFLICT });
    const work = [bash(RUN_TEST), edit(WRITE_CODE), edit(WRITE_TEST), bash(RUN_TEST), bash(COMMIT_ALL)];
    assert.deepEqual(await resultOf(t, order, engineerWork(order, work)), {
      kind: 'refused',
      refused: `test-failed-before-code: ${TEST} had not changed when ${RUN_TEST} failed: write the test, run it with the code undone so that it fails, then put the code back`,
    });
  });

  test('a skill that was not loaded is refused', async () => {
    const t = rig({ files: FILES });
    const order = t.orderFor();
    const actions = engineerWork(order).filter(({ skill }) => skill !== 'temper:stack-skills');
    assert.deepEqual(await resultOf(t, order, actions), {
      kind: 'refused',
      refused: 'the skill temper:stack-skills was not loaded: load it, check your work against it, then hand over again',
    });
  });

  test('a gate that leaves an untracked file behind does not spoil the gate after it', async () => {
    const t = rig({ files: FILES });
    const order = t.orderFor({ role: 'check', gates: GATES });
    assertAccepted(await resultOf(t, order, [
      ...loadSkills('check'), ...GATES.map(bash), ...handOver(order, checkHandoff),
    ]), 'check');
  });

  for (const [what, gate, calls] of [
    ['a gate that moved to its folder itself', 'cd gates && sh lint.sh', [bash('cd gates && sh lint.sh')]],
    ['a gate after a call of the same message that moved to its folder', 'cd gates && sh lint.sh',
      [{ bashes: ['cd gates', 'sh lint.sh'] }]],
    ['a gate after a call that left the worktree and was put back', 'sh gates/lint.sh',
      [{ bashes: ['cd /', 'sh gates/lint.sh'] }]],
  ]) {
    test(`${what} ran in the folder it started in`, async () => {
      const t = rig({ files: FILES });
      const order = t.orderFor({ role: 'check', gates: [gate] });
      const text = handoffText('check', ['verdict: clean', 'gates:', `- ${gate} — passed`, 'findings: none']);
      const backToTheTop = bash(`cd '${t.worktree}'`);
      assertAccepted(await resultOf(t, order, [
        ...loadSkills('check'), ...calls, backToTheTop, ...handOver(order, text),
      ]), 'check');
    });
  }

  test("a tracked file deleted after a Check's gates ran is refused", async () => {
    const t = rig({ files: FILES });
    const order = t.orderFor({ role: 'check', gates: GATES });
    const deleteTracked = bash(`git rm -q README.md && ${COMMIT}`);
    assert.deepEqual(await resultOf(t, order, [
      ...loadSkills('check'), ...GATES.map(bash), deleteTracked, ...handOver(order, checkHandoff),
    ]), {
      kind: 'refused',
      refused: 'check handoff: the Check commits nothing outside .scratch/: undo your changes to README.md with a new commit, such as git revert <commit>, and never rewrite commits, as they may be on GitHub already',
    });
  });

  test('a secret in a logged command is redacted in the refusal', async () => {
    const t = rig({ files: FILES });
    t.secrets.push('hunter2');
    const order = t.orderFor();
    const run = bash(`KEY=hunter2 ${RUN_TEST} | tail -3`);
    const result = await resultOf(t, order, engineerWork(order, [edit(WRITE_TEST), run, edit(WRITE_CODE), run]));
    assert.deepEqual(result, {
      kind: 'refused',
      refused: `test-failed-before-code: you ran "KEY=*** ${RUN_TEST} | tail -3", which does not show the result of ${RUN_TEST}: run exactly ${RUN_TEST} in a call of its own, with your code undone if you wrote any`,
    });
  });

  test('a secret that lies across the cut of a long logged command is redacted first', async () => {
    const t = rig({ files: FILES });
    t.secrets.push('hunter2');
    const order = t.orderFor();
    const upToSecret = `: ${'x'.repeat(195)}`;
    const run = bash(`${upToSecret}hunter2${'x'.repeat(2_000)}; ${RUN_TEST} | tail -3`);
    const { refused } = await resultOf(t, order, engineerWork(order, [edit(WRITE_TEST), run, edit(WRITE_CODE), run]));
    assert.ok(refused.includes(`you ran "${upToSecret}*** … cut to fit … x`), refused);
    assert.ok(refused.includes(`x; ${RUN_TEST} | tail -3", which does not show`), refused);
  });

  test('a note the role committed changes nothing', async () => {
    const t = rig({ files: FILES });
    const order = t.orderFor({ note: NOTE });
    const commitNote = bash(`git add -f '${order.invocation.notePath}' && ${COMMIT}`);
    assertAccepted(await resultOf(t, order, engineerWork(order, [commitNote, ...TEST_FIRST])));
    assert.equal(git(t, 'status', '--porcelain'), '');
  });
});

describe('why a role is tried again', { concurrency: 4 }, () => {
  const resultAfter = async (actionsFor) => {
    const t = rig({ files: FILES });
    t.secrets.push('hunter2');
    const order = t.orderFor();
    return resultOf(t, order, actionsFor(order));
  };

  test('a refused report gives the refusal, with a secret in it redacted', async () => {
    const run = bash(`KEY=hunter2 ${RUN_TEST} | tail -3`);
    const work = [edit(WRITE_TEST), run, edit(WRITE_CODE), run];
    assert.equal(whyTryAgain(await resultAfter((order) => engineerWork(order, work))),
      `test-failed-before-code: you ran "KEY=*** ${RUN_TEST} | tail -3", which does not show the result of ${RUN_TEST}: run exactly ${RUN_TEST} in a call of its own, with your code undone if you wrote any`);
  });

  test('a missing report says that there was none', async () => {
    assert.equal(whyTryAgain(await resultAfter(() => TEST_FIRST)), 'it ended without writing a report');
  });

  for (const [what, actionsFor] of [
    ['an accepted report', engineerWork],
    ['a crash', () => [{ exit: 3 }]],
    ['a broken tool', (order) => [...engineerWork(order), { transcript: null }]],
  ]) {
    test(`${what} gives no reason to try again`, async () => {
      assert.equal(isUnaccepted(await resultAfter(actionsFor)), false);
    });
  }
});

describe('the handoff that counts is the committed one', { concurrency: 4 }, () => {
  const resultAfter = async (actionsFor) => {
    const t = rig({ files: FILES });
    const order = t.orderFor();
    return { order, result: await resultOf(t, order, actionsFor(order)) };
  };
  const deleteHandoff = ({ invocation }) => `rm '${handoffPathFor(invocation)}'`;

  test('none at all is no handoff', async () => {
    assert.deepEqual((await resultAfter(() => TEST_FIRST)).result, { kind: 'no-handoff' });
  });

  test('one written and not committed is refused as that', async () => {
    const { order, result } = await resultAfter((o) => [...TEST_FIRST, writeHandoff(o, engineerHandoff)]);
    assert.deepEqual(result, {
      kind: 'refused',
      refused: `the handoff at ${handoffPathFor(order.invocation)} is not committed: commit it with git add -f`,
    });
  });

  test('one without its done line is refused', async () => {
    const { result } = await resultAfter((o) => handOver(o, engineerHandoff.replace(/\ndone$/, '')));
    assert.equal(result.kind, 'refused');
    assert.match(result.refused, /^engineer handoff: .*done/);
  });

  test('one that asks a question is accepted with no commands and no skills', async () => {
    const { result } = await resultAfter((o) => handOver(o, question));
    assertAccepted(result);
    assert.equal(result.handoff.kind, 'question');
  });

  test('one changed after it was committed counts as it was committed', async () => {
    const { result } = await resultAfter((o) => [...engineerWork(o), writeHandoff(o, 'half a handoff')]);
    assertAccepted(result);
  });

  test('one deleted after it was committed still counts, until the deletion is committed', async () => {
    assertAccepted((await resultAfter((o) => [...engineerWork(o), edit(deleteHandoff(o))])).result);
    const { result } = await resultAfter((o) => [
      ...engineerWork(o), bash(`${deleteHandoff(o)} && git add -u && ${COMMIT}`),
    ]);
    assert.deepEqual(result, { kind: 'no-handoff' });
  });
});

describe('what temper itself can not tell is a broken tool', { concurrency: 4 }, () => {
  for (const [what, lastAction, reasonFor] of [
    ['no log', { transcript: null }, (_t, { invocation }) => `no log for session ${invocation.sessionId}`],
    ['a log with no readable line', { transcript: '{"type":"assis' }, () => "the session's log has no readable line"],
    ['a worktree whose git is broken', edit('echo broken > .git'),
      (t) => `fatal: invalid gitfile format: ${join(t.worktree, '.git')}`],
  ]) {
    test(what, async () => {
      const t = rig({ files: FILES });
      const order = t.orderFor();
      const result = await resultOf(t, order, [...engineerWork(order), lastAction]);
      assert.deepEqual(result, { kind: 'broken-tool', reason: reasonFor(t, order) });
    });
  }

  test('a hook that did not run', async () => {
    const withoutHook = TEST_FIRST.map((action) => (action.bash ? { withoutHook: action.bash } : action));
    assert.deepEqual(await engineerResult(withoutHook), {
      kind: 'broken-tool', reason: `nothing was saved about the files when ${RUN_TEST} ran: the snapshot hook failed or did not run`,
    });
  });

  test("a hook that git failed, with git's error and not its warning, and a secret in it redacted", async () => {
    const t = rig({ files: FILES });
    t.secrets.push('hunter2');
    const order = t.orderFor();
    const result = await resultOf(t, order, engineerWork(order, [
      bash("git config core.autocrlf input && printf 'a\\r\\n' > a.txt && git -c core.hooksPath=/dev/null init -q hunter2"),
      edit(WRITE_TEST), bash(RUN_TEST), edit(WRITE_CODE), bash(RUN_TEST), bash(`git add lib test && ${COMMIT}`),
    ]));
    assert.deepEqual(result, {
      kind: 'broken-tool',
      reason: `nothing was saved about the files when ${RUN_TEST} ran: error: '***/' does not have a commit checked out`,
    });
  });

  test('a start commit that does not exist', async () => {
    const result = await engineerResult(TEST_FIRST, { startCommit: NO_TREE });
    assert.deepEqual(result, { kind: 'broken-tool', reason: `fatal: bad object ${NO_TREE}` });
  });

  test('a review range that does not exist', async () => {
    const t = rig({ files: FILES });
    const reviewRange = `${NO_TREE}..${startCommitOf(t)}`;
    const order = t.orderFor({ role: 'reviewer', reviewRange });
    const text = handoffText('reviewer', [`diff: ${reviewRange}`, 'verdict: clean', 'findings: none']);
    const result = await resultOf(t, order, [...loadSkills('reviewer'), ...handOver(order, text)]);
    assert.deepEqual(result, { kind: 'broken-tool', reason: `fatal: bad object ${NO_TREE}` });
  });

  test('a saved state git no longer has, unless no listed command needs it', async () => {
    const t = rig({ files: FILES });
    const order = t.orderFor();
    const round = roundOf(startCommitOf(t));
    const end = await ended(await t.start([bash('ls'), ...engineerWork(order), RESULT], order));
    const file = snapshotsOf(t, order);
    loseTrees(file, { onlyFirst: true });
    assertAccepted(readSessionResult(t.options, order, end, round));
    loseTrees(file);
    assert.deepEqual(readSessionResult(t.options, order, end, round), {
      kind: 'broken-tool', reason: `fatal: bad object ${NO_TREE}`,
    });
  });

  test('a reason that quotes a secret of two lines gives neither line', async () => {
    const t = rig({ files: FILES });
    t.secrets.push(TWO_LINE_SECRET);
    const order = t.orderFor();
    const result = await resultOf(t, order, engineerWork(order), { startCommit: TWO_LINE_SECRET });
    assert.deepEqual(result, { kind: 'broken-tool', reason: "fatal: bad revision '***'" });
  });

  test('a damaged record of the files, with a secret in it redacted', async () => {
    const t = rig({ files: FILES });
    t.secrets.push('hunter2');
    const order = t.orderFor();
    const damage = edit(`echo hunter2 >> '${snapshotsOf(t, order)}'`);
    assert.deepEqual(await resultOf(t, order, [...engineerWork(order), damage]), {
      kind: 'broken-tool', reason: `${snapshotsOf(t, order)} has a line that is not a snapshot: ***`,
    });
  });
});

describe('the record of the files is read only for proof', { concurrency: 4 }, () => {
  const stuck = handoffText('engineer', [`command: ${RUN_TEST}`, 'stuck: to_csv is not there']);
  for (const [what, text] of [['a question', question], ['a stuck handoff', stuck]]) {
    test(`${what} is accepted when that record is damaged`, async () => {
      const t = rig({ files: FILES });
      const order = t.orderFor();
      const damage = edit(`echo damaged >> '${snapshotsOf(t, order)}'`);
      assertAccepted(await resultOf(t, order, [bash(RUN_TEST), ...handOver(order, text), damage]));
    });
  }
});

describe('a session that did not end well has died, whatever it handed over', { concurrency: 4 }, () => {
  const handedOver = (t, { invocation }) =>
    committedFile(t.worktree, 'HEAD', handoffPathFor(invocation)) !== null;
  const endAfter = async (lastActions, stop = false) => {
    const t = rig({ files: FILES });
    const order = t.orderFor();
    const round = roundOf(startCommitOf(t));
    const session = await t.start([...engineerWork(order), ...lastActions], order);
    if (stop) {
      await waitFor(() => handedOver(t, order), 'the handoff');
      await session.stop();
    }
    return { t, order, round, end: await ended(session) };
  };
  const died = ({ t, order, round, end }, isCrash) =>
    assert.deepEqual(readSessionResult(t.options, order, end, round), { kind: 'died', isCrash });

  for (const [what, lastActions] of [
    ['a crash after its final report', [RESULT, { exit: 3 }]],
    ['a crash with no log', [{ transcript: null }, { exit: 3 }]],
    ['an error report', [{ errorResult: {} }]],
    ['no final report', []],
    ['a signal', [RESULT, edit('kill -9 $PPID')]],
  ]) {
    test(what, async () => died(await endAfter(lastActions), true));
  }

  test('a stop by temper', async () => died(await endAfter([RESULT, HANG], true), false));

  test('a model that does not exist', async () =>
    died(await endAfter([{ apiError: 'model_not_found', resultEvent: { is_error: true } }]), false));

  test('an outage is told apart, whatever it handed over', async () => {
    const { t, order, round, end } = await endAfter([{ apiError: 'overloaded', resultEvent: { is_error: true } }]);
    assert.deepEqual(readSessionResult(t.options, order, end, round), { kind: 'unavailable', why: { kind: 'outage' } });
  });

  test('a stop by temper that the process answered with exit 0', async () => {
    const session = await endAfter([RESULT]);
    assert.deepEqual(session.end.exit, { code: 0, signal: null });
    died({ ...session, end: { ...session.end, stoppedByWatcher: true } }, false);
  });
});

describe('an Engineer who merged main', { concurrency: 4 }, () => {
  const MERGE = bash('git -c core.hooksPath=/dev/null merge -q --no-edit main');

  function resultWithMain(work) {
    const t = rig({ files: FILES });
    const atStart = startCommitOf(t);
    const now = commitToMain(t, 'lib/from-main.sh');
    const order = t.orderFor();
    return resultOf(t, order, engineerWork(order, work), { base: { atStart, now }, designFiles: [CODE, TEST] });
  }

  test('may do so before the test that must fail first', async () => {
    assertAccepted(await resultWithMain([MERGE, ...TEST_FIRST]));
  });

  test('is refused for its own code before that test', async () => {
    const { kind, refused } = await resultWithMain([MERGE, edit(WRITE_TEST), edit(WRITE_CODE), bash(RUN_TEST), bash(COMMIT_ALL)]);
    assert.equal(kind, 'refused');
    assert.doesNotMatch(refused, /from-main/);
  });

  test('is refused for its own file outside the design', async () => {
    const outside = edit(write('lib/other.sh', 'true'));
    assert.deepEqual(await resultWithMain([MERGE, outside, ...TEST_FIRST]), {
      kind: 'refused', refused: 'engineer handoff: lib/other.sh is outside the design: ask the Architect',
    });
  });

  test('is refused when it did so after the tests passed, as they did not run on what it hands over', async () => {
    const { kind, refused } = await resultWithMain([...TEST_FIRST, MERGE]);
    assert.equal(kind, 'refused');
    assert.match(refused, /from-main/);
  });
});

describe('an Engineer who merged main, in a file that the card had changed before', { concurrency: 2 }, () => {
  const SHARED = 'lib/shared.sh';
  const shared = (first, last) => `${first}\n${'same\n'.repeat(8)}${last}\n`;
  const MERGE_AND_SOLVE = bash(`git -c core.hooksPath=/dev/null merge -q --no-edit main || {
    printf '%s' '${shared('both', 'main')}' > ${SHARED} && git add ${SHARED} && git -c core.hooksPath=/dev/null commit -q --no-edit
  }`);

  function resultWith({ byCard, byBase }, work) {
    const t = rig({ files: FILES });
    const atStart = commitToMain(t, SHARED, shared('old', 'old'));
    git(t, 'merge', '-q', '--ff-only', 'main');
    commitFile(t, SHARED, byCard);
    const now = commitToMain(t, SHARED, byBase);
    const order = t.orderFor();
    return resultOf(t, order, engineerWork(order, work), { base: { atStart, now }, designFiles: [CODE, TEST, SHARED] });
  }

  const clean = { byCard: shared('card', 'old'), byBase: shared('old', 'main') };

  test('is not told to undo that file', async () => {
    assertAccepted(await resultWith(clean, [MERGE_AND_SOLVE, ...TEST_FIRST]));
  });

  test('is refused for the code that it put into the merge itself', async () => {
    const amended = bash('git add -A && git -c core.hooksPath=/dev/null commit -q --amend --no-edit');
    const { kind, refused } = await resultWith(clean, [
      MERGE_AND_SOLVE, edit(WRITE_CODE), amended,
      edit(write(TEST, 'false')), bash(RUN_TEST), edit(WRITE_TEST), bash(RUN_TEST), bash(COMMIT_ALL),
    ]);
    assert.equal(kind, 'refused');
    assert.match(refused, /: lib\/export\.sh had already changed when/);
  });

  test('is not told to undo it either when it solved a conflict in it', async () => {
    const inConflict = { byCard: shared('card', 'old'), byBase: shared('main', 'main') };
    assertAccepted(await resultWith(inConflict, [MERGE_AND_SOLVE, ...TEST_FIRST]));
  });
});

test("a Check that merges main and takes main's version of the card's code is refused, naming the file", async () => {
  const t = rig({ files: FILES });
  const atStart = startCommitOf(t);
  commitFile(t, CODE, 'the work of the card\n');
  const now = commitToMain(t, CODE, 'the work of main\n');
  const order = t.orderFor({ role: 'check', gates: GATES });
  const takeMain = bash('git -c core.hooksPath=/dev/null merge -q --no-edit -X theirs main');
  const actions = [...loadSkills('check'), takeMain, ...GATES.map(bash), ...handOver(order, checkHandoff)];
  const { kind, refused } = await resultOf(t, order, actions, { base: { atStart, now } });
  assert.equal(kind, 'refused');
  assert.match(refused, new RegExp(`the Check commits nothing outside \\.scratch/: undo your changes to ${CODE} `));
});

describe('a role that goes on after others committed', { concurrency: 2 }, () => {
  test('is not told to undo what they committed, but still what it committed itself', async () => {
    const t = rig({ files: FILES });
    const startCommit = startCommitOf(t);
    const from = commitFile(t, 'lib/by-check.sh');
    const to = commitFile(t, 'lib/by-user.sh');
    const order = t.orderFor({ role: 'check', gates: GATES });
    const actions = [...loadSkills('check'), ...GATES.map(bash), ...handOver(order, checkHandoff)];
    const { kind, refused } = await resultOf(t, order, actions, { startCommit, byOthers: [{ from, to }] });
    assert.equal(kind, 'refused');
    assert.match(refused, /undo your changes to lib\/by-check\.sh with/);
  });

  test('may write its test first, though they committed code', async () => {
    const t = rig({ files: FILES });
    const from = startCommitOf(t);
    const to = commitFile(t, 'lib/by-user.sh');
    const order = t.orderFor();
    assertAccepted(await resultOf(t, order, engineerWork(order), { startCommit: from, byOthers: [{ from, to }] }));
  });
});

describe('a retry in the same round', { concurrency: 4 }, () => {
  async function retry(firstActions, secondActionsFor, { secrets = [], beforeResult = () => {} } = {}) {
    const t = rig({ files: FILES });
    t.secrets.push(...secrets);
    const startCommit = startCommitOf(t);
    const first = t.orderFor();
    const firstId = first.invocation.sessionId;
    await ended(await t.start(firstActions, first));
    const second = t.orderFor();
    const end = await ended(await t.start([...secondActionsFor(second), RESULT], second));
    beforeResult(snapshotsOf(t, first));
    const round = roundOf(startCommit, { earlierSessionIds: [firstId] });
    return { firstId, result: readSessionResult(t.options, second, end, round) };
  }
  const onlyHandOver = (order) => engineerWork(order, []);
  const NO_LOG = { transcript: null };

  test('proof from the first session counts for the second', async () => {
    assertAccepted((await retry(TEST_FIRST, onlyHandOver)).result);
  });

  const [FIRST_SKILL, ...OTHER_SKILLS] = loadSkills('engineer');
  const SKILL_NOT_LOADED = {
    kind: 'refused',
    refused: `the skill ${FIRST_SKILL.skill} was not loaded: load it, check your work against it, then hand over again`,
  };
  const withoutFirstSkill = (order) => [...OTHER_SKILLS, ...handOver(order, engineerHandoff)];

  test('a skill loaded in the first session counts for the second', async () => {
    assertAccepted((await retry([FIRST_SKILL, ...TEST_FIRST], withoutFirstSkill)).result);
  });

  test('a skill loaded in neither session is refused', async () => {
    assert.deepEqual((await retry([...OTHER_SKILLS, ...TEST_FIRST], withoutFirstSkill)).result, SKILL_NOT_LOADED);
  });

  test("with the first one's saved states gone, a skill it loaded still counts", async () => {
    const work = (order) => [...TEST_FIRST, ...withoutFirstSkill(order)];
    assertAccepted((await retry([FIRST_SKILL, bash(RUN_TEST)], work, { beforeResult: loseTrees })).result);
  });

  test("with the first one's log gone it is a broken tool", async () => {
    const { firstId, result } = await retry([...TEST_FIRST, NO_LOG], onlyHandOver);
    assert.deepEqual(result, {
      kind: 'broken-tool', reason: `earlier session ${firstId} may hold the proof, but no log for session ${firstId}`,
    });
  });

  test("with the first one's log gone and proof of its own it is accepted", async () => {
    assertAccepted((await retry([bash('ls'), NO_LOG], engineerWork)).result);
  });

  test("with the first one's saved states gone and proof of its own it is accepted", async () => {
    const runWithoutTest = [bash(RUN_TEST)];
    assertAccepted((await retry(runWithoutTest, engineerWork, { beforeResult: loseTrees })).result);
  });

  for (const [what, firstWork] of [['', [bash('ls')]], [', and nothing run in it', []]]) {
    test(`with the first one's log gone${what}, a skill the second one skipped is a broken tool`, async () => {
      const work = (order) => [...TEST_FIRST, ...withoutFirstSkill(order)];
      const { firstId, result } = await retry([FIRST_SKILL, ...firstWork, NO_LOG], work);
      assert.deepEqual(result, {
        kind: 'broken-tool', reason: `earlier session ${firstId} may hold the proof, but no log for session ${firstId}`,
      });
    });
  }

  for (const [what, log] of [['no log', NO_LOG], ['an empty log', { transcript: '' }]]) {
    test(`a first session that died with ${what} before it ran anything holds no proof`, async () => {
      const codeFirst = (order) => engineerWork(order, [edit(write(CODE, 'to_csv() { false; }')), ...TEST_FIRST]);
      assert.deepEqual((await retry([log, { exit: 3 }], codeFirst)).result, {
        kind: 'refused',
        refused: `test-failed-before-code: ${CODE} had already changed when ${RUN_TEST} failed: undo the code, run the test so that it fails, then put the code back`,
      });
    });
  }

  test('a reason about the first one that quotes a secret of two lines gives neither line', async () => {
    const { firstId, result } = await retry(TEST_FIRST, onlyHandOver, {
      secrets: [TWO_LINE_SECRET], beforeResult: (file) => loseTrees(file, { tree: TWO_LINE_SECRET }),
    });
    assert.deepEqual(result, {
      kind: 'broken-tool', reason: `earlier session ${firstId} may hold the proof, but fatal: bad revision '***'`,
    });
  });
});

describe('the files a role answers for', { concurrency: 4 }, () => {
  const writerHandoff = handoffText('tech-writer', ['commit: 4f1c2ab', 'docs:', '- README.md']);

  async function writerResult(startFrom) {
    const t = rig({ files: FILES });
    const commits = { beforeEngineer: startCommitOf(t), afterEngineer: commitFile(t, 'export.sh') };
    const order = t.orderFor({ role: 'tech-writer' });
    return resultOf(t, order, [
      ...loadSkills('tech-writer'), edit('echo more >> README.md'), bash(COMMIT_ALL), ...handOver(order, writerHandoff),
    ], { startCommit: commits[startFrom] });
  }

  test("a Tech writer checked from a new start commit does not answer for the Engineer's files", async () => {
    assertAccepted(await writerResult('afterEngineer'), 'tech-writer');
    assert.deepEqual(await writerResult('beforeEngineer'), {
      kind: 'refused',
      refused: 'tech-writer handoff: the Tech writer commits only doc files, which are *.md or under docs/ or examples/: undo your changes to export.sh with a new commit, such as git revert <commit>, and never rewrite commits, as they may be on GitHub already',
    });
  });

  test('an Investigator that committed a file is refused, and one that committed only its handoff is not', async () => {
    const text = handoffText('investigator', [
      'path: B', 'affects: this card', 'cause: the README is short', 'evidence:', '- cat README.md — one line',
    ]);
    const resultWith = (work) => {
      const t = rig({ files: FILES });
      const order = t.orderFor({ role: 'investigator' });
      const look = [...loadSkills('investigator'), bash('cat README.md')];
      return resultOf(t, order, [...look, ...work, ...handOver(order, text)]);
    };
    assertAccepted(await resultWith([]), 'investigator');
    assert.deepEqual(await resultWith([edit('echo more >> README.md'), bash(COMMIT_ALL)]), {
      kind: 'refused', refused: 'investigator handoff: the Investigator commits nothing outside .scratch/: undo your changes to README.md with a new commit, such as git revert <commit>, and never rewrite commits, as they may be on GitHub already',
    });
  });

  test('a Reviewer that committed a file of its range is refused, naming the file', async () => {
    const t = rig({ files: FILES });
    const from = startCommitOf(t);
    const reviewRange = `${from}..${commitFile(t, 'export.sh')}`;
    const order = t.orderFor({ role: 'reviewer', reviewRange });
    const text = handoffText('reviewer', [`diff: ${reviewRange}`, 'verdict: clean', 'findings: none']);
    const fixItself = [edit('echo fixed >> export.sh'), bash(COMMIT_ALL)];
    assert.deepEqual(await resultOf(t, order, [...loadSkills('reviewer'), ...fixItself, ...handOver(order, text)]), {
      kind: 'refused',
      refused: 'reviewer handoff: the Reviewer commits nothing outside .scratch/: undo your changes to export.sh with a new commit, such as git revert <commit>, and never rewrite commits, as they may be on GitHub already',
    });
  });

  test('a Reviewer answers for the files of its range, not for those committed after it', async () => {
    const resultFor = (file) => {
      const t = rig({ files: FILES });
      const from = startCommitOf(t);
      const to = commitFile(t, 'export.sh');
      commitFile(t, 'later.sh');
      const reviewRange = `${from}..${to}`;
      const order = t.orderFor({ role: 'reviewer', reviewRange });
      const text = handoffText('reviewer', [
        `diff: ${reviewRange}`, 'verdict: blocking', 'findings:', `- blocking: R1 ${file}:1 it is wrong`,
      ]);
      return resultOf(t, order, [...loadSkills('reviewer'), ...handOver(order, text)]);
    };
    assertAccepted(await resultFor('export.sh'), 'reviewer');
    assert.deepEqual(await resultFor('later.sh'), {
      kind: 'refused',
      refused: 'reviewer handoff: findings: R1 is in later.sh, which the reviewed work does not change',
    });
  });
});

describe("a Researcher's sources", { concurrency: 4 }, () => {
  const LINK = 'https://example.com/guide';
  const folder = sourceCopiesDir('export-csv');
  const page = `${folder}guide.html`;
  const fileCopy = `${folder}README.md`;
  const savePage = write(page, '<!DOCTYPE html><p>Export <b>every</b> row</p>');
  const commitCopies = bash(`git add -f .scratch && ${COMMIT}`);
  const researcherHandoff = (source) => handoffText('researcher', [
    'topic: What does an export hold?', `research: ${folder}../export.md`, 'sources:', `- ${source}`,
    'options:', '- every row', '- the rows shown', 'recommendation: every row',
  ]);

  async function researcherResult(source, work) {
    const t = rig({ files: FILES });
    const order = t.orderFor({ role: 'researcher' });
    const text = researcherHandoff(source);
    return resultOf(t, order, [...loadSkills('researcher'), ...work, ...handOver(order, text)]);
  }

  test('a quote in a committed copy of the page is accepted', async () => {
    const result = await researcherResult(`${LINK} — ${page}:1 — "Export every row"`, [edit(savePage), commitCopies]);
    assertAccepted(result, 'researcher');
  });

  test('a file in the repo is accepted, as it was when the round started', async () => {
    const work = [edit(`mkdir -p ${folder} && cp README.md ${fileCopy}`), commitCopies];
    const source = `README.md:1 — ${fileCopy}:1 — "# fixture"`;
    assertAccepted(await researcherResult(source, work), 'researcher');
    assert.deepEqual(await researcherResult(source, [edit('echo more >> README.md'), ...work]), {
      kind: 'refused', refused: `sources: ${fileCopy} is not the same as README.md in the repo: undo any change to README.md, copy it again, whole, and commit the copy`,
    });
  });

  for (const [what, copy, work] of [
    ['saved and not committed', page, [edit(savePage)]],
    ['outside the folder', '.scratch/export-csv/guide.html',
      [edit(write('.scratch/export-csv/guide.html', 'Export every row')), commitCopies]],
    ['that climbs out of the folder', `${folder}../../guide.html`,
      [edit(savePage), edit(write('.scratch/export-csv/guide.html', 'Export every row')), commitCopies]],
    ['at an absolute path', '/etc/hosts', []],
    ['that is a folder', `${folder}pages`, [edit(write(`${folder}pages/guide.html`, 'Export every row')), commitCopies]],
  ]) {
    test(`a copy ${what} is refused`, async () => {
      assert.deepEqual(await researcherResult(`${LINK} — ${copy}:1 — "Export every row"`, work), {
        kind: 'refused', refused: `sources: ${copy} is not committed under ${folder}: commit the copy there, with git add -f`,
      });
    });
  }

  test('a file outside the repo is refused, not blamed on temper', async () => {
    const source = `../elsewhere.md:1 — ${page}:1 — "Export every row"`;
    assert.deepEqual(await researcherResult(source, [edit(savePage), commitCopies]), {
      kind: 'refused', refused: 'sources: ../elsewhere.md is not in the repo: name a file that is in the repo',
    });
  });
});

describe("a screenshot that QA's report names", { concurrency: 3 }, () => {
  const SHOT = '.scratch/kan-1-export/qa/c1-list.png';
  const lookedAt = handoffText('qa', [
    'result: pass', 'criteria:', `- C1 pass — looked at \`${SHOT}\` — saw the list`, 'docs: pass — they fit', 'screenshots: none',
  ]).replace('task 1, round 1', 'the whole card, round 1');
  const refused = `screenshots: ${SHOT} is not there, or is empty: take it again, or leave it out`;

  async function qaResult(...work) {
    const t = rig({ files: FILES });
    const order = t.orderFor({ role: 'qa', task: 'card', slug: 'kan-1-export' });
    return resultOf(t, order, [...work, ...handOver(order, lookedAt)]);
  }

  // The time of a file is in milliseconds, that of a commit in whole seconds.
  async function resultOfFileWritten(msAfterStart) {
    const t = rig({ files: FILES });
    const file = join(t.worktree, SHOT);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'pixels');
    const written = new Date(Number(git(t, 'log', '-1', '--format=%ct')) * 1000 + msAfterStart);
    utimesSync(file, written, written);
    const order = t.orderFor({ role: 'qa', task: 'card', slug: 'kan-1-export' });
    return resultOf(t, order, handOver(order, lookedAt));
  }

  test('and that was written before the round started is refused', async () => {
    assert.deepEqual(await resultOfFileWritten(-1), {
      kind: 'refused',
      refused: `screenshots: ${SHOT} is from an earlier round, so it does not show the product as it is now: take it again, or leave it out`,
    });
  });

  test('and that was written in the second in which the round started, as by an earlier try, is accepted', async () => {
    assertAccepted(await resultOfFileWritten(0), 'qa');
  });

  test('and that is there is accepted', async () => {
    assertAccepted(await qaResult(edit(write(SHOT, 'pixels'))), 'qa');
  });

  test('and that is not there is refused', async () => {
    assert.deepEqual(await qaResult(), { kind: 'refused', refused });
  });

  test('and that is empty is refused', async () => {
    assert.deepEqual(await qaResult(edit(`mkdir -p "$(dirname ${SHOT})" && : > ${SHOT}`)), { kind: 'refused', refused });
  });
});

describe("every role's example handoff is accepted, with a log that matches it", { concurrency: 4 }, () => {
  const EXAMPLE_TEST = 'test/export-csv.test.ts';
  const EXAMPLE_CODE = 'lib/export/csv.ts';
  const codeWith = (columns) => `export const columns = ${columns};`;
  const testFor = (columns) =>
    `import { columns } from "../${EXAMPLE_CODE}"; if (columns !== ${columns}) process.exit(1);`;
  const NEW_TEXT = { [EXAMPLE_TEST]: testFor(2), [EXAMPLE_CODE]: codeWith(2) };
  const PASSING_PNPM = tempDir('temper-fake-pnpm-');
  fakeBin(PASSING_PNPM, 'pnpm', '#!/bin/sh\n');

  const textOfSource = ({ line, quote }) => '\n'.repeat(line - 1) + quote;

  // A test the role does not change already fails, as a bug's does for the Investigator.
  function repoFilesFor({ changedFiles }, sources) {
    const cited = sources.filter((source) => repoFileOf(source) !== null);
    return {
      ...FILES,
      [EXAMPLE_CODE]: codeWith(1),
      [EXAMPLE_TEST]: testFor(changedFiles.includes(EXAMPLE_TEST) ? 1 : 2),
      ...Object.fromEntries(cited.map((source) => [repoFileOf(source), `${textOfSource(source)}\n`])),
    };
  }

  function workFor({ proof }, { cardType, committedFiles }, sources) {
    const runs = (isWanted) => proof.filter(isWanted).map(({ command }) => bash(command));
    const others = runs(({ mustExit }) => mustExit !== 'fail');
    const change = (files) => files.map((file) => edit(write(file, NEW_TEXT[file] ?? 'new')));
    const toCommit = [...committedFiles, ...sources.map(({ copy }) => copy)];
    return [
      ...(cardType === 'chore' ? others : []),
      ...change(committedFiles.filter((file) => file === EXAMPLE_TEST)),
      ...runs(({ mustExit }) => mustExit === 'fail'),
      ...change(committedFiles.filter((file) => file !== EXAMPLE_TEST)),
      ...sources.map((source) => edit(write(source.copy, textOfSource(source)))),
      ...others,
      ...(toCommit.length > 0 ? [bash(`git add -f ${toCommit.join(' ')} && ${COMMIT}`)] : []),
    ];
  }

  function whatQaDid(example) {
    if (example.role !== 'qa') return [];
    const commands = qaLines(example.fields.criteria).flatMap(({ ran = [] }) => ran);
    return [...commands.map(bash), ...screenshotsOf(example).map((file) => edit(write(file, 'pixels')))];
  }

  function commitReviewedWork(t, { changedFiles }) {
    const from = startCommitOf(t);
    changedFiles.forEach((file) => commitFile(t, file));
    return `${from}..${startCommitOf(t)}`;
  }

  for (const role of ROLES) {
    ROLE_SPECS[role].examples.forEach(({ text, facts, task, round }, index) => {
      test(`example ${index} of the ${role}`, async () => {
        const example = readHandoff(`${task}.${role}.r${round}.s1.md`, text, facts);
        const sources = sourcesIn(example);
        const t = rig({ files: repoFilesFor(facts, sources) });
        t.options.env.PATH = `${PASSING_PNPM}:${t.options.env.PATH}`;
        const reviewRange = facts.reviewRange === null ? null : commitReviewedWork(t, facts);
        const [, slug] = /\.scratch\/([^/]+)\//.exec(text) ?? [];
        const { cardType, docsOnly, projectDesign, gates, note, retryNotes, criteria, designFiles } = facts;
        const order = t.orderFor({ slug, role, task, round, cardType, docsOnly, projectDesign, gates, note, retryNotes, reviewRange });
        const result = await resultOf(t, order, [
          ...loadSkills(role), ...workFor(example, facts, sources), ...whatQaDid(example),
          ...handOver(order, reviewRange === null ? text : text.replace(facts.reviewRange, reviewRange)),
        ], { criteria, designFiles, testFiles: [EXAMPLE_TEST] });
        assertAccepted(result, role);
      });
    });
  }
});
