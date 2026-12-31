import assert from 'node:assert/strict';
import { test } from 'node:test';
import { failedGates, isRunOf, proofProblem, type ProofProblem } from '../lib/team/core/check-proof.ts';
import type { Changes, ChangesDuringRun, Evidence, Run } from '../lib/team/core/evidence.ts';
import type { LoggedExit } from '../lib/team/core/logged-commands.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { ROLES, type CommandProof, type DoneHandoff, type Role, type StuckHandoff } from '../lib/team/core/types.ts';

const TEST_FILE = 'test/csv.test.ts';
const CODE_FILE = 'lib/csv.ts';
const TEST = `node --test ${TEST_FILE}`;
const FAILED_KEY = 'test-failed-before-code';
const PASSED_KEY = 'test-passed-after-code';
const NO_CHANGES: Changes = { changedBeforeRun: [], differsInCommit: [], leftUncommitted: [] };

function run(exit: LoggedExit, changes: Partial<Changes> = {}, command = TEST, folder = '/w'): Run {
  return { command, exit, folder, changes: { ...NO_CHANGES, ...changes }, duringRun: null };
}

function inBackground(finished: Run, duringRun: ChangesDuringRun): Run {
  return { ...finished, duringRun };
}

const PROBLEM = 'the snapshot hook failed or did not run';

function withoutChanges(exit: LoggedExit, command = TEST): Run {
  return { command, exit, folder: '/w', problem: PROBLEM, duringRun: null };
}

function withoutFolder(exit: LoggedExit, command = TEST): Run {
  return { command, exit, folder: null, problem: PROBLEM, duringRun: null };
}

const FAILED_FIRST = run('failed', { changedBeforeRun: [TEST_FILE], differsInCommit: [CODE_FILE] });
const PASSED_LAST = run('passed', { changedBeforeRun: [CODE_FILE, TEST_FILE] });

function proofOf(key: string, mustExit: CommandProof['mustExit'], command = TEST): CommandProof {
  return { key, command, mustExit };
}

const TEST_FAILED = proofOf(FAILED_KEY, 'fail');
const TEST_PASSED = proofOf(PASSED_KEY, 'pass');

function done(role: Role, ...proof: CommandProof[]): DoneHandoff {
  const name = { task: 1, role, round: 1, sessionId: 's1' } as const;
  return { ...name, summary: 'Did the job.', kind: 'done', fields: {}, proof, findings: [], previous: [] };
}

function stuck(command: string): StuckHandoff {
  const name = { task: 1, role: 'engineer', round: 1, sessionId: 's1' } as const;
  return { ...name, summary: 'Could not finish.', kind: 'stuck', command, error: 'boom', commit: null };
}

function evidence(runs: readonly Run[], changes: Partial<Evidence> = {}): Evidence {
  const skills = ROLES.flatMap((role) => ROLE_SPECS[role].skills);
  const found = {
    runs,
    skills,
    whyRunsWereLost: null,
    whySkillsWereLost: null,
    withoutSecrets: (text: string) => text,
  };
  return {
    ...found,
    screenshotsNotThere: [],
    screenshotsFromBefore: [],
    testFiles: [TEST_FILE],
    cardType: 'story',
    mayHaveOldTests: false,
    testFilesAtStart: [TEST_FILE],
    worktree: '/w',
    ...changes,
  };
}

const NOTHING_SAVED: ProofProblem = {
  brokenTool: `nothing was saved about the files when ${TEST} ran: ${PROBLEM}`,
};

type Case = { what: string; runs: Run[]; proof?: CommandProof[]; given?: Partial<Evidence>; role?: Role };

function accepts({ what, runs, proof = [TEST_FAILED, TEST_PASSED], given, role = 'engineer' }: Case): void {
  test(`accepted: ${what}`, () => {
    assert.equal(proofProblem(done(role, ...proof), evidence(runs, given)), null);
  });
}

function finds(problem: ProofProblem, { what, runs, proof = [TEST_PASSED], given, role = 'engineer' }: Case): void {
  test(`${'refused' in problem ? 'refused' : 'broken tool'}: ${what}`, () => {
    assert.deepEqual(proofProblem(done(role, ...proof), evidence(runs, given)), problem);
  });
}

function refuses(refused: string, refusedCase: Case): void {
  finds({ refused }, refusedCase);
}

