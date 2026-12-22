import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { noteText } from '../lib/team/core/note.ts';
import type { Invocation, Note, Restart } from '../lib/team/core/types.ts';
import { readEvalCase, type EvalCase } from '../scripts/eval-case.ts';
import { staleFiles, writeCaseFiles } from '../scripts/eval-files.ts';
import { CASE_PART, SCAFFOLD_BASE } from '../scripts/eval-scaffold.ts';
import { checkKeptHandoffs } from '../scripts/kept-handoffs.ts';
import { tempDir } from './helpers/temp-dir.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const invocation = {
  role: 'architect',
  ticket: 'EVAL-1',
  slug: 'greet-name',
  task: 'card',
  round: 1,
  sessionId: 'eval-architect',
  base: 'main',
  cardType: 'story',
  note: null,
  restarts: [],
  notePath: null,
  reviewRange: null,
  gates: ['node --test'],
} satisfies Invocation;

const architectCase: EvalCase = { invocation, facts: { criteria: ['C1'], designFiles: null } };

const engineerCase: EvalCase = {
  invocation: { ...invocation, role: 'engineer', task: 1, sessionId: 'eval-engineer' },
  facts: { criteria: ['C1'], designFiles: ['src/greet.js', 'test/greet.test.js'] },
};

const reviewerCase: EvalCase = {
  invocation: {
    ...invocation,
    role: 'reviewer',
    task: 1,
    sessionId: 'eval-reviewer',
    reviewRange: 'review-from..review-to',
  },
  facts: { criteria: ['C1'], designFiles: ['src/greet.js'] },
};

function caseFile(contents: unknown): string {
  const file = join(tempDir('eval-case-'), 'invocation.json');
  writeFileSync(file, JSON.stringify(contents));
  return file;
}

test('a case file is read as its invocation and facts', () => {
  assert.deepEqual(readEvalCase(caseFile(architectCase)), architectCase);
});

test('a case file with an unknown key is refused, naming the file and the key', () => {
  const file = caseFile({ ...architectCase, model: 'opus' });
  assert.throws(() => readEvalCase(file), { message: `${file}: the case has an unknown key model` });
});

test('a case file with a wrong value is refused, naming the key', () => {
  const file = caseFile({ ...architectCase, invocation: { ...invocation, round: 0 } });
  assert.throws(() => readEvalCase(file), { message: `${file}: invocation.round is not a whole number above 0` });
});

const HEADER = { from: 'watcher', to: 'architect', about: { role: null, task: 'card', round: 1 } } as const;
const FINDING = { id: 'R1', severity: 'blocking', location: 'src/a.js:1', text: 'wrong' } as const;
const notePath = '.scratch/greet-name/notes/eval-architect.md';
const answer: Restart = { ...HEADER, reason: 'answer', questions: ['Comma?'], answer: 'Greet with a comma.' };
const retry: Restart = { ...HEADER, reason: 'retry', attempt: 2, why: 'it crashed', savedCommit: null };
const question: Note = { ...HEADER, reason: 'question', questions: ['Comma?'] };

for (const note of [
  { ...HEADER, reason: 'root-cause' },
  { ...HEADER, reason: 'investigate', problem: 'lint fails' },
  { ...HEADER, reason: 'quiet-session', quietMinutes: 15, runningNow: null, log: 'a.jsonl', lastLook: null },
  { ...HEADER, reason: 'fault-found', cause: 'no guard', evidence: ['src/a.js:1 — no guard'] },
  question,
  { ...HEADER, reason: 'decision-needed', why: 'still open', findings: [] },
  { ...HEADER, reason: 'review-blocking', task: 'card', round: 1, findings: [FINDING] },
  { ...HEADER, reason: 'docs-blocking', findings: [FINDING] },
  { ...HEADER, reason: 'check-blocking', findings: [FINDING] },
  { ...HEADER, reason: 'qa-failed', level: 1, failures: ['C1'] },
  { ...HEADER, reason: 'qa-level', level: 1 },
  { ...HEADER, reason: 'changes-requested', changes: ['rename it'] },
  { ...HEADER, reason: 'land-failed', detail: 'behind main' },
  { ...HEADER, reason: 'ci-failed', log: 'not ok 1' },
  { ...HEADER, reason: 'conflict', files: ['src/a.js'] },
] satisfies Note[]) {
  test(`a case file with a ${note.reason} note is read`, () => {
    const evalCase: EvalCase = { ...architectCase, invocation: { ...invocation, note, notePath } };
    assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
  });
}

