import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { changedFiles } from '../lib/team/card-branch.ts';
import { handoffPath, planPath } from '../lib/team/core/card-files.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { readPlan } from '../lib/team/core/plan.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { ROLES } from '../lib/team/core/types.ts';
import { caseDirs, EVALS_DIR } from '../scripts/eval-files.ts';
import { handoffFacts, readEvalCase, type EvalCase } from '../scripts/eval-case.ts';
// @ts-expect-error plain JavaScript
import { hermeticEnv } from './helpers/hermetic.mjs';
import { tempDir } from './helpers/temp-dir.ts';

type Grader = {
  name: string;
  type?: string;
  tool?: string;
  input_match?: string;
  path?: string;
  target?: { source?: string; path?: string };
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

function loadsSkill(grader: Grader, skill: string): boolean {
  if (grader.type !== 'tool_used' || grader.tool !== 'Skill' || grader.input_match === undefined) return false;
  return new RegExp(grader.input_match).test(JSON.stringify({ skill }));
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

test('every eval case grades the handoff file, a tool call and a pattern', () => {
  for (const { dir, name } of cases()) {
    const types = new Set(gradersOf(dir).map(({ type }) => type));
    for (const type of ['file_exists', 'tool_used', 'regex'])
      assert.ok(types.has(type), `${name} has no ${type} grader`);
  }
});

test('every skill a role must load has a Skill grader in each of its cases', () => {
  for (const { dir, name, evalCase } of cases()) {
    const graders = gradersOf(dir);
    for (const skill of ROLE_SPECS[evalCase.invocation.role].skills) {
      assert.ok(
        graders.some((grader) => loadsSkill(grader, skill)),
        `${name} has no Skill grader for ${skill}`,
      );
    }
  }
});

function expectedHandoff({ invocation }: EvalCase): string {
  return handoffPath(invocation);
}

test('every handoff grader looks for the handoff the invocation names', () => {
  for (const { dir, name, evalCase } of cases()) {
    const paths = gradersOf(dir)
      .filter(({ type }) => type === 'file_exists')
      .map(({ path }) => path);
    assert.deepEqual(paths, [expectedHandoff(evalCase)], `${name} looks for ${paths.join(', ')}`);
  }
});

test('every grader that reads a handoff reads the handoff the invocation names', () => {
  for (const { dir, name, evalCase } of cases()) {
    const read = gradersOf(dir)
      .map(({ target }) => target?.path)
      .filter((path) => path !== undefined && path.includes('/handoffs/'));
    assert.ok(read.length > 0, `${name} reads no handoff`);
    for (const path of read) assert.equal(path, expectedHandoff(evalCase), `${name} reads ${path}`);
  }
});

function scaffolded(dir: string): string {
  const workspace = tempDir('eval-workspace-');
  const run = spawnSync('bash', [join(dir, 'scaffold.sh')], {
    cwd: workspace,
    encoding: 'utf8',
    env: hermeticEnv(workspace),
  });
  assert.equal(run.status, 0, `${dir}: ${run.stderr}`);
  return workspace;
}

test('every plan a scaffold writes is one the parser reads', () => {
  const read = cases().filter(({ dir, name, evalCase }) => {
    const plan = join(scaffolded(dir), planPath(evalCase.invocation.slug));
    if (!existsSync(plan)) return false;
    const tasks = readPlan(readFileSync(plan, 'utf8'), { ...evalCase.facts, cardType: evalCase.invocation.cardType });
    assert.ok(!('refused' in tasks), `${name}: ${'refused' in tasks ? tasks.refused : ''}`);
    return true;
  });
  assert.ok(read.length > 0, 'no scaffold writes a plan');
});

test("every Reviewer case names an Engineer's handoff that its scaffold commits", () => {
  for (const { dir, name, evalCase } of cases()) {
    const { engineerHandoff, reviewRange } = evalCase.invocation;
    if (engineerHandoff === null) continue;
    assert.ok(reviewRange !== null, `${name} has no range to review`);
    const workspace = scaffolded(dir);
    const facts = handoffFacts(evalCase, changedFiles(workspace, reviewRange));
    const read = readHandoff(engineerHandoff, readFileSync(join(workspace, engineerHandoff), 'utf8'), facts);
    assert.ok(!('refused' in read), `${name}: ${'refused' in read ? read.refused : ''}`);
    assert.deepEqual([read.role, read.kind], ['engineer', 'done'], name);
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