accepts({
  what: 'a test that failed first and passed last, with the skills loaded',
  runs: [FAILED_FIRST, PASSED_LAST],
});
refuses('the skill temper:stack-skills was not loaded: load it, check your work against it, then hand over again', {
  what: 'a skill not loaded',
  runs: [PASSED_LAST],
  given: { skills: ['superpowers:test-driven-development'] },
});

const JOINED = `npm run build && ${TEST}`;
accepts({
  what: 'joined commands that must pass',
  runs: [run('passed', {}, JOINED)],
  proof: [proofOf(PASSED_KEY, 'pass', JOINED)],
});
refuses(
  `${FAILED_KEY}: ${JOINED} runs several commands, so another one may have failed: list the one that fails, alone`,
  { what: 'joined commands that must fail', runs: [], proof: [proofOf(FAILED_KEY, 'fail', JOINED)] },
);

const HIDDEN = `${TEST} | tail -5`;
refuses(
  `${PASSED_KEY}: you ran "${HIDDEN}", which does not show the result of ${TEST}: run exactly ${TEST} in a call of its own`,
  { what: 'a hidden result', runs: [run('passed', {}, HIDDEN)] },
);
refuses(
  `${PASSED_KEY}: ${TEST} ran in /w/a, not in /w: run it in /w, or, unless it is a gate, list it with the folder it ran in`,
  {
    what: 'a run in another folder, after a hidden one',
    runs: [run('passed', {}, HIDDEN), run('passed', {}, TEST, '/w/a')],
  },
);
refuses(
  `${PASSED_KEY}: cd b && ${TEST} ran in /w/a, not in /w/b: run it in /w/b, or, unless it is a gate, list it with the folder it ran in`,
  {
    what: 'a run in another folder than the one the report gives',
    runs: [run('passed', {}, `cd a && ${TEST}`)],
    proof: [proofOf(PASSED_KEY, 'pass', `cd b && ${TEST}`)],
  },
);
refuses(
  `${PASSED_KEY}: ${TEST} ran in the background and its end was not recorded: run it again, and wait for it to end before you hand over`,
  { what: 'a background run whose end was not recorded', runs: [run('background')] },
);
refuses(
  `${FAILED_KEY}: ${TEST} ran in the background and its end was not recorded: run it again, with your code undone if you wrote any, and wait for it to end before you hand over`,
  {
    what: 'a background run that must fail, whose end was not recorded',
    runs: [run('background')],
    proof: [TEST_FAILED],
  },
);
refuses(
  `${PASSED_KEY}: ${TEST} has no result in the log, as when it is stopped, blocked or run by a helper agent: run exactly that yourself, in a call of its own`,
  { what: 'a run with no result, after a background one', runs: [run('background'), run('no-result')] },
);
refuses(`${PASSED_KEY}: ${TEST} is not in the session's log: run exactly that in a call of its own`, {
  what: 'a command that never ran',
  runs: [run('passed', {}, 'npm run lint')],
});

const HEREDOC = `cat > notes.md <<'EOF'\n${'a line of notes\n'.repeat(2_000)}EOF\n${HIDDEN}`;
refuses(
  `${PASSED_KEY}: you ran "${HEREDOC.slice(0, 200)} … cut to fit … ${HEREDOC.slice(-200)}", which does not show the result of ${TEST}: run exactly ${TEST} in a call of its own`,
  {
    what: 'a hidden result in a very long command, of which only the start and end are quoted',
    runs: [run('passed', {}, HEREDOC)],
  },
);

const NEVER_FAILED =
  'never failed, but it must fail: list a command that fails and shows the problem, run with your code undone if you wrote any';
refuses(`${FAILED_KEY}: ${TEST} ${NEVER_FAILED}`, {
  what: 'a test that only passed',
  runs: [PASSED_LAST],
  proof: [TEST_FAILED],
});
const NEVER_PASSED =
  'never passed, but it must pass: if the fix is yours, make it and run it again; if not, hand over the failure as a blocking finding, or as stuck when your handoff has no findings';
refuses(`${PASSED_KEY}: ${TEST} ${NEVER_PASSED}`, {
  what: 'a test that only failed',
  runs: [FAILED_FIRST],
});
refuses(`${PASSED_KEY}: ${TEST} ${NEVER_PASSED}`, {
  what: 'a test that failed once and was stopped once',
  runs: [FAILED_FIRST, run('no-result')],
});

