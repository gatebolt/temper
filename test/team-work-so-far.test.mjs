import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { withTrailers } from '../lib/conventional.ts';
import { cardNames, makeWorktree } from '../lib/team/card-worktree.ts';
import { planPath, scratchDir } from '../lib/team/core/card-files.ts';
import { hasCodeOfRoleSince, workSoFar } from '../lib/team/work-so-far.ts';
import { cardRepo, commitFiles, git, plantedProgram, plantNestedRepo, write } from './helpers/card-repo.mjs';
import { sealProcessEnv } from './helpers/hermetic.mjs';

const TICKET = 'KAN-12';
const CODE = 'lib/export.ts';
const byRole = withTrailers('feat: work', { card: TICKET, sessions: ['session-1'] });

beforeEach(sealProcessEnv);

function cardAtWork() {
  const repo = cardRepo({ files: { '.gitignore': '.scratch/\n', [CODE]: 'export {};\n' } });
  const names = cardNames({ ticket: TICKET, title: 'Export csv' });
  const worktree = makeWorktree(repo.ctx, names);
  const { slug } = names;
  return {
    ...repo,
    slug,
    worktree,
    from: worktree.head(),
    files: () => workSoFar(worktree, slug).files,
    hasCode: (from) => hasCodeOfRoleSince(worktree, from),
  };
}

const note = (slug) => ({
  role: 'engineer',
  sessionId: 'session-2',
  notePath: `${scratchDir(slug)}notes/1.md`,
  note: null,
  retryNotes: [{
    reason: 'memory-full', to: 'engineer', about: { role: 'engineer', task: 2, round: 1 }, tokens: null, commits: null,
  }],
});

function landOnMain({ base, host, clone }) {
  const elsewhere = join(base, 'elsewhere');
  commitFiles(elsewhere, { 'other.ts': 'export {};\n' }, withTrailers('feat: other', { card: 'KAN-9', sessions: ['s9'] }));
  git(elsewhere, 'push', '-q', 'origin', 'main');
  host.fetch();
  host.fetchInto(clone);
}

for (const [what, work] of [
  ['nothing', () => {}],
  ["temper's note for the next session", ({ worktree, slug }) => worktree.commitNote(note(slug))],
  ['the unfinished work that temper saved', ({ worktree }) => {
    write(worktree.path, { [CODE]: 'half done\n' });
    worktree.saveUnfinished('the Engineer', null);
  }],
  ["a Tech lead's plan", ({ worktree, slug }) => commitFiles(worktree.path, { [planPath(slug)]: 'a plan\n' }, byRole)],
  ["a person's commit", ({ worktree }) => commitFiles(worktree.path, { [CODE]: 'by hand\n' }, 'fix: by hand')],
  ['a merge of main with the commit of another card', (t) => {
    commitFiles(t.worktree.path, { 'by-hand.ts': 'export {};\n' }, 'fix: by hand');
    landOnMain(t);
    assert.deepEqual(t.worktree.mergeBase(), { conflicts: [] });
    assert.ok(existsSync(join(t.worktree.path, 'other.ts')));
  }],
]) {
  test(`${what} is no code of a role`, () => {
    const t = cardAtWork();
    work(t);
    assert.equal(t.hasCode(t.from), false);
  });
}

test("a role's commit of code counts, also under a later note, and not once it is older than the start", () => {
  const { worktree, slug, from, hasCode } = cardAtWork();
  const code = commitFiles(worktree.path, { [CODE]: 'export const a = 1;\n' }, byRole);
  worktree.commitNote(note(slug));
  assert.equal(hasCode(from), true);
  assert.equal(hasCode(code), false);
});

test('the work so far names the newest commit', () => {
  const { worktree, slug } = cardAtWork();
  const code = commitFiles(worktree.path, { [CODE]: 'export const a = 1;\n' }, byRole);
  assert.equal(workSoFar(worktree, slug).commit, code);
});

for (const [what, first, then] of [
  ['a changed file changes again', { [CODE]: 'one\n' }, { [CODE]: 'two\n' }],
  ['a new file changes', { 'new file.ts': 'one\n' }, { 'new file.ts': 'two\n' }],
  ['a new file is added', {}, { 'new.ts': '' }],
]) {
  test(`the files differ once ${what}, and are the same again with the same text`, () => {
    const { worktree, files } = cardAtWork();
    write(worktree.path, first);
    const before = files();
    assert.equal(files(), before);
    write(worktree.path, then);
    assert.notEqual(files(), before);
    for (const file of Object.keys(then)) rmSync(join(worktree.path, file));
    write(worktree.path, { [CODE]: 'export {};\n', ...first });
    assert.equal(files(), before);
  });
}

test("a draft in the card's own .scratch/ folder counts, which git ignores, and one of another card does not", () => {
  const { worktree, slug, files } = cardAtWork();
  const none = files();
  write(worktree.path, { '.scratch/another-card/design.md': 'a draft\n' });
  assert.equal(files(), none);
  const draft = `${scratchDir(slug)}design.md`;
  write(worktree.path, { [draft]: 'a draft\n' });
  const first = files();
  assert.notEqual(first, none);
  write(worktree.path, { [draft]: 'a longer draft\n' });
  assert.notEqual(files(), first);
});

test('a file that cannot be read counts by its name alone', () => {
  const { worktree, base, files } = cardAtWork();
  rmSync(join(worktree.path, CODE));
  const deleted = files();
  const outside = join(base, 'outside.txt');
  writeFileSync(outside, 'one\n');
  symlinkSync(outside, join(worktree.path, 'link.txt'));
  const linked = files();
  assert.notEqual(linked, deleted);
  writeFileSync(outside, 'two\n');
  assert.equal(files(), linked);
});

test('the work so far is read beside a git command of the role, and takes no lock', () => {
  const { worktree, files } = cardAtWork();
  const inGitFolder = (name) => git(worktree.path, 'rev-parse', '--path-format=absolute', '--git-path', name);
  const before = files();
  // git status writes the index anew when a file's time changed and its text did not.
  utimesSync(join(worktree.path, CODE), new Date(0), new Date(0));
  const index = readFileSync(inGitFolder('index'));
  assert.equal(files(), before);
  assert.deepEqual(readFileSync(inGitFolder('index')), index);

  writeFileSync(inGitFolder('index.lock'), '');
  assert.equal(files(), before);
  assert.ok(existsSync(inGitFolder('index.lock')));
});

test('no program of a nested repo runs', () => {
  const { worktree, base, files } = cardAtWork();
  const { program, ran } = plantedProgram(base);
  plantNestedRepo(worktree.path, 'nested', program);
  files();
  assert.equal(ran(), false);
});

test('a worktree that a role made unsafe is refused by both', () => {
  const { worktree, slug, from } = cardAtWork();
  const folder = git(worktree.path, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  mkdirSync(join(folder, 'info'), { recursive: true });
  writeFileSync(join(folder, 'info', 'grafts'), '');
  assert.throws(() => workSoFar(worktree, slug), /grafts file/);
  assert.throws(() => hasCodeOfRoleSince(worktree, from), /grafts file/);
});
