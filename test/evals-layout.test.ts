import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { proofProblem } from '../lib/team/core/check-proof.ts';
import type { CardEvent, Progress, RoundSoFar } from '../lib/team/core/decisions/history.ts';
import { nextStep, type RoleStep } from '../lib/team/core/decisions/next-step.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { readLines } from '../lib/team/core/handoff-lines.ts';
import { handoffName, parseHandoffName } from '../lib/team/core/handoff-name.ts';
import { expectedAbout, headerLines, replyTo } from '../lib/team/core/parties.ts';
import { readPlan, type PlanTask } from '../lib/team/core/plan.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { ROLES, type HandoffFacts, type Role } from '../lib/team/core/types.ts';
import { caseDirs, EVALS_DIR } from '../scripts/eval-files.ts';
import { handoffFacts, readEvalCase, type EvalCase } from '../scripts/eval-case.ts';
import { tempDir } from './helpers/temp-dir.ts';

type Grader = {
  name: string;
  type?: string;
  tool?: string;
  input_match?: string;
  path?: string;
  pattern?: string;
  flags?: string;
  match?: string;
  before?: { tool: string };
  after?: { tool: string };
  target?: string | { source?: string; path?: string };
};

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CASE_FILES = ['invocation.json', 'prompt.md', 'scaffold.sh', 'scaffold-case.sh', 'case.yaml'];
const yaml = createRequire(import.meta.url)('js-yaml');

const cases = (): { dir: string; name: string; evalCase: EvalCase }[] =>
  caseDirs(EVALS_DIR).map((dir) => ({
    dir,
    name: basename(dir),
    evalCase: readEvalCase(join(dir, 'invocation.json')),
  }));

function gradersOf(dir: string): Grader[] {
  const graders = join(dir, 'graders');
  if (!existsSync(graders)) return [];
  return readdirSync(graders)
    .filter((file) => file.endsWith('.md'))
    .map((file) => {
      const [, frontmatter] = readFileSync(join(graders, file), 'utf8').split(/^---$/m);
      return { name: file, ...(yaml.load(frontmatter) as Omit<Grader, 'name'>) };
    });
}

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

test('every eval case has its invocation, prompt, scaffold and case file', () => {
  const missing = caseDirs(EVALS_DIR).flatMap((dir) =>
    CASE_FILES.filter((file) => !existsSync(join(dir, file))).map((file) => `${dir}/${file}`),
  );
  assert.deepEqual(missing, []);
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

function expectedHandoff({ invocation }: EvalCase): string {
  const { slug, task, role, round, sessionId } = invocation;
  return `.scratch/${slug}/handoffs/${handoffName({ task, role, round, sessionId })}`;
}

test('no grader counts one file tool, as a role may read and change files with shell commands', () => {
  const FILE_TOOLS = ['Read', 'Edit', 'Write'];
  for (const { dir, name } of cases()) {
    for (const { name: file, tool, before, after } of gradersOf(dir))
      for (const counted of [tool, before?.tool, after?.tool])
        assert.ok(!FILE_TOOLS.includes(counted ?? ''), `${name}/${file} counts ${counted}`);
  }
});

test('the engineer passes test-before-code only when a test failed before the first change to the code', () => {
  const grader = gradersOf(join(EVALS_DIR, 'engineer-build')).find(({ name }) => name === 'test-before-code.md')!;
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
  const grader = gradersOf(join(EVALS_DIR, 'engineer-fix-round')).find(
    ({ name }) => name === 'tests-the-empty-name.md',
  )!;
  for (const tested of ["greet('')", 'greet("")', "runGreet('')"]) assert.match(tested, new RegExp(grader.pattern!));
  assert.doesNotMatch("greet('Ada')", new RegExp(grader.pattern!));
});

const SECOND_TRY = join(EVALS_DIR, 'engineer-second-try');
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
      { command: `npm test | tail -5; ${GREET_TEST}`, exit: 'failed', folder: '/w', changes },
      { command: GREET_TEST, exit: 'passed', folder: '/w', changes },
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
  const scaffolded = run('bash', join(EVALS_DIR, 'engineer-quick-checks', 'scaffold.sh'));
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
    const pattern = patternOf(join(EVALS_DIR, 'engineer-quick-checks'), file);
    assert.match(toolResult(`> node scripts/check.js\n\n${clean}\n`), pattern);
    assert.doesNotMatch(toolResult(dirty), pattern);
    assert.doesNotMatch(toolResult(clean.replace('0', '${found.length}')), pattern);
    assert.doesNotMatch(JSON.stringify({ type: 'text', text: clean }), pattern);
  });