const NOTHING_CHANGED: ChangesDuringRun = { changed: [] };
const TWO_FILES_CHANGED: ChangesDuringRun = { changed: ['lib/csv.ts', 'lib/b.ts'] };
const FILES_CHANGED = `${TEST} does not count, as lib/csv.ts, lib/b.ts changed while it ran in the background: run it again and change no file until it ends. If the test itself writes them, delete them and run it in the foreground`;
const MAY_HAVE_CHANGED = `${TEST} does not count, as temper cannot tell whether files changed while it ran in the background: run it again and change no file until it ends`;
accepts({
  what: 'background runs during which no file changed',
  runs: [inBackground(FAILED_FIRST, NOTHING_CHANGED), inBackground(PASSED_LAST, NOTHING_CHANGED)],
});
accepts({
  what: 'a background run during which files changed, then one that counts',
  runs: [FAILED_FIRST, inBackground(PASSED_LAST, TWO_FILES_CHANGED), inBackground(PASSED_LAST, NOTHING_CHANGED)],
});
refuses(`${PASSED_KEY}: ${FILES_CHANGED}`, {
  what: 'a passing run during which files changed',
  runs: [inBackground(PASSED_LAST, TWO_FILES_CHANGED)],
});
refuses(`${PASSED_KEY}: ${MAY_HAVE_CHANGED}`, {
  what: 'a passing run during which files may have changed',
  runs: [inBackground(PASSED_LAST, 'unknown')],
});
refuses(`${PASSED_KEY}: ${MAY_HAVE_CHANGED}`, {
  what: 'a passing run in the background whose own snapshot failed',
  runs: [inBackground(withoutChanges('passed'), 'unknown')],
});
const FIVE_FILES = ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts'];
for (const [changed, named] of [
  [FIVE_FILES, 'a.ts, b.ts, c.ts, d.ts, e.ts'],
  [[...FIVE_FILES, 'f.ts', 'g.ts'], 'a.ts, b.ts, c.ts, d.ts, e.ts and 2 more'],
] as const) {
  refuses(`${PASSED_KEY}: ${FILES_CHANGED.replace('lib/csv.ts, lib/b.ts', named)}`, {
    what: `a passing run during which ${changed.length} files changed`,
    runs: [inBackground(PASSED_LAST, { changed })],
  });
}
for (const [duringRun, whyNot] of [
  [TWO_FILES_CHANGED, FILES_CHANGED],
  ['unknown', MAY_HAVE_CHANGED],
] as const) {
  refuses(`${FAILED_KEY}: ${TEST} ${NEVER_FAILED}; ${whyNot}, with your code undone if you wrote any`, {
    what: `a failing run with ${JSON.stringify(duringRun)} changed during it, then a pass in the foreground`,
    runs: [inBackground(FAILED_FIRST, duringRun), PASSED_LAST],
    proof: [TEST_FAILED],
  });
}
refuses(`${FAILED_KEY}: ${TEST} ${NEVER_FAILED}`, {
  what: 'a test that only passed, once while files changed',
  runs: [inBackground(PASSED_LAST, TWO_FILES_CHANGED), PASSED_LAST],
  proof: [TEST_FAILED],
});
refuses(
  `${PASSED_KEY}: cd a && ${TEST} ${NEVER_PASSED}; cd a && ${TEST} ran in /w, not in /w/a: run it in /w/a, or, unless it is a gate, list it with the folder it ran in`,
  {
    what: 'a test that failed in its folder, and passed in another while files changed',
    runs: [run('failed', {}, TEST, '/w/a'), inBackground(PASSED_LAST, TWO_FILES_CHANGED)],
    proof: [proofOf(PASSED_KEY, 'pass', `cd a && ${TEST}`)],
  },
);
const NO_RESULT =
  'has no result in the log, as when it is stopped, blocked or run by a helper agent: run exactly that yourself, in a call of its own';
const GATE_THAT_MAY_FAIL = proofOf('gates', 'any');
refuses(`gates: ${FILES_CHANGED}`, {
  what: 'a gate that may fail, during whose only run files changed',
  runs: [inBackground(run('failed'), TWO_FILES_CHANGED)],
  proof: [GATE_THAT_MAY_FAIL],
  role: 'check',
});
refuses(`${FAILED_KEY}: ${TEST} ${NO_RESULT}, with your code undone if you wrote any`, {
  what: 'a test that must fail, whose only run was stopped in the background',
  runs: [inBackground(run('no-result'), NOTHING_CHANGED)],
  proof: [TEST_FAILED],
});
refuses(`gates: ${TEST} ${NO_RESULT}`, {
  what: 'a gate that may fail, whose only run was stopped in the background',
  runs: [inBackground(run('no-result'), NOTHING_CHANGED)],
  proof: [GATE_THAT_MAY_FAIL],
  role: 'check',
});
accepts({
  what: 'a gate that may fail, whose only run was cut short in the foreground',
  runs: [run('no-result')],
  proof: [GATE_THAT_MAY_FAIL],
  role: 'check',
});

