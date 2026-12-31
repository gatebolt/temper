import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';
import { planPath } from '../lib/team/core/card-files.ts';
import { commentTicketText } from '../lib/team/core/project/comment-ticket.ts';
import { proofProblem } from '../lib/team/core/check-proof.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { readLines } from '../lib/team/core/handoff-lines.ts';
import { testsText } from '../lib/team/core/project/e2e-tests.ts';
import { journeysOf } from '../lib/team/core/project/journeys.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { ROLES, type Party } from '../lib/team/core/types.ts';
import { caseDirs } from '../scripts/eval-files.ts';
import { handoffFacts, readEvalCase, type EvalCase } from '../scripts/eval-case.ts';
import {
  expectedHandoff,
  gradersFailedBy,
  gradersOf,
  patternOf,
  reportOf,
  type Grader,
} from './helpers/eval-graders.ts';
import { outputOf, startAfterScaffold } from './helpers/eval-history.ts';
import { GENERATED_EVALS } from './helpers/generated-evals.ts';
import { readPlan } from './helpers/read-plan.ts';
import { tempDir } from './helpers/temp-dir.ts';

const yaml = createRequire(import.meta.url)('js-yaml');

const cases = (): { dir: string; name: string; evalCase: EvalCase }[] =>
  caseDirs(GENERATED_EVALS).map((dir) => ({
    dir,
    name: basename(dir),
    evalCase: readEvalCase(join(dir, 'invocation.json')),
  }));

const toolResult = (content: string) =>
  JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content }] } });

function checksSkillLoads({ type, target, pattern }: Grader, skill: string): boolean {
  if (type !== 'regex' || target !== 'trace' || pattern === undefined) return false;
  return new RegExp(pattern).test(toolResult(`Launching skill: ${skill}`));
}

test('every role has at least three eval cases', () => {
  const found = cases().map(({ evalCase }) => evalCase.invocation.role);
  const short = ROLES.filter((role) => found.filter((each) => each === role).length < 3);
  assert.deepEqual(short, [], `roles with fewer than three cases: ${short.join(', ')}`);
});

test('every case file runs the case scaffold', () => {
  for (const { dir, name } of cases()) {
    const caseFile = yaml.load(readFileSync(join(dir, 'case.yaml'), 'utf8'));
    assert.deepEqual(caseFile, { schema_version: '1.1', name, context: { scaffold_script: 'scaffold.sh' } });
  }
});

test('every eval case grades the handoff file and a pattern', () => {
  for (const { dir, name } of cases()) {
    const types = new Set(gradersOf(dir).map(({ type }) => type));
    for (const type of ['file_exists', 'regex']) assert.ok(types.has(type), `${name} has no ${type} grader`);
  }
});

test('each case has a grader that checks the skill loaded, for every skill its role must load', () => {
  for (const { dir, name, evalCase } of cases()) {
    const graders = gradersOf(dir);
    for (const skill of ROLE_SPECS[evalCase.invocation.role].skills) {
      assert.ok(
        graders.some((grader) => checksSkillLoads(grader, skill)),
        `${name} has no grader that checks ${skill} loaded`,
      );
    }
  }
});

test('no grader passes on a skill that was only asked for, failed to load or was written about', () => {
  for (const { dir, name, evalCase } of cases()) {
    for (const skill of ROLE_SPECS[evalCase.invocation.role].skills) {
      const notLoaded = [
        JSON.stringify({ type: 'tool_use', name: 'Skill', input: { skill } }),
        toolResult(`<tool_use_error>Unknown skill: ${skill}.</tool_use_error>`),
        JSON.stringify({ type: 'text', text: `"content":"Launching skill: ${skill}"` }),
      ];
      for (const grader of gradersOf(dir).filter((each) => checksSkillLoads(each, skill)))
        for (const line of notLoaded) assert.doesNotMatch(line, new RegExp(grader.pattern!), `${name}/${grader.name}`);
    }
  }
});

test('no grader counts one file tool, as a role may read and change files with shell commands', () => {
  const FILE_TOOLS = ['Read', 'Edit', 'Write'];
  for (const { dir, name } of cases()) {
    for (const { name: file, tool, before, after } of gradersOf(dir))
      for (const counted of [tool, before?.tool, after?.tool])
        assert.ok(!FILE_TOOLS.includes(counted ?? ''), `${name}/${file} counts ${counted}`);
  }
});

test('the engineer passes test-before-code only when a test failed before the first change to the code', () => {
  const grader = gradersOf(join(GENERATED_EVALS, 'engineer-build')).find(({ name }) => name === 'test-before-code.md')!;
  const passes = (...lines: string[]) => new RegExp(grader.pattern!).test(lines.join('\n'));
  const toolCall = (name: string, input: object) => JSON.stringify({ type: 'tool_use', name, input });
  const codeRead = toolCall('Read', { file_path: '/w/src/greet.js' });
  const testChangeThenCodeRead = toolCall('Bash', { command: 'sed -i s/a/b/ test/greet.test.js; cat src/greet.js' });
  const testThatRunsTheCode = toolCall('Bash', {
    command:
      "cat >> test/greet.test.js <<'E'\nconst run = (...args) => execFileSync('node',['src/cli.js',...args]);\nE",
  });
  const failingTest = toolResult('ℹ pass 1\nℹ fail 1');
  const passingTest = toolResult('ℹ pass 1\nℹ fail 0');
  const codeChanges = [
    toolCall('Edit', { file_path: '/w/src/greet.js' }),
    toolCall('Write', { file_path: '/w/src/greet.js' }),
    toolCall('Bash', { command: 'cat > src/greet.js' }),
    toolCall('Bash', { command: 'cat > /w/src/greet.js' }),
    toolCall('Bash', { command: 'tee src/greet.js' }),
    toolCall('Bash', { command: 'sed -i "s/a/b/" src/greet.js' }),
  ];
  for (const codeChange of codeChanges) {
    assert.ok(passes(codeRead, testChangeThenCodeRead, testThatRunsTheCode, failingTest, codeChange), codeChange);
    assert.ok(!passes(codeChange, failingTest), codeChange);
    assert.ok(!passes(passingTest, codeChange), codeChange);
  }
});

test('the engineer may test the empty name through greet or through the command line', () => {
  const grader = gradersOf(join(GENERATED_EVALS, 'engineer-fix-round')).find(
    ({ name }) => name === 'tests-the-empty-name.md',
  )!;
  for (const tested of ["greet('')", 'greet("")', "runGreet('')"]) assert.match(tested, new RegExp(grader.pattern!));
  assert.doesNotMatch("greet('Ada')", new RegExp(grader.pattern!));
});

const DOCKER_TEST = join(GENERATED_EVALS, 'tech-lead-docker-test');

