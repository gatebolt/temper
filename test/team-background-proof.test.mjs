import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { handoffPathFor } from '../lib/team/core/card-files.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { readSessionResult } from '../lib/team/session-result.ts';
import { startLines } from './helpers/handoff-text.ts';
import { hermeticGit } from './helpers/hermetic.mjs';
import { closeRoleRigs, ended, openRoleRigs, RESULT, rig } from './helpers/role-rig.mjs';

const TEST = 'test/export.sh';
const OTHER_TEST = 'test/import.sh';
const CODE = 'lib/export.sh';
const RUN_TEST = `sh ${TEST}`;
const RUN_OTHER_TEST = `sh ${OTHER_TEST}`;
const FILES = { '.gitignore': '.scratch/\n', 'README.md': '# fixture\n' };

const write = (file, text) => `mkdir -p "$(dirname '${file}')" && cat > '${file}' <<'EOF'\n${text}\nEOF`;
// It says when its result is settled, so that code written during the run cannot turn a failure into a pass.
const TEST_CODE = `(. ./${CODE} && to_csv); result=$?; mkdir -p .scratch; touch .scratch/settled; sleep 0.3; exit $result`;
const ONCE_SETTLED = 'until [ -e .scratch/settled ]; do sleep 0.01; done';
const WRITE_CODE = write(CODE, 'to_csv() { echo a,b; }');
const DELETE_REPORT = 'rm report.txt';

const editFile = (command) => ({ edit: command });
const bash = (command) => ({ bash: command });
const background = (command) => ({ background: command });
const AWAIT = { awaitBackground: true };
const WRITE_TEST = editFile(write(TEST, TEST_CODE));
const WRITE_OTHER_TEST = editFile(write(OTHER_TEST, TEST_CODE));
const WRITE_TEST_WITH_REPORT = editFile(write(TEST, `echo ran > report.txt; ${TEST_CODE}`));
// On macOS the first run of each card hook takes a quarter of a second, and nothing here is about them.
const COMMIT = "git -c core.hooksPath=/dev/null commit -qm 'feat: export a csv'";
const COMMIT_ALL = bash(`git add -A && ${COMMIT}`);

const handoffText = (tests) => [
  ...startLines('engineer', { about: 'task 1, round 1' }),
  'commit: 4f1c2ab',
  'test-failed-before-code:', ...tests.map((command) => `- ${command} — to_csv is not there`),
  'test-passed-after-code:', ...tests.map((command) => `- ${command} — a,b`),
  'done',
].join('\n');

async function engineerResult(work, tests = [RUN_TEST]) {
  const t = rig({ files: FILES });
  const order = t.orderFor();
  const startCommit = hermeticGit(['-C', t.worktree, 'rev-parse', 'HEAD']).trim();
  const handoff = handoffPathFor(order.invocation);
  const end = await ended(await t.start([
    ...ROLE_SPECS.engineer.skills.map((skill) => ({ skill })),
    ...work,
    editFile(write(handoff, handoffText(tests))),
    bash(`git add -f '${handoff}' && ${COMMIT}`),
    RESULT,
  ], order));
  return readSessionResult(t.options, order, end, {
    startCommit, main: { atStart: startCommit, now: startCommit }, byOthers: [], reviewed: null, earlierSessionIds: [],
    criteria: ['C1'], designFiles: null, testFiles: [TEST, OTHER_TEST], mustChangeDocs: false, isAfterCodeFinding: false,
  });
}

// The run after the code passed, so the refusal says first that no run failed.
const refusedAsChanged = (file) =>
  `test-failed-before-code: ${RUN_TEST} never failed, but it must fail: list a command that fails and shows the problem, run with your code undone if you wrote any; ${RUN_TEST} does not count, as ${file} changed while it ran in the background: run it again and change no file until it ends. If the test itself writes them, delete them and run it in the foreground, with your code undone if you wrote any`;

before(openRoleRigs);
after(closeRoleRigs);

describe('a test run in the background', { concurrency: 4 }, () => {
  const runAndWait = [background(RUN_TEST), AWAIT];
  const runWithCallsAndWait = [background(RUN_TEST), bash('ls'), AWAIT];
  const runBothAndWait = [background(RUN_TEST), background(RUN_OTHER_TEST), AWAIT];
  for (const [what, work, tests] of [
    ['awaited before the next edit', [WRITE_TEST, ...runAndWait, editFile(WRITE_CODE), ...runAndWait, COMMIT_ALL]],
    ['with another command run meanwhile',
      [WRITE_TEST, ...runWithCallsAndWait, editFile(WRITE_CODE), ...runWithCallsAndWait, COMMIT_ALL]],
    ['beside another one, with no edit meanwhile',
      [WRITE_TEST, WRITE_OTHER_TEST, ...runBothAndWait, editFile(WRITE_CODE), ...runBothAndWait, COMMIT_ALL],
      [RUN_TEST, RUN_OTHER_TEST]],
    ['then in the foreground, with the file it writes deleted each time',
      [WRITE_TEST_WITH_REPORT, ...runAndWait, bash(DELETE_REPORT), bash(RUN_TEST), bash(DELETE_REPORT),
        editFile(WRITE_CODE), bash(RUN_TEST), bash(DELETE_REPORT), COMMIT_ALL]],
  ]) {
    test(`${what} is accepted`, async () => {
      const result = await engineerResult(work, tests);
      assert.equal(result.kind, 'accepted', JSON.stringify(result));
    });
  }

  const writeCodeMeanwhile = `${ONCE_SETTLED}; ${WRITE_CODE}`;
  const runAgain = [bash('ls'), ...runAndWait, COMMIT_ALL];
  for (const [what, work, refused] of [
    ['while the code is written by an edit',
      [WRITE_TEST, background(RUN_TEST), editFile(writeCodeMeanwhile), bash('ls'), AWAIT, ...runAgain],
      refusedAsChanged(CODE)],
    ['while the code is written by a command',
      [WRITE_TEST, background(RUN_TEST), bash(writeCodeMeanwhile), bash('ls'), AWAIT, ...runAgain],
      refusedAsChanged(CODE)],
    ['that ends after an edit and before the next call',
      [WRITE_TEST, background(RUN_TEST), editFile(writeCodeMeanwhile), AWAIT, ...runAgain],
      refusedAsChanged(CODE)],
    ['that writes a file git does not ignore',
      [WRITE_TEST_WITH_REPORT, ...runAndWait, editFile(WRITE_CODE), ...runAndWait, COMMIT_ALL],
      refusedAsChanged('report.txt')],
    ['whose end was not awaited',
      [WRITE_TEST, background(RUN_TEST), COMMIT_ALL],
      `test-failed-before-code: ${RUN_TEST} ran in the background and its end was not recorded: run it again, with your code undone if you wrote any, and wait for it to end before you hand over`],
  ]) {
    test(`${what} is refused`, async () => {
      assert.deepEqual(await engineerResult(work), { kind: 'refused', refused });
    });
  }
});