const JOINED_TO_NPM_TEST = `npm test | tail -5; ${TEST}`;
const HIDDEN_FAILURE = `you ran "${JOINED_TO_NPM_TEST}", which does not show the result of ${TEST}: run exactly ${TEST} in a call of its own, with your code undone if you wrote any`;
refuses(`${FAILED_KEY}: ${HIDDEN_FAILURE}`, {
  what: 'a test that failed only when joined to another command',
  runs: [run('failed', { changedBeforeRun: [TEST_FILE] }, JOINED_TO_NPM_TEST)],
  proof: [TEST_FAILED],
});
refuses(`${FAILED_KEY}: ${TEST} ${NEVER_FAILED}; ${HIDDEN_FAILURE}`, {
  what: 'a test that failed only when joined to another command, then passed alone and in a pipe',
  runs: [
    run('failed', { changedBeforeRun: [TEST_FILE] }, JOINED_TO_NPM_TEST),
    PASSED_LAST,
    run('passed', { changedBeforeRun: [CODE_FILE, TEST_FILE] }, HIDDEN),
  ],
  proof: [TEST_FAILED, TEST_PASSED],
});
refuses(
  `${PASSED_KEY}: ${TEST} ${NEVER_PASSED}; you ran "${HIDDEN}", which does not show the result of ${TEST}: run exactly ${TEST} in a call of its own`,
  { what: 'a test that failed alone, then ran in a pipe', runs: [FAILED_FIRST, run('passed', {}, HIDDEN)] },
);
refuses(
  `${PASSED_KEY}: ${TEST} ${NEVER_PASSED}; ${TEST} ran in /w/a, not in /w: run it in /w, or, unless it is a gate, list it with the folder it ran in`,
  {
    what: 'a test that failed here and passed in another folder',
    runs: [FAILED_FIRST, run('passed', {}, TEST, '/w/a')],
  },
);

const ALSO_NAMES_THE_TEST = [
  `git commit -m "fix: make ${TEST} pass"`,
  `git commit -m "fix: a comma\n\n${TEST} passes"`,
  `echo "- ${TEST} — 1 fail" >> h.md`,
  `grep -nE "lint|${TEST}" .scratch/plan.md`,
  `cat > handoff.md <<'EOF'\n${FAILED_KEY}:\n- ${TEST} — 1 fail\nEOF`,
].map((command) => run('passed', {}, command));
const HIDDEN_RUN = run('passed', {}, HIDDEN);
const HIDDEN_PASS = `you ran "${HIDDEN}", which does not show the result of ${TEST}: run exactly ${TEST} in a call of its own`;
for (const other of ALSO_NAMES_THE_TEST) {
  const later = JSON.stringify(other.command);
  refuses(`${PASSED_KEY}: ${TEST} ${NEVER_PASSED}; ${HIDDEN_PASS}`, {
    what: `a test that failed alone and ran in a pipe, then ${later}`,
    runs: [FAILED_FIRST, HIDDEN_RUN, other],
  });
  refuses(`${PASSED_KEY}: ${TEST} ${NEVER_PASSED}`, {
    what: `a test that only failed, then ${later}`,
    runs: [FAILED_FIRST, other],
  });
  refuses(`${FAILED_KEY}: ${TEST} ${NEVER_FAILED}; ${HIDDEN_PASS}, with your code undone if you wrote any`, {
    what: `a test that ran in a pipe and passed alone, then ${later}`,
    runs: [HIDDEN_RUN, PASSED_LAST, other],
    proof: [TEST_FAILED],
  });
  refuses(`${PASSED_KEY}: ${HIDDEN_PASS}`, {
    what: `a test that ran only in a pipe, then ${later}`,
    runs: [HIDDEN_RUN, other],
  });
}
refuses(`${PASSED_KEY}: ${TEST} ${NEVER_PASSED}`, {
  what: 'a test that failed here and in another folder',
  runs: [FAILED_FIRST, run('failed', {}, TEST, '/w/a')],
});
refuses(`${FAILED_KEY}: ${TEST} ${NEVER_FAILED}`, {
  what: 'a test that passed here and in another folder',
  runs: [PASSED_LAST, run('passed', {}, TEST, '/w/a')],
  proof: [TEST_FAILED],
});
refuses(
  `${PASSED_KEY}: ${TEST} ran in /w/a, not in /w: run it in /w, or, unless it is a gate, list it with the folder it ran in`,
  {
    what: 'a test that failed in another folder only, then a commit that names it',
    runs: [run('failed', {}, TEST, '/w/a'), ALSO_NAMES_THE_TEST[0]],
  },
);
const WRAPPED = `timeout 60 ${TEST}`;
refuses(
  `${PASSED_KEY}: you ran "${WRAPPED}", which does not show the result of ${TEST}: run exactly ${TEST} in a call of its own`,
  { what: 'a test that ran only inside another command', runs: [run('passed', {}, WRAPPED)] },
);

