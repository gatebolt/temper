import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { noteFileText, noteText } from '../lib/team/core/note.ts';
import { startMessage } from '../lib/team/core/start-message.ts';
import type { Finding, Invocation, MemoryFullNote, Note, RetryNote } from '../lib/team/core/types.ts';
import { readEvalCase, type EvalCase } from '../scripts/eval-case.ts';
import { writeCaseFiles } from '../scripts/eval-files.ts';
import { CASE_PART, SCAFFOLD_BASE } from '../scripts/eval-scaffold.ts';
import { checkKeptHandoffs } from '../scripts/kept-handoffs.ts';
import { startLines } from './helpers/handoff-text.ts';
import { tempDir } from './helpers/temp-dir.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const invocation: Invocation = {
  role: 'architect',
  ticket: 'EVAL-1',
  slug: 'greet-name',
  task: 'card',
  round: 1,
  sessionId: 'eval-architect',
  base: 'main',
  cardType: 'story',
  docsOnly: false,
  projectDesign: null,
  note: null,
  notePath: null,
  retryNotes: [],
  reviewRange: null,
  engineerHandoff: null,
  gates: ['node --test'],
};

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
    engineerHandoff: '.scratch/greet-name/handoffs/1.engineer.r1.scaffold.md',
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

test('a case file that does not say whether its card is docs-only is refused', () => {
  const file = caseFile({ ...architectCase, invocation: { ...invocation, docsOnly: undefined } });
  assert.throws(() => readEvalCase(file), { message: `${file}: invocation has no docsOnly` });
});

test('a case file that names no project design is read as a card without one', () => {
  const file = caseFile({ ...architectCase, invocation: { ...invocation, projectDesign: undefined } });
  assert.deepEqual(readEvalCase(file), architectCase);
});

test('a case file with a wrong project design is refused', () => {
  const file = caseFile({ ...architectCase, invocation: { ...invocation, projectDesign: '' } });
  assert.throws(() => readEvalCase(file), { message: `${file}: invocation.projectDesign is not null or a path` });
});

const header = { from: 'architect', to: 'engineer', about: { role: null, task: 'card', round: 1 } } as const;
const questionNote: Note = {
  ...header,
  reason: 'question',
  questions: ['How should it greet'],
};

const quietNote: Note = {
  from: 'watcher',
  to: 'investigator',
  about: { role: 'engineer', task: 1, round: 1 },
  reason: 'quiet-session',
  quietMinutes: 15,
  runningNow: null,
  log: 'session.jsonl',
  worktree: '/w/.claude/worktrees/kan-1-export-csv',
  lastLook: null,
};

test('a case file takes a quiet-session note', () => {
  const evalCase = { ...architectCase, invocation: { ...invocation, note: quietNote, notePath: 'n.md' } };
  assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
});

test('a case file takes a review note about the whole card', () => {
  const finding = { id: 'R1', severity: 'blocking', location: 'lib/a.ts:3', text: 'the port is hard-coded' } as const;
  const note: Note = { ...header, reason: 'review-blocking', task: 'card', round: 1, findings: [finding] };
  const evalCase = { ...architectCase, invocation: { ...invocation, note, notePath: 'n.md' } };
  assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
});

for (const [what, findings] of [
  ['no findings', []],
  ["the reader's own findings", [{ id: 'W1', severity: 'minor', location: null, text: 'the example is old' }]],
] satisfies [string, Finding[]][]) {
  test(`a case file takes a note about a failed QA with ${what}`, () => {
    const note: Note = { ...header, reason: 'qa-failed', level: 1, failures: ['docs: fail — no flag'], findings };
    const evalCase = { ...architectCase, invocation: { ...invocation, note, notePath: 'n.md' } };
    assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
  });
}

test('a case file takes a note about red CI, with the checks that failed', () => {
  const note: Note = { ...header, reason: 'ci-failed', checks: ['CI / test'], log: 'one test failed' };
  const evalCase = { ...architectCase, invocation: { ...invocation, note, notePath: 'n.md' } };
  assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
});