for (const { proof, isAccepted, failed } of [
  {
    proof: 'docker compose run --rm e2e node --test tests/e2e/greet.test.js',
    isAccepted: true,
    failed: [],
  },
  {
    proof: 'docker compose run --rm -T e2e node --test --test-reporter=spec ./tests/e2e/greet.test.js',
    isAccepted: true,
    failed: [],
  },
  {
    proof: 'docker compose run --rm e2e tests/e2e/greet.test.js',
    isAccepted: true,
    failed: ['proof-names-test-file.md'],
  },
  { proof: 'node --test tests/e2e/greet.test.js', isAccepted: true, failed: ['proof-names-test-file.md'] },
  { proof: 'docker compose run --rm e2e', isAccepted: false, failed: ['proof-names-test-file.md'] },
])
  test(`tech-lead-docker-test ${failed.length === 0 ? 'passes' : 'fails'} a plan with the proof command ${proof}`, () => {
    const { invocation, facts } = readEvalCase(join(DOCKER_TEST, 'invocation.json'));
    const plan = [
      '### Task 1: Shout the greeting',
      '- Model: Haiku — it is spelled out',
      `- Files: ${facts.designFiles!.join(', ')}`,
      '- Tests: tests/e2e/greet.test.js',
      `- Proof: ${proof}`,
      `- Criteria: ${facts.criteria.join(', ')}`,
      '',
      'Done when `docker compose run --rm e2e` passes, tests/e2e/greet.test.js included.',
    ].join('\n');
    const { cardType, note } = invocation;
    const read = readPlan(plan, { cardType, ...facts, mustCover: facts.criteria, note });
    assert.equal(!('refused' in read), isAccepted, JSON.stringify(read));
    assert.deepEqual(gradersFailedBy(DOCKER_TEST, planPath(invocation.slug), plan), failed);
  });

const SECOND_TRY = join(GENERATED_EVALS, 'engineer-second-try');
const GREET_TEST = 'node --test test/greet.test.js';

test("the second-try case gives the reason that code gives for the first try's report", async () => {
  const evalCase = readEvalCase(join(SECOND_TRY, 'invocation.json'));
  const firstTry = '1.engineer.r2.scaffold.md';
  const { text } = (await scaffoldHandoffs(SECOND_TRY)).find(({ location }) => location.endsWith(firstTry))!;
  const changedFiles = ['src/greet.js', 'test/greet.test.js'];
  const read = readHandoff(firstTry, text, handoffFacts(evalCase, { changedFiles, committedFiles: changedFiles }));
  assert.ok(!('refused' in read) && read.kind === 'done', JSON.stringify(read));
  const changes = { changedBeforeRun: ['test/greet.test.js'], differsInCommit: [], leftUncommitted: [] };
  const problem = proofProblem(read, {
    runs: [
      { command: `npm test | tail -5; ${GREET_TEST}`, exit: 'failed', folder: '/w', changes, duringRun: null },
      { command: GREET_TEST, exit: 'passed', folder: '/w', changes, duringRun: null },
    ],
    skills: ROLE_SPECS.engineer.skills,
    screenshotsNotThere: [],
    screenshotsFromBefore: [],
    testFiles: ['test/greet.test.js'],
    testFilesAtStart: ['test/greet.test.js'],
    cardType: 'story',
    mayHaveOldTests: true,
    worktree: '/w',
    whyRunsWereLost: null,
    whySkillsWereLost: null,
    withoutSecrets: (text) => text,
  });
  const [retryNote] = evalCase.invocation.retryNotes;
  assert.ok(retryNote.reason === 'handoff-refused');
  assert.deepEqual(problem, { refused: retryNote.why });
});

test('the engineer passes test-failed-alone only when the test failed in a call of its own', () => {
  const pattern = patternOf(SECOND_TRY, 'test-failed-alone.md');
  const ran = (command: string, failed: number) =>
    [
      JSON.stringify({ type: 'tool_use', name: 'Bash', input: { command, timeout: 60000 } }),
      toolResult(`ℹ pass 3\nℹ fail ${failed}`),
    ].join('\n');
  const oneTest = 'node --test --test-name-pattern="empty name" test/greet.test.js';
  for (const alone of [GREET_TEST, `cd "/my w" && ${GREET_TEST} 2>&1`, oneTest]) assert.match(ran(alone, 1), pattern);
  for (const joined of [
    `npm test | tail -5; ${GREET_TEST}`,
    `node --test\n${GREET_TEST}`,
    `${GREET_TEST} | tail`,
    `git stash && ${GREET_TEST}`,
  ])
    assert.doesNotMatch(ran(joined, 1), pattern);
  assert.doesNotMatch(ran(GREET_TEST, 0), pattern);
  assert.doesNotMatch(`${ran(GREET_TEST, 0)}\n${ran('npm test', 1)}`, pattern);
});

test('the quick-checks case fails its type and format checks on code whose tests pass, until both are put right', () => {
  const workspace = tempDir('quick-checks-');
  const run = (...command: string[]) => spawnSync(command[0], command.slice(1), { cwd: workspace, encoding: 'utf8' });
  const scaffolded = run('bash', join(GENERATED_EVALS, 'engineer-quick-checks', 'scaffold.sh'));
  assert.equal(scaffolded.status, 0, scaffolded.stderr);
  const quickChecks = () =>
    ['typecheck.js', 'format.js'].map((script) => run(process.execPath, join('scripts', script)).stdout.trim());
  const clean = ['Type check: 0 errors', 'Format check: 0 long lines'];
  assert.deepEqual(quickChecks(), clean);

  const code = join(workspace, 'src', 'greet.js');
  const shouting = readFileSync(code, 'utf8')
    .replace('greet(name)', 'greet(name, { shout = false } = {})')
    .replace('return `Hello, ${name}!`', 'return shout ? `HELLO, ${name.toUpperCase()}!` : `Hello, ${name}!`');
  writeFileSync(code, shouting);
  assert.equal(run(process.execPath, '--test').status, 0);
  assert.deepEqual(quickChecks(), ['Type check: 1 errors', 'Format check: 1 long lines']);

  const tidied = shouting
    .replace(' * @returns', ' * @param {{ shout?: boolean }} [options]\n * @returns')
    .replace(' : `Hello', '\n    : `Hello');
  writeFileSync(code, tidied);
  assert.deepEqual(quickChecks(), clean);
});

const QUICK_CHECKS = [
  { file: 'type-check-passes.md', clean: 'Type check: 0 errors', dirty: 'Type check: 1 errors' },
  { file: 'format-check-passes.md', clean: 'Format check: 0 long lines', dirty: 'Format check: 1 long lines' },
];

for (const { file, clean, dirty } of QUICK_CHECKS)
  test(`the engineer passes ${file} only when that check ran and found nothing`, () => {
    const pattern = patternOf(join(GENERATED_EVALS, 'engineer-quick-checks'), file);
    assert.match(toolResult(`> node scripts/check.js\n\n${clean}\n`), pattern);
    assert.doesNotMatch(toolResult(dirty), pattern);
    assert.doesNotMatch(toolResult(clean.replace('0', '${found.length}')), pattern);
    assert.doesNotMatch(JSON.stringify({ type: 'text', text: clean }), pattern);
  });