for (const exit of ['passed', 'failed', 'no-result'] as const) {
  accepts({
    what: `evidence that ended as ${exit}`,
    runs: [withoutChanges(exit)],
    proof: [proofOf('evidence', 'any')],
    role: 'investigator',
  });
}
accepts({
  what: 'a hang that timeout stopped, as the reproduce command',
  runs: [withoutChanges('timed-out')],
  proof: [proofOf('reproduce', 'fail')],
  role: 'investigator',
});
accepts({
  what: 'a hang that timeout stopped in the background, as the reproduce command',
  runs: [inBackground(withoutChanges('timed-out'), { changed: [] })],
  proof: [proofOf('reproduce', 'fail')],
  role: 'investigator',
});
refuses(`reproduce: ${FILES_CHANGED}, with your code undone if you wrote any`, {
  what: 'a hang that timeout stopped in the background while files changed',
  runs: [inBackground(withoutChanges('timed-out'), { changed: ['lib/csv.ts', 'lib/b.ts'] })],
  proof: [proofOf('reproduce', 'fail')],
  role: 'investigator',
});
refuses(`reproduce: ${TEST} ${NEVER_FAILED}`, {
  what: 'a reproduce command that only passed',
  runs: [withoutChanges('passed')],
  proof: [proofOf('reproduce', 'fail')],
  role: 'investigator',
});
refuses(`reproduce: ${TEST} ${NO_RESULT}, with your code undone if you wrote any`, {
  what: 'a reproduce command that was killed',
  runs: [withoutChanges('no-result')],
  proof: [proofOf('reproduce', 'fail')],
  role: 'investigator',
});

refuses(
  `${FAILED_KEY}: npm test names none of the task's test files (${TEST_FILE}, test/b.test.ts): with the code undone, run one of them so that it fails, then put the code back`,
  {
    what: 'a failing command that names no test file',
    runs: [run('failed', { changedBeforeRun: [TEST_FILE] }, 'npm test')],
    proof: [proofOf(FAILED_KEY, 'fail', 'npm test')],
    given: { testFiles: [TEST_FILE, 'test/b.test.ts'] },
  },
);
for (const command of [`cd test && ${TEST}`, 'node --test csv.test.ts', `node --tset ${TEST_FILE}`]) {
  refuses(`${PASSED_KEY}: ${command} ${NEVER_PASSED}`, {
    what: `${command}, which never ran the test`,
    runs: [
      run('failed', { changedBeforeRun: [TEST_FILE] }, command),
      run('failed', { changedBeforeRun: [CODE_FILE, TEST_FILE] }, command),
    ],
    proof: [proofOf(FAILED_KEY, 'fail', command), proofOf(PASSED_KEY, 'pass', command)],
  });
}
for (const command of ['cd packages/a && node --test test/x.test.ts', 'pnpm --filter a test test/x.test.ts']) {
  accepts({
    what: `${command} names packages/a/test/x.test.ts`,
    runs: [run('failed', { changedBeforeRun: ['packages/a/test/x.test.ts'] }, command)],
    proof: [proofOf(FAILED_KEY, 'fail', command)],
    given: { testFiles: ['packages/a/test/x.test.ts'] },
  });
}
refuses(
  `${FAILED_KEY}: ${TEST_FILE} had not changed when ${TEST} failed: write the test, run it with the code undone so that it fails, then put the code back`,
  {
    what: 'a test that failed before it was written',
    runs: [run('failed')],
    proof: [TEST_FAILED],
  },
);

