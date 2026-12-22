import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { handoffName, parseHandoffName } from '../lib/team/core/handoff-name.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { ROLES, type HandoffFacts, type Note, type Role } from '../lib/team/core/types.ts';
import { caseDirs, EVALS_DIR } from '../scripts/eval-files.ts';
import { readEvalCase, type EvalCase } from '../scripts/eval-case.ts';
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
  const { slug, task, role, round, sessionId } = invocation;
  return `.scratch/${slug}/handoffs/${handoffName({ task, role, round, sessionId })}`;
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

test('every case runs under its own session id', () => {
  const ids = cases().map(({ evalCase }) => evalCase.invocation.sessionId);
  assert.equal(new Set(ids).size, ids.length);
});

test('the prompts and notes are what the invocations generate', () => {
  const run = spawnSync(process.execPath, [join(ROOT, 'scripts', 'eval-prompts.ts'), '--check'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

const SCAFFOLD_CHANGES: Partial<Record<Role, string[]>> = {
  engineer: ['src/greet.js', 'test/greet.test.js'],
  reviewer: ['src/greet.js', 'test/greet.test.js'],
  'tech-writer': ['README.md'],
};
const ROOT_CAUSE: Note = {
  from: 'watcher',
  to: 'investigator',
  about: { role: null, task: 'card', round: 1 },
  reason: 'root-cause',
};

// Some cases break the design or the code on purpose, so only the handoff's own shape is held to account.
// The review range comes from the handoff's own diff line, so the range check cannot fail here.
function scaffoldFacts(role: Role, text: string, { invocation, facts }: EvalCase): HandoffFacts {
  const [, from, to] = /^diff: (\S+)\.\.(\S+)$/m.exec(text) ?? [];
  return {
    cardType: invocation.cardType,
    gates: invocation.gates,
    criteria: facts.criteria,
    designFiles: null,
    note: role === 'investigator' ? ROOT_CAUSE : null,
    changedFiles: SCAFFOLD_CHANGES[role] ?? [],
    reviewRange: from === undefined ? null : `${from}..${to}`,
  };
}

function scaffoldedHandoffs(dir: string, slug: string): { file: string; text: string }[] {
  const workspace = tempDir('scaffold-');
  const run = spawnSync('bash', [join(dir, 'scaffold.sh')], { cwd: workspace, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  const handoffs = join(workspace, '.scratch', slug, 'handoffs');
  if (!existsSync(handoffs)) return [];
  return readdirSync(handoffs).map((file) => ({ file, text: readFileSync(join(handoffs, file), 'utf8') }));
}

test('every handoff a scaffold commits is one the parser accepts', () => {
  const verdicts = cases().flatMap(({ dir, name, evalCase }) =>
    scaffoldedHandoffs(dir, evalCase.invocation.slug).map(({ file, text }) => {
      const parsed = parseHandoffName(file);
      const read = 'refused' in parsed ? parsed : readHandoff(file, text, scaffoldFacts(parsed.role, text, evalCase));
      return 'refused' in read ? `${name}/${file}: ${read.refused}` : 'accepted';
    }),
  );
  assert.ok(verdicts.length > 0, 'no scaffold commits a handoff');
  assert.deepEqual(
    verdicts.filter((verdict) => verdict !== 'accepted'),
    [],
  );
});