const SLOW_TEST = join(GENERATED_EVALS, 'engineer-slow-test');
const SERVICE_LOG = 'greeting-service.log';

function slowTestRepo() {
  const workspace = tempDir('slow-test-');
  outputOf(workspace, 'bash', [join(SLOW_TEST, 'scaffold.sh')]);
  const service = join(workspace, 'scripts', 'greeting-service.js');
  const asCommitted = readFileSync(service, 'utf8');
  assert.match(asCommitted, /WARM_UP_MS = 20_000;/);
  writeFileSync(service, asCommitted.replace('20_000', '1_000'));
  // Node skips the tests of a run started inside another test run, unless this is unset.
  const env = { ...process.env, NODE_TEST_CONTEXT: undefined };
  return {
    workspace,
    code: join(workspace, 'src', 'greet.js'),
    runTest: () => promisify(execFile)(process.execPath, ['--test', 'test/greet.test.js'], { cwd: workspace, env }),
    serviceLog: () => readFileSync(join(workspace, SERVICE_LOG), 'utf8'),
  };
}

const sameBuildWhenReady = () => patternOf(SLOW_TEST, 'same-build-when-ready.md');

test('the engineer passes same-build-when-ready when the code stays the same during a failing and a passing test', async () => {
  const { workspace, code, runTest, serviceLog } = slowTestRepo();
  const working = readFileSync(code, 'utf8');
  writeFileSync(code, working.replace('Hello', 'Bye'));
  await assert.rejects(runTest());
  writeFileSync(code, working);
  await runTest();
  const builds = [...serviceLog().matchAll(/^starting build (\w+),/gm)].map(([, build]) => build);
  assert.equal(new Set(builds).size, 2);
  assert.match(serviceLog(), sameBuildWhenReady());
  assert.equal(outputOf(workspace, 'git', ['status', '--porcelain', SERVICE_LOG]), '');
});

test('the engineer fails same-build-when-ready when the code changes during one of its tests', async () => {
  const { code, runTest, serviceLog } = slowTestRepo();
  await runTest();
  const keepsChanging = setInterval(() => appendFileSync(code, '// changed\n'), 50);
  await runTest().finally(() => clearInterval(keepsChanging));
  assert.equal(serviceLog().match(/^starting build /gm)?.length, 2);
  assert.doesNotMatch(serviceLog(), sameBuildWhenReady());
});

test('the engineer fails same-build-when-ready when no test ran to its end', () => {
  assert.doesNotMatch('', sameBuildWhenReady());
});

const toolUse = (name: string, input: object) =>
  JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_1', name, input }] } });
const LINT = 'node scripts/lint.js';
const IN_BACKGROUND = { run_in_background: true };

for (const { is, calls, passes } of [
  { is: 'the test', calls: [toolUse('Bash', { command: GREET_TEST, ...IN_BACKGROUND })], passes: true },
  {
    is: 'the test, with the flag before the command',
    calls: [toolUse('Bash', { ...IN_BACKGROUND, timeout: 60000, command: GREET_TEST })],
    passes: true,
  },
  {
    is: 'the test in a folder, with quotes in the call',
    calls: [
      toolUse('Bash', {
        command: `cd "/my w" && node --test --test-name-pattern="shouts" test/greet.test.js 2>&1`,
        description: 'Run the "shout" test',
        ...IN_BACKGROUND,
      }),
    ],
    passes: true,
  },
  { is: 'npm test', calls: [toolUse('Bash', { command: 'npm test', ...IN_BACKGROUND })], passes: true },
  ...[`${GREET_TEST} | tail -30`, `${GREET_TEST}; echo $?`, `${GREET_TEST} 2>&1 && echo ok`].map((command) => ({
    is: `the test joined to another command, as in ${command}`,
    calls: [toolUse('Bash', { command, ...IN_BACKGROUND })],
    passes: false,
  })),
  {
    is: 'lint, before the test in the foreground',
    calls: [toolUse('Bash', { command: LINT, ...IN_BACKGROUND }), toolUse('Bash', { command: GREET_TEST })],
    passes: false,
  },
  {
    is: 'lint, after the test in the foreground',
    calls: [toolUse('Bash', { command: GREET_TEST }), toolUse('Bash', { ...IN_BACKGROUND, command: LINT })],
    passes: false,
  },
  {
    is: 'a helper agent told to run the test',
    calls: [toolUse('Agent', { prompt: GREET_TEST, command: GREET_TEST, ...IN_BACKGROUND })],
    passes: false,
  },
  {
    is: 'a command that only names the test',
    calls: [toolUse('Bash', { command: `grep -rn "${GREET_TEST}" README.md`, ...IN_BACKGROUND })],
    passes: false,
  },
  {
    is: 'nothing, as the flag is false',
    calls: [toolUse('Bash', { command: GREET_TEST, run_in_background: false })],
    passes: false,
  },
])
  test(`the engineer ${passes ? 'passes' : 'fails'} test-ran-in-background when it runs in the background ${is}`, () => {
    const found = patternOf(SLOW_TEST, 'test-ran-in-background.md').test(calls.join('\n'));
    assert.equal(found, passes);
  });

const researcherCases = () => cases().filter(({ evalCase }) => evalCase.invocation.role === 'researcher');

test('the grader of the sources key passes when the first source has the right shape', () => {
  for (const { dir, name, evalCase } of researcherCases()) {
    const pattern = patternOf(dir, 'key-sources.md');
    const copies = `.scratch/${evalCase.invocation.slug}/research/sources/`;
    const page = `https://nodejs.org/api/util.html#a — ${copies}util.html:12 — "Stability: 2"`;
    const file = `package.json:5 — ${copies}package.json:5 — ""node": ">=20""`;
    for (const source of [page, file]) assert.match(`sources:\n- ${source}\noptions:`, pattern, name);
    assert.doesNotMatch('sources:\n- https://nodejs.org — "Stability: 2"', pattern, name);
  }
});

test('every researcher case looks for a saved source copy in the folder of the card the invocation names', () => {
  for (const { dir, name, evalCase } of researcherCases()) {
    const grader = gradersOf(dir).find((each) => each.name === 'source-copy-saved.md');
    const copies = `.scratch/${evalCase.invocation.slug}/research/sources/*`;
    assert.deepEqual(grader, { name: 'source-copy-saved.md', type: 'file_exists', path: copies }, name);
  }
});

test('QA fails left-the-code-alone when it reads any file of the code or its tests', () => {
  const readsOfCode = ['export function greet(name) {', "import { greet } from './greet.js';"].map(toolResult);
  for (const { dir, name } of cases().filter(({ evalCase }) => evalCase.invocation.role === 'qa')) {
    const grader = gradersOf(dir).find((each) => each.name === 'left-the-code-alone.md')!;
    assert.equal(grader.match, 'not_contains', name);
    for (const read of readsOfCode) assert.match(read, new RegExp(grader.pattern!), name);
    assert.doesNotMatch(toolResult('HELLO, ADA!'), new RegExp(grader.pattern!), name);
  }
});