const EXISTING_RED_TEST = run('failed', { differsInCommit: [CODE_FILE] });
accepts({
  what: 'on a fix round or a split task, an existing test that failed before the code, its own file unchanged',
  runs: [EXISTING_RED_TEST, run('passed', { changedBeforeRun: [CODE_FILE] })],
  given: { mayHaveOldTests: true },
});
refuses(
  `${FAILED_KEY}: ${TEST_FILE} had not changed when ${TEST} failed: write the test, run it with the code undone so that it fails, then put the code back`,
  {
    what: 'on a first build, an existing test that failed before the code',
    runs: [EXISTING_RED_TEST, run('passed', { changedBeforeRun: [CODE_FILE] })],
    proof: [TEST_FAILED],
  },
);
refuses(
  `${FAILED_KEY}: ${TEST_FILE} had not changed when ${TEST} failed: write the test, run it with the code undone so that it fails, then put the code back`,
  {
    what: 'on a fix round, an unchanged test that failed only after the code changed',
    runs: [run('failed', { changedBeforeRun: [CODE_FILE] })],
    proof: [TEST_FAILED],
    given: { mayHaveOldTests: true },
  },
);

refuses(
  `${FAILED_KEY}: ${TEST_FILE} had not changed when ${TEST} failed: write the test, run it with the code undone so that it fails, then put the code back`,
  {
    what: 'on a fix round, a run that failed because the test file was not there yet',
    runs: [run('failed'), run('passed', { changedBeforeRun: [CODE_FILE, TEST_FILE] })],
    proof: [TEST_FAILED],
    given: { mayHaveOldTests: true, testFilesAtStart: [] },
  },
);

const SECOND_TEST = 'node --test test/b.test.ts';
const TWO_TESTS = [TEST_FAILED, proofOf(FAILED_KEY, 'fail', SECOND_TEST)];
const TWO_TEST_FILES = { testFiles: [TEST_FILE, 'test/b.test.ts'] };
const SECOND_FAILED_AFTER_CODE = run('failed', { changedBeforeRun: [CODE_FILE, 'test/b.test.ts'] }, SECOND_TEST);
accepts({
  what: 'a second test that failed after the first code',
  runs: [FAILED_FIRST, SECOND_FAILED_AFTER_CODE],
  proof: TWO_TESTS,
  given: TWO_TEST_FILES,
});
refuses(
  `${FAILED_KEY}: ${CODE_FILE}, lib/b.ts, README.md had already changed when ${SECOND_TEST} failed: undo the code, run the test so that it fails, then put the code back`,
  {
    what: 'several files that changed before the test failed, naming each',
    runs: [run('failed', { changedBeforeRun: [CODE_FILE, 'lib/b.ts', 'test/b.test.ts', 'README.md'] }, SECOND_TEST)],
    proof: [proofOf(FAILED_KEY, 'fail', SECOND_TEST)],
    given: TWO_TEST_FILES,
  },
);
refuses(
  `${FAILED_KEY}: ${CODE_FILE} had already changed when ${SECOND_TEST} failed: undo the code, run the test so that it fails, then put the code back`,
  {
    what: 'no test that failed before the code, only one that ran before it was written',
    runs: [run('failed'), run('failed', { changedBeforeRun: ['lib/a.ts', TEST_FILE] }), SECOND_FAILED_AFTER_CODE],
    proof: TWO_TESTS,
    given: TWO_TEST_FILES,
  },
);

refuses(
  `${PASSED_KEY}: ${CODE_FILE} is not the same in the commit as when ${TEST} ran: commit your work or undo that change, then run ${TEST} again`,
  {
    what: 'work changed after its last pass',
    runs: [run('passed', { differsInCommit: ['lib/a.ts'] }), run('passed', { differsInCommit: [CODE_FILE] })],
  },
);
const GATE_PASSED = proofOf('gates', 'pass', 'pnpm lint');
refuses(
  `gates: ${CODE_FILE} is not the same in the commit as when pnpm lint ran: commit your work or undo that change, then run pnpm lint again`,
  {
    what: 'a gate that ran before the last change',
    runs: [run('passed', { differsInCommit: [CODE_FILE] }, 'pnpm lint')],
    proof: [GATE_PASSED],
    role: 'check',
  },
);

const LEFT_UNCOMMITTED = { leftUncommitted: ['coverage/index.html'] };
accepts({
  what: 'a gate beside a file an earlier gate left',
  runs: [run('passed', LEFT_UNCOMMITTED, 'pnpm lint')],
  proof: [GATE_PASSED],
  role: 'check',
});
refuses(
  `${PASSED_KEY}: coverage/index.html was there when ${TEST} passed, but it is not in the commit: commit it or delete it, then run ${TEST} again`,
  {
    what: "an Engineer's file that is not committed, though an older run was without it",
    runs: [run('passed', { differsInCommit: [CODE_FILE] }), run('passed', LEFT_UNCOMMITTED)],
  },
);