test('a case file takes a note that asks for a decision', () => {
  const note: Note = {
    ...header,
    to: 'architect',
    reason: 'decision-needed',
    mayMakeCard: false,
    why: 'R1 is still open',
    open: ['R1'],
  };
  const evalCase = { ...architectCase, invocation: { ...invocation, note, notePath: 'n.md' } };
  assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
});

for (const [what, facts] of [
  ['its size and commits', { tokens: 210_000, commits: '4f1c2ab..9e8d7c6' }],
  ['an unknown size and no commits', { tokens: null, commits: null }],
] satisfies [string, Pick<MemoryFullNote, 'tokens' | 'commits'>][]) {
  test(`a case file takes a full memory with ${what}, for the Tech lead and for the role itself`, () => {
    const { from, to, about } = header;
    const note: Note = { from, to, about, reason: 'memory-full', task: 2, ...facts };
    const retryNotes: RetryNote[] = [
      { reason: 'task-split', to, about },
      { reason: 'no-tests-planned', to, about },
      { reason: 'memory-full', to, about, ...facts },
    ];
    const evalCase = { ...architectCase, invocation: { ...invocation, note, retryNotes, notePath: 'n.md' } };
    assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
  });
}

for (const ticket of ['EVAL-2', null]) {
  test(`a case file takes a split card, ${ticket === null ? 'without' : 'with'} the ticket of its piece`, () => {
    const { from, to, about } = header;
    const note: Note = { from, to, about, reason: 'plan-piece', name: 'Import', criteria: ['C2'], ticket };
    const pieces = [{ name: 'Import', criteria: ['C2'], ticket, isLeftOut: ticket !== null }];
    const droppedTasks = ticket === null ? [] : [2, 3];
    const retryNotes: RetryNote[] = [{ reason: 'card-split', to, about, pieces, criteria: ['C1', 'C2'], droppedTasks }];
    const evalCase = { ...architectCase, invocation: { ...invocation, note, retryNotes, notePath: 'n.md' } };
    assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
  });
}

const caseWith = (retryNote: object) => ({
  ...architectCase,
  invocation: { ...invocation, note: null, retryNotes: [retryNote], notePath: 'n.md' },
});

test('a case file takes the root cause of a bug, and refuses one without its command', () => {
  const { to, about } = header;
  const rootCause = {
    reason: 'root-cause-found',
    to,
    about,
    cause: 'toCsv never quotes',
    reproduce: 'node --test test/a.test.ts — 1 fail',
    evidence: ['lib/a.ts:3 — it joins'],
    structure: 'yes',
  };
  assert.deepEqual(readEvalCase(caseFile(caseWith(rootCause))), caseWith(rootCause));
  const withoutCommand = Object.fromEntries(Object.entries(rootCause).filter(([key]) => key !== 'reproduce'));
  assert.throws(() => readEvalCase(caseFile(caseWith(withoutCommand))), /invocation\.retryNotes is not a list/);
});

test('a case file takes a card that is no longer docs-only, and refuses one that does not say what is open', () => {
  const { to, about } = header;
  for (const open of [[], ['ana on the pull request: Why pnpm?']]) {
    const evalCase = caseWith({ reason: 'left-docs-only', to, about, open });
    assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
  }
  const withoutOpen = caseWith({ reason: 'left-docs-only', to, about });
  assert.throws(() => readEvalCase(caseFile(withoutOpen)), /invocation\.retryNotes is not a list/);
});

const comment = { n: 1, author: 'ana', text: 'Rename it', place: { file: 'lib/a.ts', line: 3 }, decided: null };

