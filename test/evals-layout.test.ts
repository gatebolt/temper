import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { describe, test } from 'node:test';
import { promisify } from 'node:util';
import { planPath } from '../lib/team/core/card-files.ts';
import { proofProblem } from '../lib/team/core/check-proof.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { readLines } from '../lib/team/core/handoff-lines.ts';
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

const STARTED_CASES = [
  RENAME_FIX,
  OFF_PLAN,
  DECISION,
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
const REPORT_CASES: ReportCase[] = [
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