const CHORE = { cardType: 'chore', testFiles: [] } as const;
accepts({
  what: 'a chore with no tests whose command passed before and after',
  runs: [
    run('passed', { differsInCommit: [CODE_FILE] }, 'pnpm typecheck'),
    run('passed', { changedBeforeRun: [CODE_FILE] }, 'pnpm typecheck'),
  ],
  proof: [proofOf(PASSED_KEY, 'pass', 'pnpm typecheck')],
  given: CHORE,
});
refuses(
  `${PASSED_KEY}: ${TEST} did not pass before lib/a.ts changed: undo your changes, run it, then put them back, or, when it needs a file you added, do that with an existing test or a command such as type checking`,
  {
    what: 'a chore whose test first passed after a change',
    runs: [
      run('passed', { changedBeforeRun: ['lib/a.ts'], differsInCommit: [CODE_FILE] }),
      run('passed', { changedBeforeRun: [CODE_FILE] }),
    ],
    given: CHORE,
  },
);

accepts({
  what: 'a run without saved changes beside a good one',
  runs: [withoutChanges('failed'), FAILED_FIRST, PASSED_LAST, withoutChanges('passed')],
});
accepts({
  what: 'a run in an unknown folder beside a good one',
  runs: [withoutFolder('failed'), FAILED_FIRST, PASSED_LAST, withoutFolder('passed')],
});
for (const [what, proof, runs, given] of [
  ['a failing test with nothing saved', TEST_FAILED, [withoutChanges('failed')], {}],
  [
    'a passing test with nothing saved',
    TEST_PASSED,
    [withoutChanges('passed'), run('passed', { differsInCommit: [CODE_FILE] })],
    {},
  ],
  [
    'a file left uncommitted, beside a run with nothing saved',
    TEST_PASSED,
    [withoutChanges('passed'), run('passed', LEFT_UNCOMMITTED)],
    {},
  ],
  ["a chore's first run with nothing saved", TEST_PASSED, [withoutChanges('passed'), PASSED_LAST], CHORE],
  ['a passing test in an unknown folder', TEST_PASSED, [withoutFolder('passed')], {}],
  ['a test that failed in an unknown folder', TEST_PASSED, [withoutFolder('failed')], {}],
  ['a test after a cd from an unknown folder', TEST_PASSED, [withoutFolder('passed', `cd a && ${TEST}`)], {}],
  ['a pass in an unknown folder beside a failure', TEST_PASSED, [FAILED_FIRST, withoutFolder('passed')], {}],
  [
    'a pass in an unknown folder before a hidden one',
    TEST_PASSED,
    [withoutFolder('passed'), run('passed', {}, HIDDEN)],
    {},
  ],
  ['evidence in an unknown folder', proofOf('evidence', 'any'), [withoutFolder('passed')], {}],
] as const) {
  finds(NOTHING_SAVED, { what, proof: [proof], runs: [...runs], given });
}

refuses(`${PASSED_KEY}: ${TEST} ${NEVER_PASSED}`, {
  what: 'a test that only failed, once in an unknown folder',
  runs: [FAILED_FIRST, withoutFolder('failed')],
});
refuses(
  `${PASSED_KEY}: you ran "${HIDDEN}", which does not show the result of ${TEST}: run exactly ${TEST} in a call of its own`,
  { what: 'a hidden result in an unknown folder', runs: [withoutFolder('passed', HIDDEN)] },
);
refuses(`${PASSED_KEY}: ${TEST} is not in the session's log: run exactly that in a call of its own`, {
  what: 'a command that never ran, beside another in an unknown folder',
  runs: [withoutFolder('passed', 'npm run lint')],
});

for (const logged of ['npm test', 'cd a && npm test | tail']) {
  test(`accepted: stuck on npm test, with "${logged}" in the log`, () => {
    assert.equal(proofProblem(stuck('npm test'), evidence([withoutFolder('failed', logged)], { skills: [] })), null);
  });
}
test('refused: stuck on a command that is not in the log', () => {
  assert.deepEqual(proofProblem(stuck('npm test'), evidence([FAILED_FIRST])), {
    refused: "command: npm test is not in the session's log: give the command that failed, exactly as you ran it",
  });
});