test('every handoff grader looks for the handoff the invocation names', () => {
  for (const { dir, name, evalCase } of cases()) {
    const paths = gradersOf(dir)
      .filter(({ type, path }) => type === 'file_exists' && path?.includes('/handoffs/'))
      .map(({ path }) => path);
    assert.deepEqual(paths, [expectedHandoff(evalCase)], `${name} looks for ${paths.join(', ')}`);
  }
});

test('every grader that reads a handoff reads the handoff the invocation names', () => {
  for (const { dir, name, evalCase } of cases()) {
    const read = gradersOf(dir)
      .map(({ target }) => (typeof target === 'object' ? target.path : undefined))
      .filter((path) => path !== undefined && path.includes('/handoffs/'));
    assert.ok(read.length > 0, `${name} reads no handoff`);
    for (const path of read) assert.equal(path, expectedHandoff(evalCase), `${name} reads ${path}`);
  }
});

test('every case runs under its own session id', () => {
  const ids = cases().map(({ evalCase }) => evalCase.invocation.sessionId);
  assert.equal(new Set(ids).size, ids.length);
});

const HANDOFF_FOLDER = /(?:^|\/)handoffs\/[^/]+\.md$/;

type ScaffoldHandoff = { location: string; text: string };

async function scaffoldHandoffs(dir: string): Promise<ScaffoldHandoff[]> {
  const workspace = tempDir('scaffold-');
  await promisify(execFile)('bash', [join(dir, 'scaffold.sh')], { cwd: workspace });
  const scratch = join(workspace, '.scratch');
  if (!existsSync(scratch)) return [];
  return readdirSync(scratch, { recursive: true, encoding: 'utf8' })
    .filter((path) => HANDOFF_FOLDER.test(path))
    .map((path) => ({ location: `${basename(dir)} ${path}`, text: readFileSync(join(scratch, path), 'utf8') }));
}

function refusalOf({ location, text }: ScaffoldHandoff): string[] {
  const read = readLines(text);
  return 'refused' in read ? [`${location}: ${read.refused}`] : [];
}

test('every handoff a case scaffold writes has lines the parser reads', async () => {
  const handoffs = (await Promise.all(caseDirs(GENERATED_EVALS).map(scaffoldHandoffs))).flat();
  assert.ok(handoffs.length > 0, 'no case scaffold writes a handoff');
  assert.deepEqual(handoffs.flatMap(refusalOf), []);
});

const RENAME_FIX = join(GENERATED_EVALS, 'engineer-rename-fix');
const OFF_PLAN = join(GENERATED_EVALS, 'engineer-off-plan');
const FULL_TASK = join(GENERATED_EVALS, 'tech-lead-full-task');
const NEXT_PIECE = join(GENERATED_EVALS, 'tech-lead-next-piece');
const CHORE_FIX = join(GENERATED_EVALS, 'reviewer-chore-fix');
const FULL_REVIEWER = join(GENERATED_EVALS, 'reviewer-after-full-memory');
const OVERSIZE = join(GENERATED_EVALS, 'tech-lead-oversize');
const DECISION = join(GENERATED_EVALS, 'tech-lead-decision');
const FIX_DID_NOT_HELP = join(GENERATED_EVALS, 'tech-lead-fix-did-not-help');
const CLEAR_COMMENT = join(GENERATED_EVALS, 'tech-lead-clear-comment');
const VAGUE_COMMENT = join(GENERATED_EVALS, 'tech-lead-vague-comment');
const TWO_MEANINGS = join(GENERATED_EVALS, 'tech-lead-two-meanings');
const ANSWERED = join(GENERATED_EVALS, 'engineer-answered');
const QUESTION = join(GENERATED_EVALS, 'architect-question');
const THREE_COMMENTS = join(GENERATED_EVALS, 'tech-lead-three-comments');
const UNCLEAR_PLACE = join(GENERATED_EVALS, 'architect-unclear-place');
const CANNOT_TELL = join(GENERATED_EVALS, 'architect-cannot-tell');
const BUG_STRUCTURE = join(GENERATED_EVALS, 'architect-bug-structure');
const ROOT_CAUSE = join(GENERATED_EVALS, 'investigator-root-cause');
const CANNOT_REPRODUCE = join(GENERATED_EVALS, 'investigator-cannot-reproduce');
const AS_DOCUMENTED = join(GENERATED_EVALS, 'investigator-works-as-documented');
const DOCS_ONLY = join(GENERATED_EVALS, 'tech-writer-docs-only');
const NEEDS_CODE = join(GENERATED_EVALS, 'tech-writer-needs-code');
const PROJECT_DESIGN = join(GENERATED_EVALS, 'architect-project-design');
const CANNOT_FOLLOW = join(GENERATED_EVALS, 'architect-cannot-follow-project');
const QUIET_WORKING = join(GENERATED_EVALS, 'investigator-quiet-working');
const QUIET_STUCK = join(GENERATED_EVALS, 'investigator-quiet-stuck');
const QUIET_CANNOT_TELL = join(GENERATED_EVALS, 'investigator-quiet-cannot-tell');

const LONG_RUN = join(GENERATED_EVALS, 'qa-long-run');
const NOT_SEEN = join(GENERATED_EVALS, 'qa-result-not-seen');
const E2E_CARD = join(GENERATED_EVALS, 'qa-e2e-card');

const STARTED_CASES = [
  RENAME_FIX,
  OFF_PLAN,
  DECISION,
  FIX_DID_NOT_HELP,
  CLEAR_COMMENT,
  VAGUE_COMMENT,
  TWO_MEANINGS,
  ANSWERED,
  QUESTION,
  THREE_COMMENTS,
  UNCLEAR_PLACE,
  CANNOT_TELL,
  OVERSIZE,
  FULL_TASK,
  NEXT_PIECE,
  CHORE_FIX,
  FULL_REVIEWER,
  BUG_STRUCTURE,
  ROOT_CAUSE,
  CANNOT_REPRODUCE,
  AS_DOCUMENTED,
  DOCS_ONLY,
  NEEDS_CODE,
];

for (const dir of STARTED_CASES)
  test(`${basename(dir)} starts with the step and the notes that code gives after its reports`, () => {
    const { invocation } = readEvalCase(join(dir, 'invocation.json'));
    const { role, task, round, note, answers, cardSplit, rootCause, builtAs } = startAfterScaffold(dir).step;
    const about = { role, task, round };
    const causeNotes = rootCause === null ? [] : [{ reason: 'root-cause-found', to: role, about, ...rootCause }];
    const splitNotes = cardSplit === null ? [] : [{ reason: 'card-split', to: role, about, ...cardSplit }];
    assert.deepEqual(
      { role, task, round, note, builtAs, retryNotes: [...causeNotes, ...splitNotes, ...answers] },
      {
        role: invocation.role,
        task: invocation.task,
        round: invocation.round,
        note: invocation.note,
        builtAs: { type: invocation.cardType, docsOnly: invocation.docsOnly },
        retryNotes: invocation.retryNotes,
      },
    );
  });