for (const [what, note] of [
  ["without its reason's own fields", { ...HEADER, reason: 'question' }],
  ['from nobody', { ...question, from: 'boss' }],
  ['to the user, who is not a role', { ...question, to: 'user' }],
  ['about no round', { ...question, about: { role: null, task: 'card' } }],
  ['of a reason that only restarts', answer],
] satisfies [string, unknown][]) {
  test(`a note ${what} is refused`, () => {
    const file = caseFile({ ...architectCase, invocation: { ...invocation, note, notePath } });
    assert.throws(() => readEvalCase(file), {
      message: `${file}: invocation.note is not null or a note with its header and its reason's fields`,
    });
  });
}

test('a case file with every kind of restart is read', () => {
  const restarts: Restart[] = [
    answer,
    retry,
    { ...retry, reason: 'handoff-refused', attempt: 1, savedCommit: '4f1c2ab' },
    { ...HEADER, reason: 'fault-found', cause: 'no guard', evidence: ['src/a.js:1 — no guard'], savedCommit: null },
  ];
  const evalCase: EvalCase = { ...architectCase, invocation: { ...invocation, restarts, notePath } };
  assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
});

test('a third attempt is refused', () => {
  const restarts = [{ ...retry, attempt: 3 }];
  const file = caseFile({ ...architectCase, invocation: { ...invocation, restarts, notePath } });
  assert.throws(() => readEvalCase(file), {
    message: `${file}: invocation.restarts is not a list of restarts with their header and their reason's fields`,
  });
});

for (const [what, changes] of [
  ['a note path with no note and no restart', { notePath }],
  ['a restart with no note path', { restarts: [retry] }],
] satisfies [string, object][]) {
  test(`${what} is refused`, () => {
    const file = caseFile({ ...architectCase, invocation: { ...invocation, ...changes } });
    assert.throws(() => readEvalCase(file), {
      message: `${file}: invocation.notePath is set exactly when there is a note or a restart`,
    });
  });
}

for (const [what, changes] of [
  ['a reviewer with no range', { role: 'reviewer' }],
  ['a range for another role', { reviewRange: 'review-from..review-to' }],
] satisfies [string, object][]) {
  test(`${what} is refused`, () => {
    const file = caseFile({ ...architectCase, invocation: { ...invocation, ...changes } });
    assert.throws(() => readEvalCase(file), {
      message: `${file}: invocation.reviewRange is set exactly when the role is reviewer`,
    });
  });
}

function evalsWith(evalCase: EvalCase): { evals: string; dir: string } {
  const evals = tempDir('evals-');
  const dir = join(evals, 'architect-one');
  mkdirSync(join(evals, dirname(SCAFFOLD_BASE)), { recursive: true });
  mkdirSync(dir);
  writeFileSync(join(evals, SCAFFOLD_BASE), 'git init -q -b main\n');
  writeFileSync(join(dir, CASE_PART), 'git -c user.name=t -c user.email=t@t commit -q --allow-empty -m start\n');
  writeFileSync(join(dir, 'invocation.json'), JSON.stringify(evalCase));
  return { evals, dir };
}

test('a case is stale until its prompt and scaffold are written', () => {
  const { evals, dir } = evalsWith(architectCase);
  assert.deepEqual(staleFiles(evals), [join(dir, 'prompt.md'), join(dir, 'scaffold.sh')]);
  writeCaseFiles(evals);
  assert.deepEqual(staleFiles(evals), []);
});

test('a changed scaffold part makes the scaffold stale', () => {
  const { evals, dir } = evalsWith(architectCase);
  writeCaseFiles(evals);
  writeFileSync(join(dir, CASE_PART), 'true\n');
  assert.deepEqual(staleFiles(evals), [join(dir, 'scaffold.sh')]);
});