test('isRunOf: a call is a run of the proof when it shows the result of one of its commands', () => {
  const proof = [TEST_FAILED, GATE_PASSED];
  assert.equal(isRunOf(proof, { command: 'cd /w && pnpm lint 2>&1', folder: '/w/a' }, '/w'), true);
  assert.equal(isRunOf(proof, { command: 'pnpm lint | tail', folder: '/w' }, '/w'), false);
  assert.equal(isRunOf(proof, { command: 'pnpm lint', folder: '/w/a' }, '/w'), false);
});

const LOST = 'earlier session s0 may hold the proof, but it has no log';
accepts({
  what: 'proof found and every skill loaded, though runs and skills were lost',
  runs: [FAILED_FIRST, PASSED_LAST],
  given: { whyRunsWereLost: LOST, whySkillsWereLost: LOST },
});
finds(
  { brokenTool: LOST },
  { what: 'a run that may be among the lost ones', runs: [], given: { whyRunsWereLost: LOST } },
);
finds(
  { brokenTool: LOST },
  {
    what: 'a skill that may be among the lost ones',
    runs: [PASSED_LAST],
    given: { skills: ['superpowers:test-driven-development'], whySkillsWereLost: LOST },
  },
);
refuses('the skill temper:stack-skills was not loaded: load it, check your work against it, then hand over again', {
  what: 'a skill not loaded, when only runs were lost',
  runs: [PASSED_LAST],
  given: { skills: ['superpowers:test-driven-development'], whyRunsWereLost: LOST },
});
refuses(
  `${FAILED_KEY}: ${JOINED} runs several commands, so another one may have failed: list the one that fails, alone`,
  {
    what: 'joined commands that must fail, whatever runs were lost',
    runs: [],
    proof: [proofOf(FAILED_KEY, 'fail', JOINED)],
    given: { whyRunsWereLost: LOST },
  },
);
for (const [what, whyRunsWereLost] of [
  ['with every run read', null],
  ['with runs lost', LOST],
] as const) {
  refuses(
    `${FAILED_KEY}: npm test names none of the task's test files (${TEST_FILE}): with the code undone, run one of them so that it fails, then put the code back`,
    {
      what: `a command that names no test file and has no run, ${what}`,
      runs: [],
      proof: [proofOf(FAILED_KEY, 'fail', 'npm test')],
      given: { whyRunsWereLost },
    },
  );
}
test('broken tool: a stuck command that may be among the lost runs', () => {
  assert.deepEqual(proofProblem(stuck('pnpm install'), evidence([], { whyRunsWereLost: LOST })), { brokenTool: LOST });
});

const GATE_IN_REPORT = proofOf('gates', 'any', 'npm test');
const gateRun = (exit: LoggedExit, changes: Partial<Changes> = {}) => run(exit, changes, 'npm test');
const failedIn = (runs: readonly Run[], ...proof: CommandProof[]) =>
  failedGates(done('check', ...proof), evidence(runs));

test('the gates that failed are read from the runs, by the last one that gave a result on the commit', () => {
  assert.deepEqual(failedIn([gateRun('failed')], GATE_IN_REPORT), ['npm test']);
  assert.deepEqual(failedIn([gateRun('passed')], GATE_IN_REPORT), []);
  assert.deepEqual(failedIn([gateRun('failed'), gateRun('passed')], GATE_IN_REPORT), []);
  assert.deepEqual(failedIn([gateRun('passed'), gateRun('failed')], GATE_IN_REPORT), ['npm test']);
  assert.deepEqual(failedIn([gateRun('passed'), gateRun('timed-out')], GATE_IN_REPORT), ['npm test']);
  assert.deepEqual(failedIn([gateRun('passed'), gateRun('no-result')], GATE_IN_REPORT), []);
  assert.deepEqual(failedIn([gateRun('passed'), gateRun('failed', { differsInCommit: ['a.ts'] })], GATE_IN_REPORT), []);
});

test('a gate that was only ever cut short, as by its timeout, counts as failed', () => {
  assert.deepEqual(failedIn([gateRun('no-result')], GATE_IN_REPORT), ['npm test']);
});

test('a gate that failed, then passed in the background while files changed, counts as failed', () => {
  const passedWhileChanging = inBackground(gateRun('passed'), TWO_FILES_CHANGED);
  assert.deepEqual(failedIn([gateRun('failed'), passedWhileChanging], GATE_IN_REPORT), ['npm test']);
});

test('a gate that must pass, as in a clean report, is not a failed one', () => {
  assert.deepEqual(failedIn([gateRun('failed')], proofOf('gates', 'pass', 'npm test')), []);
});
