import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { KaneoError } from '../lib/kaneo.ts';
import { statePaths } from '../lib/paths.ts';
import { testRunLines } from '../lib/team/core/ticket/test-runs.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { sessionTestRuns, tasksOfRole } from '../lib/team/session-test-runs.ts';
import { assertStopped, claimed, count } from './helpers/build-checks.mjs';
import {
  bash, closeBuildRigs, CODE, DONE, GATE, GOOD_WORK, HANG, openBuildRigs, planOf, report, rolesThatRan, SECRET, SKILLS,
  teamScript, TEST,
} from './helpers/build-rig.mjs';
import { commitFiles } from './helpers/card-repo.mjs';
import { RUN_TEST, session } from './helpers/fix-sessions.mjs';
import { longCall, pass, SAYS_WORKING, untilLookOnCard, untilQuietIn } from './helpers/quiet-role.mjs';
import { tempDir } from './helpers/temp-dir.ts';

before(openBuildRigs);
after(closeBuildRigs);

const SESSION = '0b7c6a52-6b1e-4f0e-9c55-1f0f3a1b2c3d';
const STARTED = Date.UTC(2026, 11, 29, 9, 0);
const TWO_LINES = 'first-half\nsecond-half';
const SECRET_PATH = '/work/repo/hidden-path';
const MAY_HIDE = '  (a pipe, ; or line break can hide its result)';

const call = (command, n) => [
  { type: 'assistant', timestamp: '2026-12-29T09:05:00.000Z',
    message: { content: [{ type: 'tool_use', id: `call-${n}`, name: 'Bash', input: { command } }] } },
  { type: 'user', toolUseResult: {}, message: { content: [{ type: 'tool_result', tool_use_id: `call-${n}`, content: 'ok' }] } },
];
const logOfCommands = (...commands) => commands.flatMap(call).map((line) => `${JSON.stringify(line)}\n`).join('');

// `log` null: the session left none.
function runsIn(log, { hasSnapshots = false, ...known } = {}) {
  const home = tempDir('temper-session-tests-');
  const options = { home, env: { HOME: home }, paths: statePaths(home), secrets: () => [SECRET, TWO_LINES, SECRET_PATH] };
  const logs = join(home, '.claude', 'projects', 'app');
  mkdirSync(logs, { recursive: true });
  mkdirSync(options.paths.cards, { recursive: true });
  if (log !== null) writeFileSync(join(logs, `${SESSION}.jsonl`), log);
  if (hasSnapshots) writeFileSync(roleSessionFiles(options, SESSION).snapshots, '');
  const role = { sessionId: SESSION, worktree: '/work/repo', from: 'the Engineer (task 1)', at: STARTED };
  return sessionTestRuns(options, { ...role, gates: [], tasks: [], report: null, ...known });
}
const commandsOf = ({ runs, problem }) => {
  assert.equal(problem, null);
  return runs.map(({ command }) => command);
};
const reportWith = (...lines) =>
  ['from: engineer', 'to: watcher', 'about: task 1, round 1', 'summary: Built it.', ...lines, 'done'].join('\n');