test('the scaffold writes the note, restarts too, at its path and tags where the run starts', () => {
  const restarts = [answer];
  const { evals, dir } = evalsWith({ ...architectCase, invocation: { ...invocation, restarts, notePath } });
  writeCaseFiles(evals);
  const workspace = tempDir('workspace-');
  const run = spawnSync('bash', [join(dir, 'scaffold.sh')], { cwd: workspace, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(readFileSync(join(workspace, notePath), 'utf8').startsWith(`${noteText(null, restarts)}\n`));
  assert.equal(git(workspace, 'tag', '--list'), 'eval-start\n');
});

function git(repo: string, ...args: string[]): string {
  const identity = [
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    '-c',
    'commit.gpgsign=false',
    '-c',
    'tag.gpgsign=false',
  ];
  return execFileSync('git', ['-C', repo, ...identity, ...args], { encoding: 'utf8' });
}

function commitFiles(repo: string, files: Record<string, string>, message: string): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', message);
}

function keptRepo(kept: string, name: string): string {
  const repo = join(kept, name);
  mkdirSync(repo, { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  commitFiles(repo, { 'src/greet.js': 'start\n', 'test/greet.test.js': 'start\n' }, 'start');
  git(repo, 'tag', 'eval-start');
  return repo;
}

function keptHandoff(repo: string, name: string, text: string): string {
  const path = join(repo, '.scratch', 'greet-name', 'handoffs', name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

const ENGINEER_HANDOFF =
  'from: engineer\nto: watcher\nabout: task 1, round 1\nsummary: Added the shout, and its tests pass.\ncommit: abc1234\ntest-failed-before-code:\n- node --test test/greet.test.js — 1 fail\ntest-passed-after-code:\n- node --test test/greet.test.js — 2 pass\ndone\n';

test("an engineer's failed test is held to the files the run really changed", () => {
  const kept = tempDir('kept-');
  const tested = keptRepo(kept, 'tested');
  commitFiles(tested, { 'src/greet.js': 'shout\n', 'test/greet.test.js': 'shout\n' }, 'feat: shout');
  const good = keptHandoff(tested, '1.engineer.r1.eval-engineer.md', ENGINEER_HANDOFF);
  const untested = keptRepo(kept, 'untested');
  commitFiles(untested, { 'src/greet.js': 'shout\n' }, 'feat: shout');
  const bad = keptHandoff(untested, '1.engineer.r1.eval-engineer.md', ENGINEER_HANDOFF);
  assert.deepEqual(checkKeptHandoffs(kept, [engineerCase]), {
    lines: [
      `ok ${good}`,
      `${bad}: engineer handoff: test-failed-before-code: the command names no test file this task changes: node --test test/greet.test.js`,
    ],
    refused: true,
  });
});

test("a reviewer's findings are held to the files of the range it reviewed", () => {
  const kept = tempDir('kept-');
  const repo = join(kept, 'run');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  commitFiles(repo, { 'src/greet.js': 'start\n' }, 'start');
  git(repo, 'tag', 'review-from');
  commitFiles(repo, { 'src/greet.js': 'cut at 20\n' }, 'feat: cut');
  git(repo, 'tag', 'review-to');
  git(repo, 'tag', 'eval-start');
  const handoff = keptHandoff(
    repo,
    '1.reviewer.r1.eval-reviewer.md',
    'from: reviewer\nto: watcher\nabout: task 1, round 1\nsummary: The number 20 has no name.\ndiff: review-from..review-to\nverdict: blocking\nfindings:\n- blocking: R1 src/greet.js:1 20 has no name\ndone\n',
  );
  assert.deepEqual(checkKeptHandoffs(kept, [reviewerCase]), { lines: [`ok ${handoff}`], refused: false });
});

test('a kept handoff of no case is skipped, not refused', () => {
  const kept = tempDir('kept-');
  const fixture = keptHandoff(keptRepo(kept, 'run'), '1.engineer.r1.scaffold.md', 'anything\n');
  assert.deepEqual(checkKeptHandoffs(kept, [architectCase]), {
    lines: [`skip ${fixture}: no case has session scaffold`],
    refused: false,
  });
});

test('eval-handoffs fails when the kept folder has no handoffs', () => {
  const kept = tempDir('kept-');
  const run = spawnSync(process.execPath, [join(ROOT, 'scripts', 'eval-handoffs.ts'), kept], { encoding: 'utf8' });
  assert.equal(run.status, 1);
  assert.equal(run.stderr, `no handoffs under ${kept}\n`);
});