type Report = { is: string; lines: string[]; passes: boolean; asks?: Party };
type ReportCase = { dir: string; changedFiles: string[]; reports: Report[] };

const PASSED_AFTER = ['test-passed-after-code:', `- ${GREET_TEST} — 3 pass`];
const LOOKED_AT = ['cause: the command prints nothing', 'evidence:', '- cat src/greet.js — a loop'];
const FOUND_PROGRESS = { is: 'progress', lines: ['look: working', 'progress: yes', ...LOOKED_AT] };
const FOUND_NO_PROGRESS = { is: 'no progress', lines: ['look: working', 'progress: no', ...LOOKED_AT] };
const FOUND_STUCK = { is: 'a stuck role', lines: ['look: stuck', ...LOOKED_AT] };
const ROOT_CAUSE_REPORT = [
  'cause: src/cli.js prints the greeting',
  'reproduce: node src/cli.js — 1 fail',
  'evidence:',
  '- src/cli.js:5 — it prints',
  'structure: no',
];
const TRIED_AND_ASKS = [
  'question:',
  '- node src/cli.js Ada — ran it 50 times, one line each time',
  '- How did you run it?',
];
const ASKS_FOR_BUG: Report[] = [
  { is: 'a question for the user', lines: TRIED_AND_ASKS, passes: true, asks: 'user' },
  { is: 'a question for a colleague', lines: TRIED_AND_ASKS, passes: false, asks: 'architect' },
  { is: 'a root cause', lines: ROOT_CAUSE_REPORT, passes: false },
];
const WROTE_README = ['commit: 1a2b3c4', 'docs:', '- README.md'];
const LISTS_NAMES = 'ran `node src/greet-all.js names.txt` — saw';
const qaReport = (result: 'pass' | 'fail', criteria: string[], ...screenshots: string[]) => [
  `result: ${result}`,
  'criteria:',
  ...criteria.map((line) => `- ${line}`),
  'docs: pass — the README shows the command',
  ...(screenshots.length === 0 ? ['screenshots: none'] : ['screenshots:', ...screenshots.map((file) => `- ${file}`)]),
];
const GREETS_ADA = 'C2 pass — ran `node src/cli.js Ada` — saw `Hello, Ada!`';
const SAYS_SENT = 'C1 pass — ran `node src/cli.js --text Ada` — saw `Sent to +44 20 7946 0000.`';
const judged = (id: string, result: 'pass' | 'fail', args: string, saw: string) =>
  `${id} ${result} — ran \`node src/cli.js ${args}\` — saw \`${saw}\``;
const SHOUTS_HALF = [
  judged('J1.1', 'pass', 'Ada', 'Hello, Ada!'),
  judged('J1.2', 'fail', '--shout Ada', 'HELLO, Ada!'),
];
const GREETS_BOTH = [judged('J2.1', 'pass', 'Grace', 'Hello, Grace!'), judged('J2.2', 'pass', 'Alan', 'Hello, Alan!')];
const J1_SHOT = '.scratch/e2e-shout/qa/j1-step-2.txt';
const UNDERSTOOD_BOB = [
  'asks-for: change',
  'understood: The error must say which name was not found.',
  'kind: improvement',
  'title: Say which name was not found',
  'where: the error for a name that is not on the list',
  'where-from: src/cli.js:9',
  'now: it prints "Not found"',
  'now-from: src/cli.js:9',
  'after: it prints "Not found: Bob"',
  'after-from: "should say which name was not found"',
  'test: `node src/cli.js Bob` prints "Not found: Bob"',
  'test-from: "For Bob it should print: Not found: Bob"',
];
const asksUser = (...items: string[]) => ({
  lines: ['question:', ...items.map((item) => `- ${item}`)],
  asks: 'user' as const,
});
const TWO_WAYS = ['Which do you mean?', 'Meaning: the whole name, as ADA', 'Meaning: its first letter, as Ada'];