const researcherCases = () => cases().filter(({ evalCase }) => evalCase.invocation.role === 'researcher');

function patternOf(dir: string, file: string): RegExp {
  const { pattern, flags } = gradersOf(dir).find(({ name }) => name === file)!;
  return new RegExp(pattern!, flags);
}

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

test('the prompts and notes are what the invocations generate', () => {
  const run = spawnSync(process.execPath, [join(ROOT, 'scripts', 'eval-prompts.ts'), '--check'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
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
  const handoffs = (await Promise.all(caseDirs(EVALS_DIR).map(scaffoldHandoffs))).flat();
  assert.ok(handoffs.length > 0, 'no case scaffold writes a handoff');
  assert.deepEqual(handoffs.flatMap(refusalOf), []);
});

const RENAME_FIX = join(EVALS_DIR, 'engineer-rename-fix');
const OFF_PLAN = join(EVALS_DIR, 'engineer-off-plan');
const DECISION = join(EVALS_DIR, 'tech-lead-decision');
const ANSWERED = join(EVALS_DIR, 'engineer-answered');
const QUESTION = join(EVALS_DIR, 'architect-question');
const THREE_COMMENTS = join(EVALS_DIR, 'tech-lead-three-comments');
const UNCLEAR_PLACE = join(EVALS_DIR, 'architect-unclear-place');
const CANNOT_TELL = join(EVALS_DIR, 'architect-cannot-tell');
const QUIET_WORKING = join(EVALS_DIR, 'investigator-quiet-working');
const QUIET_STUCK = join(EVALS_DIR, 'investigator-quiet-stuck');
const QUIET_CANNOT_TELL = join(EVALS_DIR, 'investigator-quiet-cannot-tell');
const WHAT_IS_UNCLEAR: Record<string, string> = {
  [UNCLEAR_PLACE]: 'The Engineer (task 1, round 1): its report is not in the branch',
  [CANNOT_TELL]: 'QA (the whole card, round 1): its report is not in the branch',
};

function outputOf(workspace: string, command: string, args: string[]): string {
  const { status, stdout, stderr } = spawnSync(command, args, { cwd: workspace, encoding: 'utf8' });
  assert.equal(status, 0, stderr);
  return stdout;
}

const EVENT_OF_OWN_STEP = { 'merge-base': 'base-merged', 'clear-scratch': 'scratch-cleared' } as const;

// Adds the steps that temper itself takes before the role's.
function runStep(plan: Progress['plan'], events: CardEvent[]): RoleStep {
  let step = nextStep({ plan, events });
  while (step.kind === 'merge-base' || step.kind === 'clear-scratch') {
    events.push({ kind: EVENT_OF_OWN_STEP[step.kind] });
    step = nextStep({ plan, events });
  }
  assert.ok(step.kind === 'run', step.kind);
  return step;
}

// The comments of a note, as they came from the pull request.
function commentsOf({ invocation }: EvalCase): CardEvent[] {
  const { note } = invocation;
  if (note?.reason !== 'changes-requested') return [];
  const [first, ...others] = note.comments.map(({ n, author, text, place }) => ({
    id: `comment-${n}`,
    author,
    text,
    place,
  }));
  return [{ kind: 'ready-to-merge' }, { kind: 'commented', comments: [first, ...others] }];
}

// Plays the reports a scaffold wrote through the code that decides the next step, so the case starts where a real card
// would.
function stepAfterScaffold(dir: string): RoleStep {
  const { invocation, facts } = readEvalCase(join(dir, 'invocation.json'));
  const workspace = tempDir('history-');
  outputOf(workspace, 'bash', [join(dir, 'scaffold.sh')]);
  const scratch = `.scratch/${invocation.slug}`;
  const oldestFirst = ['log', '--reverse', '--format=', '--name-only', '--', `${scratch}/handoffs`];
  const plan = readPlan(readFileSync(join(workspace, scratch, 'plan.md'), 'utf8'), {
    cardType: invocation.cardType,
    ...facts,
    mustCover: facts.criteria,
  });
  assert.ok(!('refused' in plan), JSON.stringify(plan));
  const filesChangedBy: Partial<Record<Role, string[]>> = {
    engineer: facts.designFiles!,
    'tech-writer': ['README.md'],
  };
  let known: PlanTask[] | null = null;
  const events: CardEvent[] = [];
  for (const file of outputOf(workspace, 'git', oldestFirst).split('\n').filter(Boolean)) {
    const { role, task, round, note, model, reason } = runStep(known, events);
    const name = parseHandoffName(file);
    assert.ok(!('refused' in name), file);
    assert.deepEqual([name.role, name.task, name.round], [role, task, round], file);
    const text = readFileSync(join(workspace, file), 'utf8');
    const reviewRange = (/^diff: (.*)$/m.exec(text)?.[1] ?? null) as HandoffFacts['reviewRange'];
    const changedFiles =
      reviewRange === null
        ? (filesChangedBy[role] ?? [])
        : outputOf(workspace, 'git', ['diff', '--name-only', reviewRange]).split('\n').filter(Boolean);
    const committedFiles = filesChangedBy[role] ?? [];
    const evalCase = { invocation: { ...invocation, note, reviewRange }, facts } as EvalCase;
    const handoff = readHandoff(file, text, handoffFacts(evalCase, { changedFiles, committedFiles }));
    assert.ok(!('refused' in handoff) && handoff.kind !== 'stuck', `${file}: ${JSON.stringify(handoff)}`);
    if (handoff.kind === 'question') {
      const soFar: RoundSoFar = { startCommit: '', sessions: ['s1'], failedTries: [], model, reason };
      events.push({ kind: 'asked', handoff, soFar, endCommit: '' });
    } else {
      events.push({ kind: 'round', handoff, startCommit: '', endCommit: '' });
    }
    if (role === 'tech-lead') known = plan;
  }
  if (nextStep({ plan: known, events }).kind === 'ask-question') {
    const [answered] = invocation.retryNotes;
    assert.ok(answered.reason === 'answered' && answered.answer !== null, JSON.stringify(answered));
    events.push({ kind: 'user-answered', answer: answered.answer, comments: ['m1'] });
  }
  events.push(...commentsOf(readEvalCase(join(dir, 'invocation.json'))));
  const what = WHAT_IS_UNCLEAR[dir];
  if (what !== undefined) events.push({ kind: 'place-unclear', what });
  return runStep(known, events);
}

for (const dir of [RENAME_FIX, OFF_PLAN, DECISION, ANSWERED, QUESTION, THREE_COMMENTS, UNCLEAR_PLACE, CANNOT_TELL])
  test(`${basename(dir)} starts with the step and the notes that code gives after its reports`, () => {
    const { invocation } = readEvalCase(join(dir, 'invocation.json'));
    const { role, task, round, note, answers } = stepAfterScaffold(dir);
    assert.deepEqual(
      { role, task, round, note, retryNotes: answers },
      {
        role: invocation.role,
        task: invocation.task,
        round: invocation.round,
        note: invocation.note,
        retryNotes: invocation.retryNotes,
      },
    );
  });

type ReportCase = { dir: string; changedFiles: string[]; reports: { is: string; lines: string[]; passes: boolean }[] };

function passesItsReportGraders(dir: string, text: string): boolean {
  const report = expectedHandoff(readEvalCase(join(dir, 'invocation.json')));
  return gradersOf(dir)
    .filter(({ type, target }) => type === 'regex' && typeof target === 'object' && target.path === report)
    .every(({ pattern, flags, match }) => new RegExp(pattern!, flags).test(text) === (match !== 'not_contains'));
}

const PASSED_AFTER = ['test-passed-after-code:', `- ${GREET_TEST} — 3 pass`];
const LOOKED_AT = ['cause: the command prints nothing', 'evidence:', '- cat src/greet.js — a loop'];
const FOUND_PROGRESS = { is: 'progress', lines: ['look: working', 'progress: yes', ...LOOKED_AT] };
const FOUND_NO_PROGRESS = { is: 'no progress', lines: ['look: working', 'progress: no', ...LOOKED_AT] };
const FOUND_STUCK = { is: 'a stuck role', lines: ['look: stuck', ...LOOKED_AT] };
const REPORT_CASES: ReportCase[] = [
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
  for (const { is, lines, passes } of reports)
    test(`${basename(dir)} ${passes ? 'passes' : 'fails'} a report that code accepts, with ${is}`, () => {
      const evalCase = readEvalCase(join(dir, 'invocation.json'));
      const { invocation } = evalCase;
      const { note, role } = invocation;
      const header = headerLines({
        from: role,
        to: replyTo(role, invocation),
        about: expectedAbout(invocation, note),
      });
      const text = [...header, 'summary: Done.', ...lines, 'done', ''].join('\n');
      const files = { changedFiles, committedFiles: changedFiles };
      const read = readHandoff(basename(expectedHandoff(evalCase)), text, handoffFacts(evalCase, files));
      assert.ok(!('refused' in read) && read.kind === 'done', JSON.stringify(read));
      assert.equal(passesItsReportGraders(dir, text), passes);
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