test('a case file takes a note with comments on a pull request', () => {
  const onFile = { ...comment, n: 2, place: { file: 'lib/a.ts', line: null }, decided: 'it gets another name' };
  const note: Note = {
    ...header,
    reason: 'changes-requested',
    comments: [comment, onFile, { ...comment, n: 3, place: null }],
  };
  const evalCase = { ...architectCase, invocation: { ...invocation, note, notePath: 'n.md' } };
  assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
});

for (const [what, note] of [
  [
    'that asks for a decision on nothing',
    { ...header, reason: 'decision-needed', mayMakeCard: false, why: 'it failed', open: [] },
  ],
  ["without its reason's own fields", { ...header, reason: 'question' }],
  ['about red CI that names no check', { ...header, reason: 'ci-failed', log: 'one test failed' }],
  ['with no comment', { ...header, reason: 'changes-requested', comments: [] }],
  [
    'with a comment that names no line',
    { ...header, reason: 'changes-requested', comments: [{ ...comment, place: { file: 'lib/a.ts' } }] },
  ],
  ['with a comment that has no number', { ...header, reason: 'changes-requested', comments: [{ ...comment, n: 0 }] }],
  ['with no about', { from: header.from, to: header.to, reason: 'root-cause' }],
  ['from a party that does not exist', { ...questionNote, from: 'manager' }],
  ['to someone who is not a role', { ...questionNote, to: 'user' }],
  ['about task 0', { ...questionNote, about: { role: null, task: 0, round: 1 } }],
  ['about a role that does not exist', { ...questionNote, about: { role: 'manager', task: 1, round: 1 } }],
  ['about round 0', { ...questionNote, about: { role: null, task: 1, round: 0 } }],
  ['about a full memory on no task', { ...header, reason: 'memory-full', task: 'card', tokens: null, commits: null }],
  ['about a piece with no criteria', { ...header, reason: 'plan-piece', name: 'Import', criteria: [], ticket: null }],
  ['quiet for no time', { ...quietNote, quietMinutes: 0 }],
] as const) {
  test(`a note ${what} is refused`, () => {
    const file = caseFile({ ...architectCase, invocation: { ...invocation, note, notePath: 'n.md' } });
    assert.throws(() => readEvalCase(file), {
      message: `${file}: invocation.note is not null or a note with its header and its reason's fields`,
    });
  });
}

const refused: RetryNote = {
  reason: 'handoff-refused',
  to: 'architect',
  about: { role: 'architect', task: 'card', round: 1 },
  why: 'files is missing',
};

test('a case file takes a second try with no job note', () => {
  const evalCase = { ...architectCase, invocation: { ...invocation, retryNotes: [refused], notePath: 'n.md' } };
  assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
});

const decided: RetryNote = {
  reason: 'decision',
  newCard: null,
  from: 'tech-lead',
  to: 'engineer',
  about: { role: 'engineer', task: 1, round: 3 },
  why: 'R1 is still open',
  answer: 'Read the name from the arguments.',
};

test('a case file takes a decision under a refused try', () => {
  const evalCase = {
    ...architectCase,
    invocation: { ...invocation, retryNotes: [decided, refused], notePath: 'n.md' },
  };
  assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
});

const answered: RetryNote = {
  reason: 'answered',
  from: 'user',
  to: 'architect',
  about: { role: 'architect', task: 'card', round: 1 },
  questions: null,
  answer: null,
  notes: null,
};

for (const reason of ['session-crashed', 'session-stuck', 'session-not-started'] as const) {
  test(`a case file takes a second try after ${reason}`, () => {
    const retryNotes = [{ ...refused, reason }];
    const evalCase = { ...architectCase, invocation: { ...invocation, retryNotes, notePath: 'n.md' } };
    assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
  });
}

test('a case file takes an answer', () => {
  const evalCase = { ...architectCase, invocation: { ...invocation, retryNotes: [answered], notePath: 'n.md' } };
  assert.deepEqual(readEvalCase(caseFile(evalCase)), evalCase);
});