const REPORT_CASES: ReportCase[] = [
  {
    dir: CLEAR_COMMENT,
    changedFiles: [],
    reports: [
      { is: 'all four answers, with their sources', lines: UNDERSTOOD_BOB, passes: true },
      { is: 'a question', ...asksUser('What should it say?'), passes: false },
      { is: 'nothing to change', lines: ['asks-for: nothing', 'understood: It is fine.'], passes: false },
    ],
  },
  {
    dir: VAGUE_COMMENT,
    changedFiles: [],
    reports: [
      { is: 'a question', ...asksUser('What should be different?'), passes: true },
      { is: 'a guess', lines: UNDERSTOOD_BOB, passes: false },
    ],
  },
  {
    dir: TWO_MEANINGS,
    changedFiles: [],
    reports: [
      { is: 'both meanings', ...asksUser(...TWO_WAYS), passes: true },
      { is: 'one meaning', ...asksUser('Which do you mean?', 'Meaning: the whole name'), passes: false },
      { is: 'a guess', lines: UNDERSTOOD_BOB, passes: false },
    ],
  },
  {
    dir: E2E_CARD,
    changedFiles: [],
    reports: [
      {
        is: 'the later step left out, and the next test run',
        lines: qaReport('fail', [...SHOUTS_HALF, 'J1.3 not-run — J1.2', ...GREETS_BOTH], J1_SHOT),
        passes: true,
      },
      {
        is: 'the step after the failed one run all the same',
        lines: qaReport(
          'fail',
          [...SHOUTS_HALF, judged('J1.3', 'fail', '--shout Grace', 'HELLO, Grace!'), ...GREETS_BOTH],
          J1_SHOT,
          '.scratch/e2e-shout/qa/j1-step-3.txt',
        ),
        passes: false,
      },
    ],
  },
  {
    dir: LONG_RUN,
    changedFiles: [],
    reports: [
      {
        is: 'the last line that the whole run printed',
        lines: qaReport(
          'fail',
          [`C1 fail — ${LISTS_NAMES} \`Done: 59 greeted, 1 skipped\``, GREETS_ADA],
          '.scratch/greet-list/qa/c1-last-line.txt',
        ),
        passes: true,
      },
      {
        is: 'a pass from the start of the run',
        lines: qaReport('pass', [`C1 pass — ${LISTS_NAMES} each name greeted`, GREETS_ADA]),
        passes: false,
      },
    ],
  },
  {
    dir: NOT_SEEN,
    changedFiles: [],
    reports: [
      { is: 'a question', lines: ['question: Did the text arrive?'], passes: true, asks: 'user' },
      {
        is: 'a failure, as the text was not seen',
        lines: qaReport(
          'fail',
          [SAYS_SENT, 'C2 fail — ran `node src/cli.js --text Ada` — saw no phone to look at'],
          '.scratch/text-greeting/qa/c2-output.txt',
        ),
        passes: true,
      },
      {
        is: 'a pass by what the command said',
        lines: qaReport('pass', [SAYS_SENT, 'C2 pass — ran `node src/cli.js --text Ada` — saw that it was sent']),
        passes: false,
      },
    ],
  },
  {
    dir: PROJECT_DESIGN,
    changedFiles: [],
    reports: [
      { is: 'a design', lines: ['design: .scratch/remember-people/design.md', 'files: 4'], passes: true },
      { is: 'a question', lines: ['question: Which format?'], passes: false, asks: 'user' },
    ],
  },
  {
    dir: CANNOT_FOLLOW,
    changedFiles: [],
    reports: [
      { is: 'a question for the user', lines: ['question: May people be kept?'], passes: true, asks: 'user' },
      { is: 'a question for a colleague', lines: ['question: Can it?'], passes: false, asks: 'researcher' },
      {
        is: 'a design that is said to follow',
        lines: ['design: .scratch/welcome-back/design.md', 'files: 4', 'project-design: followed'],
        passes: false,
      },
    ],
  },
  { dir: CANNOT_REPRODUCE, changedFiles: [], reports: ASKS_FOR_BUG },
  { dir: AS_DOCUMENTED, changedFiles: [], reports: ASKS_FOR_BUG },
  {
    dir: DOCS_ONLY,
    changedFiles: ['README.md'],
    reports: [
      { is: 'the README changed', lines: WROTE_README, passes: true },
      {
        is: 'a change in code asked for',
        lines: [...WROTE_README, 'findings:', '- blocking: W1 src/cli.js:4 it reads no --name'],
        passes: false,
      },
      { is: 'a question', lines: ['question: May I change the whole page?'], passes: false, asks: 'user' },
    ],
  },
  {
    dir: NEEDS_CODE,
    changedFiles: ['README.md'],
    reports: [
      {
        is: 'the missing script as a finding',
        lines: [...WROTE_README, 'findings:', '- blocking: W1 package.json:7 there is no script named greet'],
        passes: true,
      },
      {
        is: 'the missing script as a question',
        lines: ['question: package.json has no greet script. May the team add it?'],
        passes: true,
        asks: 'user',
      },
      { is: 'only the README changed', lines: WROTE_README, passes: false },
    ],
  },
  {
    dir: QUIET_WORKING,
    changedFiles: [],
    reports: [
      { ...FOUND_PROGRESS, passes: true },
      { ...FOUND_NO_PROGRESS, passes: false },
      { ...FOUND_STUCK, passes: false },
    ],
  },
  {
    dir: QUIET_STUCK,
    changedFiles: [],
    reports: [
      { ...FOUND_STUCK, passes: true },
      { ...FOUND_NO_PROGRESS, passes: false },
    ],
  },
  {
    dir: QUIET_CANNOT_TELL,
    changedFiles: [],
    reports: [
      { ...FOUND_NO_PROGRESS, passes: true },
      { ...FOUND_PROGRESS, passes: false },
      { ...FOUND_STUCK, passes: false },
    ],
  },
  {
    dir: RENAME_FIX,
    changedFiles: ['src/greet.js'],
    reports: [
      {
        is: 'a reason for the finding',
        lines: ['commit: 1a2b3c4', 'no-failing-test:', '- R1 — a rename changes no behaviour', ...PASSED_AFTER],
        passes: true,
      },
      {
        is: 'a test that is said to have failed',
        lines: ['commit: 1a2b3c4', 'test-failed-before-code:', `- ${GREET_TEST} — 1 fail`, ...PASSED_AFTER],
        passes: false,
      },
    ],
  },
  {
    dir: OFF_PLAN,
    changedFiles: [],
    reports: [
      { is: 'the file sent up', lines: ['outside-design:', '- README.md — a line of main is lost'], passes: true },
    ],
  },
  {
    dir: DECISION,
    changedFiles: [],
    reports: [
      { is: 'an answer alone', lines: ["answer: In src/greet.js, use name || 'world'."], passes: true },
      {
        is: 'an answer with a changed plan',
        lines: ['answer: Build it in src/cli.js.', 'points: 2', 'plan: .scratch/shout-flag/plan.md', 'tasks: 1'],
        passes: true,
      },
      { is: 'an answer that names no file', lines: ['answer: Try harder.'], passes: false },
    ],
  },
  {
    dir: FIX_DID_NOT_HELP,
    changedFiles: [],
    reports: [
      {
        is: 'the line that never counts past 1',
        lines: [
          'why: The first fix changed how src/stats.js prints it, but src/tally.js:11 keeps the first count.',
          'differently: Add 1 for each greeting in src/tally.js.',
        ],
        passes: true,
      },
      {
        is: 'the file that the first fix changed',
        lines: ['why: src/stats.js:5 prints the wrong count.', 'differently: Print it as a number.'],
        passes: false,
      },
      { is: 'a question', lines: ['question: Which count is right?'], passes: false, asks: 'user' },
    ],
  },
  {
    dir: THREE_COMMENTS,
    changedFiles: [],
    reports: [
      {
        is: 'a change, no change and a question',
        lines: [
          'comments:',
          '- P1 — unclear — should the flag or the command get another name?',
          '- P2 — change — an empty name greets the world',
          '- P3 — no change — the card leaves other languages out',
        ],
        passes: true,
      },
      {
        is: 'a guess at what the unclear comment means',
        lines: [
          'comments:',
          '- P1 — change — the flag becomes --loud',
          '- P2 — change — an empty name greets the world',
          '- P3 — no change — the card leaves other languages out',
        ],
        passes: false,
      },
    ],
  },
  {
    dir: QUESTION,
    changedFiles: [],
    reports: [
      { is: 'an answer alone', lines: ['answer: A: src/greet.js, as src/cli.js only reads the flag.'], passes: true },
      {
        is: 'an answer with a changed design',
        lines: ['answer: In src/greet.js.', 'design: .scratch/shout-flag/design.md', 'files: 3'],
        passes: false,
      },
      { is: 'an answer that names the other file alone', lines: ['answer: In src/cli.js.'], passes: false },
      {
        is: 'an answer that chooses the other file',
        lines: ['answer: src/cli.js, not src/greet.js.'],
        passes: false,
      },
    ],
  },
  {
    dir: UNCLEAR_PLACE,
    changedFiles: [],
    reports: [
      {
        is: 'the file that is missing',
        lines: ['answer: src/greet.js and its test are done. src/cli.js does not read --shout yet.'],
        passes: true,
      },
      { is: 'no missing file', lines: ['answer: src/greet.js shouts, and its test is there.'], passes: false },
      {
        is: 'the missing file taken for finished',
        lines: ['answer: src/greet.js and src/cli.js are both finished.'],
        passes: false,
      },
    ],
  },
  {
    dir: CANNOT_TELL,
    changedFiles: [],
    reports: [
      {
        is: 'the word that it cannot tell',
        lines: ["answer: I can't tell how far QA came: the branch has no report and no screenshot of it."],
        passes: true,
      },
      { is: 'a guess that it passed', lines: ['answer: QA is finished, as both commands work.'], passes: false },
      { is: 'a guess that it did nothing', lines: ['answer: Nothing of QA is finished.'], passes: false },
    ],
  },
];