describe('the test runs of a session', () => {
  const task = (n, proof) => ({ n, tests: [`test/${n}.test.ts`], proof });

  test('hold its gates, and the proof commands and test files of its tasks, but no other command', () => {
    const log = logOfCommands('git status', 'make gate', 'make check-a', 'pnpm check test/1.test.ts', 'make check-b');
    const known = { gates: ['make gate'], tasks: [task(1, 'make check-a'), task(2, null)] };
    assert.deepEqual(commandsOf(runsIn(log, known)), ['make gate', 'make check-a', 'pnpm check test/1.test.ts']);
  });

  test('hold the commands that its report gives as proof, also one that hides its result', () => {
    const log = logOfCommands('make red', 'make green | tail -5', 'make other');
    const written = reportWith('test-failed-before-code:', '- make red — it fails', 'test-passed-after-code:', '- make green | tail -5 — it passes',
      'files:', '- make other — not a proof');
    const { runs } = runsIn(log, { report: written });
    assert.deepEqual(runs.map(({ command, isHidden }) => [command, isHidden]), [['make red', false], ['make green | tail -5', true]]);
    assert.deepEqual(commandsOf(runsIn(log, { report: written.replace('\ndone', '') })), []);
  });

  test('hold what QA ran for each criterion or step, but not what it only looked at', () => {
    const log = logOfCommands('make up', 'docker compose run --rm e2e', 'bin/links stats', 'cat clicks.txt', 'ls shots');
    const written = ['from: qa', 'to: watcher', 'about: the whole card, round 1', 'summary: Ran the test.', 'result: pass', 'criteria:',
      '- J1.1 pass — ran `docker compose run --rm e2e`, `bin/links stats`, `cat clicks.txt` — saw `3 passed`',
      '- J1.2 pass — looked at `ls shots` — saw a list', 'done'].join('\n');
    assert.deepEqual(commandsOf(runsIn(log, { report: written })), ['docker compose run --rm e2e', 'bin/links stats']);
  });

  test('do not hold what a report gives as evidence, unless it is a test anyway', () => {
    const log = logOfCommands('git log --oneline -1', 'make evidence', 'make red', 'npm test');
    const written = reportWith('reproduce: make red — it fails', 'evidence:', '- git log --oneline -1 — one commit',
      '- make evidence — it is there', '- npm test — 1 fail', '- README.md:1 — the title');
    assert.deepEqual(commandsOf(runsIn(log, { report: written })), ['make red', 'npm test']);
  });

  test('have every secret taken out before a command is cut or put on one line', () => {
    const one = runsIn(logOfCommands(`npm test -- ${TWO_LINES}`, `npm test -- ${'x'.repeat(290)}${SECRET}`));
    const [first, second] = testRunLines(one, STARTED);
    assert.equal(first, `09:05  passed     npm test -- ***${MAY_HIDE}`);
    assert.doesNotMatch(JSON.stringify(one) + second, /half|hunter/);
  });

  test('show the worktree as a dot, once every secret is taken out', () => {
    const log = logOfCommands(`cd /work/repo; npm test -- ${'x'.repeat(270)} last`, `npm test ${SECRET_PATH}`);
    const one = runsIn(log);
    assert.match(testRunLines(one, STARTED)[0], /passed {5}cd \.; npm test -- x+ last {2}\(/);
    assert.equal(one.runs[1].command, 'npm test ***');
  });

  test('leave out a command that a hook refused before it started', () => {
    const [started, answered] = call('npm test', 'refused');
    const refused = { type: 'tool_result', tool_use_id: 'call-refused', is_error: true, content: 'PreToolUse:Bash hook error: not allowed' };
    const lines = [started, { ...answered, message: { content: [refused] } }];
    const log = lines.map((line) => `${JSON.stringify(line)}\n`).join('') + logOfCommands(RUN_TEST);
    assert.deepEqual(commandsOf(runsIn(log)), [RUN_TEST]);
  });

  test('are none, and no problem, when it left no log and ran no command', () => {
    assert.deepEqual(commandsOf(runsIn(null)), []);
  });

  for (const [what, log, options, problem] of [
    ['is gone, though it ran a command', null, { hasSnapshots: true }, /^The log of this session can't be read: no log for session .*\.$/],
    ['is empty', '', {}, /^The log of this session can't be read: .* has no readable line\.$/],
    ['is damaged', 'not json\n{}\n', {}, /^The log of this session can't be read: .* is not a JSON object\.$/],
  ]) {
    test(`say why its log can't be read when it ${what}`, () => {
      const one = runsIn(log, options);
      assert.deepEqual(one.runs, []);
      assert.match(one.problem, problem);
    });
  }

  test('are listed beside one command that is too deeply nested to follow, and say so', () => {
    const one = runsIn(logOfCommands(RUN_TEST, `${'npx '.repeat(20_000)}npm test`));
    assert.deepEqual(one.runs.map(({ command }) => command), [RUN_TEST]);
    assert.equal(one.problem, "Some commands can't be read, so a test run may be missing.");
  });

  test('are looked for by the one task of a role, or by all of them for the whole card', () => {
    const plan = { tasks: [task(1, 'make check-a'), task(2, 'make check-b')], docsCriteria: [] };
    const numbers = (of, ref) => tasksOfRole(of, ref).map(({ n }) => n);
    assert.deepEqual([numbers(plan, 2), numbers(plan, 'card'), numbers(null, 1)], [[2], [1, 2], []]);
  });
});

const ENGINEER = 'the Engineer (task 1)';
const SECOND_TRY = 'the Engineer (task 1, try 2 of 2)';
const PLAN = '.scratch/kan-1-export-csv/plan.md';
const COMPOSE = 'docker compose run --rm e2e | tail -5';
const CRASHES = { exit: 3 };
const DAMAGED = { transcript: 'not json\n{}\n' };

// What the ticket lists: for each session who ran it, and its lines without their times.
function listed(t) {
  const sessions = t.comment('TEST RUNS').matchAll(/^\d\d:\d\d, (?<who>.*):\n(?<fence>`{3,})text\n(?<lines>[^]*?)\n\k<fence>$/gm);
  return [...sessions].map(({ groups: { who, lines } }) => [who, ...lines.split('\n').map((line) => line.replace(/^\d\d:\d\d {2}/, ''))]);
}
const failed = (command) => `failed     ${command}`;
const passed = (command) => `passed     ${command}`;
const secondTryStarts = (t) => t.pollUntil(() => rolesThatRan(t).filter((who) => who === 'engineer 1').length === 2, 'the second try');

// An action that a session does after its runs, so that a test can wait until they are in its log.
function markerOfRuns() {
  const file = join(tempDir('temper-ran-all-'), 'ran-all');
  return { ranAll: { sh: `touch '${file}'` }, untilRanAll: (t) => t.pollUntil(() => existsSync(file), 'the role to run them all') };
}

describe('the ticket lists the test runs', { concurrency: 3 }, () => {
  test('of every role of a whole Story, each once though Kaneo refuses a write, and without secrets', async () => {
    const withSecret = `node --test ${TEST} '${SECRET}'`;
    const [writeTest, ...rest] = GOOD_WORK['engineer 1'];
    const t = await claimed({ work: { 'engineer 1': session(writeTest, bash(withSecret), ...rest) } });
    const { board } = t.ctx;
    const { comment } = board;
    let refusals = 0;
    board.comment = async (cardId, text) => {
      if (text.includes('**TEST RUNS**') && refusals === 0) {
        refusals += 1;
        throw new KaneoError({ status: 503, code: 'DOWN', message: 'Kaneo is down' });
      }
      return comment(cardId, text);
    };
    await t.pollUntil((said) => said === 'finished', 'the build to finish', { retryOutages: true });
    assert.equal(refusals, 1);
    assert.deepEqual(t.needsYou(), []);
    assert.deepEqual(listed(t), [
      [ENGINEER, failed(`node --test ${TEST} '***'`), failed(RUN_TEST), passed(RUN_TEST)],
      ['QA', failed('bin/export-csv rows.json'), failed('bin/export-csv commas.json')],
      ['the Check', passed(GATE)],
    ]);
  });

  test('of a try whose report was refused for its proof command, and of the second try', async () => {
    const [writeTest, runTest, writeCode, , commitIt] = GOOD_WORK['engineer 1'];
    const refused = report(0, [TEST, TEST], [`node --test ${TEST} — 3 pass`, `${COMPOSE} — 1 pass`]);
    const { ranAll, untilRanAll } = markerOfRuns();
    const t = await claimed({ work: { 'engineer 1': [
      session(writeTest, runTest, writeCode, bash(COMPOSE), commitIt, refused),
      [...SKILLS, bash(RUN_TEST), ranAll, HANG],
    ] } });
    await untilRanAll(t);
    assert.match(t.comment('REPORTS'), /^report not accepted: .*a proof command must show its own result/m);
    assert.deepEqual(listed(t), [[ENGINEER, failed(RUN_TEST), `${passed(COMPOSE)}${MAY_HIDE}`]]);
    await t.build.stop(t.ctx, 'The watcher was told to stop.');
    assert.deepEqual(listed(t).slice(1), [[SECOND_TRY, passed(RUN_TEST)]]);
  });

  test('of a role that crashes, also one that is a test only because the plan names its file', async () => {
    const onlyByPlan = `make check-a ${TEST}`;
    const t = await claimed({ work: { 'engineer 1': [[...SKILLS, bash(RUN_TEST), bash(onlyByPlan), CRASHES], [HANG]] } });
    await secondTryStarts(t);
    assert.deepEqual(listed(t), [[ENGINEER, failed(RUN_TEST), failed(onlyByPlan)]]);
  });

  test("or says that a log can't be read, and the card goes on to its second try and its end", async () => {
    const t = await claimed({ work: { 'engineer 1': [[DAMAGED, CRASHES], [DAMAGED, DONE]] } });
    await assertStopped(t, /could not check its report/);
    const unread = "The log of this session can't be read: the session's log has a line that is not a JSON object.";
    assert.deepEqual(listed(t), [[ENGINEER, unread], [SECOND_TRY, unread]]);
  });

  test('of a look by the Investigator, with a gate and one that only the plan makes a test, but not its evidence', async () => {
    const onlyByPlan = `make check-a ${TEST}`;
    const t = await claimed();
    const call = longCall(t);
    t.script(teamScript('KAN-1', { work: {
      'engineer 1': [call.action, HANG],
      'investigator 1': [bash(RUN_TEST), bash(onlyByPlan), bash(GATE), ...SAYS_WORKING],
    } }));
    await untilQuietIn(t, call);
    pass(t, 15);
    await untilLookOnCard(t);
    const from = `the Investigator, about ${ENGINEER}`;
    assert.deepEqual(listed(t), [[from, failed(RUN_TEST), failed(onlyByPlan), passed(GATE)]]);
  });
});

describe('an Engineer that was cut off when temper stopped has its test runs listed once', { concurrency: 3 }, () => {
  const ONLY_IN_PLAN = 'make check-a';
  const planWith = (proof) => planOf({ code: CODE, test: TEST, criteria: 'C1, C2' }).replace(/^- Proof: .*$/m, `- Proof: ${proof}`);

  // As when temper alone is killed, once the Engineer has run a test, the proof command and a gate.
  async function restarted(change) {
    const { ranAll, untilRanAll } = markerOfRuns();
    const runs = [RUN_TEST, ONLY_IN_PLAN, GATE].map(bash);
    const t = await claimed({ work: { 'engineer 1': [...runs, ranAll, HANG] } });
    await untilRanAll(t);
    change(t);
    t.ctx.host.fetch();
    const { build } = t;
    await t.claim();
    t.build = build; // its session is still there to be closed
    assert.equal(await t.column(), 'Blocked');
    assert.equal(count(t.comment('REPORTS'), '\nwas cut off, as temper stopped'), 1);
    return t;
  }

  test('with the proof command that only its plan names, and the gate', async () => {
    const t = await restarted(({ worktree }) => commitFiles(worktree, { [PLAN]: planWith(ONLY_IN_PLAN) }));
    assert.deepEqual(listed(t), [[ENGINEER, failed(RUN_TEST), failed(ONLY_IN_PLAN), passed(GATE)]]);
  });

  test('without the proof command when its plan can no longer be read', async () => {
    const t = await restarted(({ worktree }) => commitFiles(worktree, { [PLAN]: '### Task 1: Write it\n' }));
    assert.deepEqual(listed(t), [[ENGINEER, failed(RUN_TEST), passed(GATE)]]);
  });

  test('without the gate when the settings can no longer be read, which stops the card as before', async () => {
    const t = await restarted((rig) => rig.pushFiles({ '.claude/temper.md': '- Install: none\n' }));
    assert.deepEqual(listed(t), [[ENGINEER, failed(RUN_TEST)]]);
    assert.match(t.needsYou().at(-1), /The repo is not ready for temper:\n```text\n.*no "- Gates:" line/);
  });
});