for (const [what, retryNotes] of [
  ['that is not a list', refused],
  ['without why', [{ reason: refused.reason, to: refused.to, about: refused.about }]],
  ['with a decision that has no answer', [{ ...decided, answer: '' }]],
  ['with a refusal that has an answer', [{ ...decided, reason: 'handoff-refused' }]],
  ['with another reason', [{ ...refused, reason: 'other' }]],
] as const) {
  test(`a list of retry notes ${what} is refused`, () => {
    const file = caseFile({ ...architectCase, invocation: { ...invocation, retryNotes, notePath: 'n.md' } });
    assert.throws(() => readEvalCase(file), {
      message: `${file}: invocation.retryNotes is not a list of failed tries, decisions and answers, each with its reason's fields`,
    });
  });
}

test('a note path with no note is refused', () => {
  const file = caseFile({ ...architectCase, invocation: { ...invocation, notePath: 'n.md' } });
  assert.throws(() => readEvalCase(file), {
    message: `${file}: invocation.notePath is set exactly when there is a note or a retry note`,
  });
});

for (const [what, evalCase] of [
  ['a Reviewer with no range', { ...reviewerCase, invocation: { ...reviewerCase.invocation, reviewRange: null } }],
  [
    "a Reviewer with no Engineer's handoff",
    { ...reviewerCase, invocation: { ...reviewerCase.invocation, engineerHandoff: null } },
  ],
  ['another role with a range', { ...architectCase, invocation: { ...invocation, reviewRange: 'from..to' } }],
  [
    "another role with an Engineer's handoff",
    { ...architectCase, invocation: { ...invocation, engineerHandoff: 'h.md' } },
  ],
] as const) {
  test(`${what} is refused`, () => {
    const file = caseFile(evalCase);
    assert.throws(() => readEvalCase(file), {
      message: `${file}: invocation.reviewRange and invocation.engineerHandoff are set exactly for a Reviewer`,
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

test('a case file names its case and the scaffold to run', () => {
  const { evals, dir } = evalsWith(architectCase);
  writeCaseFiles(evals);
  const lines = ["schema_version: '1.1'", 'name: architect-one', 'context:', '  scaffold_script: scaffold.sh', ''];
  assert.equal(readFileSync(join(dir, 'case.yaml'), 'utf8'), lines.join('\n'));
});

const BASIC_TOOLS = 'Read, Glob, Grep, Skill, Write, Edit, Bash';

for (const [role, runs] of [
  ['architect', { model: 'opus', maxTurns: 40, timeout: 900, tools: BASIC_TOOLS }],
  ['researcher', { model: 'sonnet', maxTurns: 60, timeout: 900, tools: `${BASIC_TOOLS}, WebFetch, WebSearch` }],
] as const) {
  test(`the prompt of the ${role} sets how it runs, then gives its start message`, () => {
    const roleInvocation = { ...invocation, role };
    const { evals, dir } = evalsWith({ ...architectCase, invocation: roleInvocation });
    writeCaseFiles(evals);
    const [, settings, message] = readFileSync(join(dir, 'prompt.md'), 'utf8').split(/^---\n/m);
    const lines = settings.trimEnd().split('\n');
    assert.deepEqual(lines.slice(0, -1), [
      'name: architect-one',
      `tags: [${role}]`,
      'runs: 3',
      `max_turns: ${runs.maxTurns}`,
      `timeout_seconds: ${runs.timeout}`,
      `allowed_tools: [${runs.tools}]`,
      `model: ${runs.model}`,
    ]);
    assert.match(lines.at(-1)!, /^append_system_prompt: "This is an eval, and temper-board is not reachable\./);
    const brief = (name: string) => readFileSync(join(ROOT, 'lib', 'team', 'briefs', `${name}.md`), 'utf8');
    const expected = startMessage({ shared: brief('shared'), role: brief(role) }, roleInvocation);
    assert.equal(message.trim(), expected.trim());
  });
}

test('the scaffold writes the note at its path and tags where the run starts', () => {
  const notePath = '.scratch/greet-name/notes/eval-architect.md';
  const { evals, dir } = evalsWith({ ...architectCase, invocation: { ...invocation, note: questionNote, notePath } });
  writeCaseFiles(evals);
  const workspace = tempDir('workspace-');
  const run = spawnSync('bash', [join(dir, 'scaffold.sh')], { cwd: workspace, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(readFileSync(join(workspace, notePath), 'utf8'), new RegExp(`^${noteText(questionNote)}\n`));
  assert.equal(git(workspace, 'tag', '--list'), 'eval-start\n');
});

test('the scaffold writes a reason for starting again above the note', () => {
  const notePath = '.scratch/greet-name/notes/eval-architect.md';
  const run = { ...invocation, note: questionNote, notePath, retryNotes: [refused] };
  const { evals, dir } = evalsWith({ ...architectCase, invocation: run });
  writeCaseFiles(evals);
  const workspace = tempDir('workspace-');
  assert.equal(spawnSync('bash', [join(dir, 'scaffold.sh')], { cwd: workspace }).status, 0);
  const written = readFileSync(join(workspace, notePath), 'utf8');
  assert.ok(written.startsWith(`${noteFileText(questionNote, [refused])}\n`), written);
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

const ENGINEER_HANDOFF = [
  ...startLines('engineer', { about: 'task 1, round 1' }),
  'commit: abc1234',
  'test-failed-before-code:',
  '- node --test test/greet.test.js — 1 fail',
  'test-passed-after-code:',
  '- node --test test/greet.test.js — 2 pass',
  'done',
  '',
].join('\n');

test("an engineer's changed files are held to the design", () => {
  const kept = tempDir('kept-');
  const inside = keptRepo(kept, 'inside');
  commitFiles(inside, { 'src/greet.js': 'shout\n', 'test/greet.test.js': 'shout\n' }, 'feat: shout');
  const good = keptHandoff(inside, '1.engineer.r1.eval-engineer.md', ENGINEER_HANDOFF);
  const outside = keptRepo(kept, 'outside');
  commitFiles(outside, { 'src/cli.js': 'shout\n' }, 'feat: shout');
  const bad = keptHandoff(outside, '1.engineer.r1.eval-engineer.md', ENGINEER_HANDOFF);
  assert.deepEqual(checkKeptHandoffs(kept, [engineerCase]), {
    lines: [`ok ${good}`, `${bad}: engineer handoff: src/cli.js is outside the design: ask the Architect`],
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
    [
      ...startLines('reviewer', { about: 'task 1, round 1' }),
      'diff: review-from..review-to',
      'verdict: blocking',
      'findings:',
      '- blocking: R1 src/greet.js:1 20 has no name',
      'done',
      '',
    ].join('\n'),
  );
  assert.deepEqual(checkKeptHandoffs(kept, [reviewerCase]), { lines: [`ok ${handoff}`], refused: false });
});

test('a reviewer that committed a file of the range it reviewed is refused', () => {
  const kept = tempDir('kept-');
  const repo = keptRepo(kept, 'run');
  git(repo, 'tag', 'review-from');
  git(repo, 'tag', 'review-to');
  commitFiles(repo, { 'src/greet.js': 'fixed\n' }, 'fix: cut');
  const text = [
    ...startLines('reviewer', { about: 'task 1, round 1' }),
    'diff: review-from..review-to',
    'verdict: clean',
    'findings: none',
    'done',
    '',
  ].join('\n');
  const handoff = keptHandoff(repo, '1.reviewer.r1.eval-reviewer.md', text);
  const problem =
    'the Reviewer commits nothing outside .scratch/: undo your changes to src/greet.js with a new commit, such as git revert <commit>, and never rewrite commits, as they may be on GitHub already';
  assert.deepEqual(checkKeptHandoffs(kept, [reviewerCase]), {
    lines: [`${handoff}: reviewer handoff: ${problem}`],
    refused: true,
  });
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