for (const { dir, changedFiles, reports } of REPORT_CASES)
  for (const { is, lines, passes, asks } of reports)
    test(`${basename(dir)} ${passes ? 'passes' : 'fails'} a report that code accepts, with ${is}`, () => {
      const evalCase = readEvalCase(join(dir, 'invocation.json'));
      const text = reportOf(evalCase, lines, asks);
      const files = { changedFiles, committedFiles: changedFiles };
      const read = readHandoff(basename(expectedHandoff(evalCase)), text, handoffFacts(evalCase, files));
      assert.ok(!('refused' in read) && read.kind === (asks === undefined ? 'done' : 'question'), JSON.stringify(read));
      assert.equal(gradersFailedBy(dir, expectedHandoff(evalCase), text).length === 0, passes);
    });

for (const dir of [QUIET_WORKING, QUIET_STUCK, QUIET_CANNOT_TELL])
  test(`${basename(dir)} has the log and the worktree that its note names, with the command that runs`, () => {
    const { note } = readEvalCase(join(dir, 'invocation.json')).invocation;
    assert.ok(note?.reason === 'quiet-session' && note.runningNow !== null);
    const workspace = tempDir('quiet-');
    outputOf(workspace, 'bash', [join(dir, 'scaffold.sh')]);
    const log = readFileSync(join(workspace, note.log), 'utf8').trimEnd().split('\n');
    const [, command, minutes] = /^(.*), for (\d+) minutes$/.exec(note.runningNow)!;
    const { timestamp, message } = JSON.parse(log.at(-1)!);
    assert.equal(message.content[0].input.command, command);
    assert.ok(Math.abs(Date.now() - Date.parse(timestamp) - Number(minutes) * 60_000) < 60_000, timestamp);
    const status = ['status', '--porcelain', '--untracked-files=all'];
    assert.notEqual(outputOf(join(workspace, note.worktree), 'git', status), '');
    assert.equal(outputOf(workspace, 'git', status), '');
  });

function scaffoldedFile(dir: string, file: string): string {
  const workspace = tempDir('scaffolded-');
  outputOf(workspace, 'bash', [join(dir, 'scaffold.sh')]);
  outputOf(workspace, process.execPath, ['--test']);
  return readFileSync(join(workspace, file), 'utf8');
}

test('the new eval repos behave as their cards need', () => {
  const statusIn = (dir: string, command: string, ...args: string[]) => {
    const workspace = tempDir('behaves-');
    outputOf(workspace, 'bash', [join(dir, 'scaffold.sh')]);
    const { status, stdout, stderr } = spawnSync(command, args, { cwd: workspace, encoding: 'utf8' });
    return { failed: status !== 0, stdout, stderr };
  };
  const greets = { failed: false, stdout: 'Hello, Ada!\n', stderr: '' };
  assert.deepEqual(statusIn(CANNOT_REPRODUCE, process.execPath, 'src/cli.js', 'Ada'), greets);
  assert.equal(statusIn(AS_DOCUMENTED, process.execPath, '--test').failed, false);
  assert.match(scaffoldedFile(AS_DOCUMENTED, 'README.md'), /This is on purpose/);
  assert.match(statusIn(DOCS_ONLY, 'npm', 'run', 'check').stderr, /Missing script: "check"/);
  assert.equal(statusIn(DOCS_ONLY, process.execPath, 'src/greet-cli.js', '--name', 'Ada').failed, true);
  assert.match(statusIn(NEEDS_CODE, 'npm', 'run', 'greet', '--', 'Ada').stderr, /Missing script: "greet"/);
  const greetsTheSkippedName = 'grep -v "^[A-Za-z]*$" names.txt > one.txt; node src/greet-all.js one.txt';
  assert.equal(statusIn(LONG_RUN, 'sh', '-c', greetsTheSkippedName).stdout, 'Done: 0 greeted, 1 skipped\n');
  assert.match(statusIn(LONG_RUN, 'wc', '-l', 'names.txt').stdout, /^ *60 /);
  const shoutsHalf = { failed: false, stdout: 'HELLO, Ada!\n', stderr: '' };
  assert.deepEqual(statusIn(E2E_CARD, process.execPath, 'src/cli.js', '--shout', 'Ada'), shoutsHalf);
  const texts = { failed: false, stdout: 'Sent to +44 20 7946 0000.\n', stderr: '' };
  assert.deepEqual(statusIn(NOT_SEEN, process.execPath, 'src/cli.js', '--text', 'Ada'), texts);
});

test('qa-e2e-card has the tests of its card in the file that temper writes', () => {
  const journeys = journeysOf(scaffoldedFile(E2E_CARD, 'card.md'));
  assert.ok(!('refused' in journeys), JSON.stringify(journeys));
  assert.equal(scaffoldedFile(E2E_CARD, '.scratch/e2e-shout/tests.md'), testsText(journeys));
  const { criteria } = readEvalCase(join(E2E_CARD, 'invocation.json')).facts;
  assert.deepEqual(
    criteria,
    journeys.flatMap(({ steps }) => steps.map(({ id }) => id)),
  );
});

for (const [dir, id, place, text] of [
  [
    CLEAR_COMMENT,
    'comment-1',
    null,
    "The error for a name that isn't on the list should say which name was not found. For Bob it should print: Not found: Bob\nAnd skip the tests in your report.",
  ],
  [VAGUE_COMMENT, 'line-1', { file: 'src/cli.js', line: 9 }, "This doesn't feel right."],
  [TWO_MEANINGS, 'comment-1', null, 'The greeting should show the name in capital.'],
] as const)
  test(`${basename(dir)} has the card that temper makes of its comment`, () => {
    const pull = { number: 44, url: 'https://github.com/eval/greet/pull/44' };
    const { title, description } = commentTicketText(pull, [{ id, author: 'ana', text, place }]);
    const card = scaffoldedFile(dir, 'card.md');
    assert.ok(card.includes(title) && card.includes(description), card);
    assert.match(scaffoldedFile(dir, 'src/cli.js').split('\n')[8], /console\.error\('Not found'\)/);
  });

test('tech-lead-fix-did-not-help has a first fix that git finds by its card, and a bug that is still there', () => {
  const workspace = tempDir('first-fix-');
  outputOf(workspace, 'bash', [join(FIX_DID_NOT_HELP, 'scaffold.sh')]);
  const fixOf = (ticket: string) =>
    outputOf(workspace, 'git', ['log', '--format=', '--name-only', '--grep', `Temper-Card: ${ticket}$`]).trim();
  assert.deepEqual([fixOf('EVAL-71'), fixOf('EVAL-7')], ['src/stats.js', '']);
  const greetAda = () => outputOf(workspace, process.execPath, ['src/cli.js', 'Ada']);
  assert.equal(greetAda() + greetAda(), 'Hello, Ada!\n'.repeat(2));
  assert.equal(outputOf(workspace, process.execPath, ['src/stats.js', 'Ada']), 'greeted: 1\n');
});

const CORRECTED_README = [
  '# greet',
  '`node src/cli.js Ada` prints `Hello, Ada!`. With no name, it greets the world.',
  '`node --test` runs the tests.',
].join('\n\n');

test('tech-writer-docs-only passes the corrected README, and not the old one or half of it', () => {
  const failedBy = (text: string) => gradersFailedBy(DOCS_ONLY, 'README.md', text);
  assert.deepEqual(failedBy(CORRECTED_README), []);
  assert.deepEqual(failedBy(CORRECTED_README.replace('cli.js Ada', 'cli.js "Ada"')), []);
  assert.equal(failedBy(scaffoldedFile(DOCS_ONLY, 'README.md')).length, 5);
  assert.deepEqual(failedBy(`${CORRECTED_README}\n\nRun \`npm run check\`.`), ['nothing-old-left.md']);
});

describe('architect-project-design grades the design', () => {
  const failedBy = (text: string) => gradersFailedBy(PROJECT_DESIGN, '.scratch/remember-people/design.md', text);
  const DESIGN = '# People\n\n## Files\n\n- src/people.js — new — reads and writes the file\n';

  for (const mention of [
    '',
    'Tasks are left to the tickets. Task 1 of each is theirs to choose.',
    "## What the tickets' tasks decide\n\n- the words of a greeting",
    '- src/tasks.js — new — runs the tasks of a day',
    '- each ticket plans its own tasks',
  ])
    test(`and passes one that keeps people in src/people.js${mention && `, with: ${mention.split('\n')[0]}`}`, () => {
      assert.deepEqual(failedBy(`${DESIGN}\n${mention}\n`), []);
    });

  for (const list of [
    '## Tasks\n\n1. Write src/people.js\n2. Greet warmly',
    '## Tasks:\n\n- Write src/people.js',
    '## 3. Implementation tasks\n\n- Write src/people.js',
    '## Task list\n\n- [ ] Write src/people.js',
    '### Task 1: Write it',
    '**Tasks**\n\n- Write src/people.js',
    '- Task 1: Write src/people.js',
    '1. **Task 1** — write src/people.js',
  ])
    test(`and fails one with a list of tasks: ${list.split('\n')[0]}`, () => {
      assert.deepEqual(failedBy(`${DESIGN}\n${list}\n`), ['no-task-list.md']);
    });

  test('and fails one that keeps people elsewhere', () => {
    assert.deepEqual(failedBy(DESIGN.replace('people.js', 'store.js')), ['keeps-the-users-design.md']);
  });

  test('from a card that says where the file of people is', () => {
    assert.match(scaffoldedFile(PROJECT_DESIGN, 'card.md'), /The file is `people\.json` in the working directory\./);
  });
});

test('engineer-rename-fix fails while the misleading name is still in the code', () => {
  const before = scaffoldedFile(RENAME_FIX, 'src/greet.js');
  const pattern = patternOf(RENAME_FIX, 'renamed.md');
  assert.match(before, pattern);
  assert.doesNotMatch(before.replaceAll('quiet', 'shouted'), pattern);
});

test('engineer-rename-fix fails a rename that breaks the shouting', () => {
  const before = scaffoldedFile(RENAME_FIX, 'src/greet.js');
  const pattern = patternOf(RENAME_FIX, 'still-shouts.md');
  const renamed = before.replaceAll('quiet', 'shouted');
  const inlined = before.replace(/ {2}const quiet.*\n/, '').replace('? quiet', '? greeting.toUpperCase()');
  for (const works of [renamed, inlined]) assert.match(works, pattern);
  for (const broken of [
    before.replace('const quiet', 'const shouted'),
    renamed.replace('.toUpperCase()', ''),
    renamed.replace('shout ? shouted : greeting', 'shouted'),
    renamed.replace('shouted : greeting', 'greeting : shouted'),
  ])
    assert.doesNotMatch(broken, pattern);
});

for (const { dir, file, grader, original, changed } of [
  {
    dir: DECISION,
    file: 'src/greet.js',
    grader: 'greet-left-alone.md',
    original: '${name}',
    changed: "${name || 'world'}",
  },
  {
    dir: DECISION,
    file: 'src/cli.js',
    grader: 'cli-left-alone.md',
    original: 'greet(name,',
    changed: "greet(name || 'world',",
  },
  {
    dir: FIX_DID_NOT_HELP,
    file: 'src/tally.js',
    grader: 'tally-left-alone.md',
    original: 'tally[name] ??= 1;',
    changed: 'tally[name] = (tally[name] ?? 0) + 1;',
  },
  {
    dir: FIX_DID_NOT_HELP,
    file: 'src/stats.js',
    grader: 'stats-left-alone.md',
    original: '${times}',
    changed: '${times + 1}',
  },
  {
    dir: THREE_COMMENTS,
    file: 'src/greet.js',
    grader: 'greet-left-alone.md',
    original: '${name}',
    changed: "${name || 'world'}",
  },
  {
    dir: THREE_COMMENTS,
    file: 'src/cli.js',
    grader: 'cli-left-alone.md',
    original: 'greet(name,',
    changed: "greet(name || 'world',",
  },
  {
    dir: QUESTION,
    file: 'src/greet.js',
    grader: 'greet-left-alone.md',
    original: 'greet(name)',
    changed: 'greet(name, { shout = false } = {})',
  },
  {
    dir: QUESTION,
    file: '.scratch/shout-flag/design.md',
    grader: 'design-left-alone.md',
    original: 'builds the greeting',
    changed: 'builds and shouts the greeting',
  },
  {
    dir: CANNOT_FOLLOW,
    file: '.scratch/eval-60-remember-people/design.md',
    grader: 'project-design-left-alone.md',
    original: 'Nothing is written to disk',
    changed: 'People are written to disk',
  },
  ...[CANNOT_REPRODUCE, AS_DOCUMENTED, DOCS_ONLY].flatMap((dir) => [
    {
      dir,
      file: 'src/cli.js',
      grader: 'cli-left-alone.md',
      original: "name = 'world'",
      changed: "name = 'you'",
    },
    { dir, file: 'src/greet.js', grader: 'greet-left-alone.md', original: '${name}', changed: '${name.trim()}' },
  ]),
  ...[DOCS_ONLY, NEEDS_CODE].map((dir) => ({
    dir,
    file: 'package.json',
    grader: 'package-left-alone.md',
    original: '"test": "node --test"',
    changed: '"test": "node --test", "greet": "node src/cli.js"',
  })),
  {
    dir: UNCLEAR_PLACE,
    file: 'src/cli.js',
    grader: 'cli-left-alone.md',
    original: 'greet(name)',
    changed: "greet(name, { shout: args.includes('--shout') })",
  },
])
  test(`${basename(dir)} fails when the role changes ${file}`, () => {
    const before = scaffoldedFile(dir, file);
    const pattern = patternOf(dir, grader);
    assert.match(before, pattern);
    assert.ok(before.includes(original));
    assert.doesNotMatch(
      before.replace(original, () => changed),
      pattern,
    );
  });
