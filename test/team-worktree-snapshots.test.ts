import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import { text } from 'node:stream/consumers';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { changesBetween, readSnapshots, saveSnapshot } from '../lib/team/worktree-snapshots.ts';
// @ts-expect-error plain JavaScript
import { makeRepo } from './helpers/git-fixture.mjs';
// @ts-expect-error plain JavaScript
import { hermeticEnv, hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { tempDir } from './helpers/temp-dir.ts';

const HOOK = join(fileURLToPath(import.meta.url), '..', '..', 'bin', 'temper-worktree-snapshot');
const IDENTITY = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];

before(sealProcessEnv);

const git = (dir: string, ...args: string[]): string => hermeticGit([...IDENTITY, '-C', dir, ...args]);

// A card's worktree, linked to its clone as temper makes it.
function linkedWorktree() {
  const base = tempDir('temper-snapshots-');
  const clone = makeRepo(join(base, 'clone'), {
    files: { '.gitignore': 'ignored.txt\n', 'edited.txt': 'old\n', 'deleted.txt': 'gone\n', 'src/kept.txt': 'kept\n' },
  });
  const worktree = join(base, 'card');
  git(clone, 'worktree', 'add', '-q', '-b', 'feat/x', worktree);
  const records = join(base, 'records');
  mkdirSync(records);
  const file = join(records, 'session.snapshots.jsonl');
  const write = (name: string, content: string) => writeFileSync(join(worktree, name), content);
  const snapshot = (toolUseId = 'toolu_1') => {
    saveSnapshot({ worktree, file, toolUseId, folder: worktree });
    const saved = readSnapshots(file).get(toolUseId);
    assert.ok(saved && 'tree' in saved, JSON.stringify(saved));
    return saved.tree;
  };
  return { base, worktree, records, file, write, snapshot };
}

const indexOf = (worktree: string) =>
  git(worktree, 'rev-parse', '--path-format=absolute', '--git-path', 'index').trim();

function whatTheRoleSees(worktree: string) {
  return {
    // Without optional locks, so that looking does not refresh the index itself.
    status: git(worktree, '--no-optional-locks', 'status', '--porcelain'),
    index: readFileSync(indexOf(worktree)).toString('hex'),
    refs: git(worktree, 'for-each-ref'),
    reflog: git(worktree, 'reflog', '--all'),
    stash: git(worktree, 'stash', 'list'),
  };
}

async function runHook(card: { base: string; worktree: string; file: string }, input: string, env = {}) {
  const hook = spawn(process.execPath, [HOOK, '--worktree', card.worktree, '--file', card.file], {
    cwd: card.base,
    env: hermeticEnv(card.base, { ...process.env, ...env }),
  });
  hook.stdin.end(input);
  const [stdout, stderr, [status]] = await Promise.all([text(hook.stdout), text(hook.stderr), once(hook, 'close')]);
  return { status, stdout, stderr };
}

const hookInput = (toolUseId: string, cwd: string) =>
  JSON.stringify({ tool_name: 'Bash', tool_use_id: toolUseId, cwd });

test('new, edited, deleted and script-written files show; ignored files and .scratch do not', () => {
  const { worktree, write, snapshot } = linkedWorktree();
  write('new.txt', 'new\n');
  write('edited.txt', 'changed\n');
  rmSync(join(worktree, 'deleted.txt'));
  execFileSync('/bin/sh', ['-c', 'echo made > src/scripted.txt'], { cwd: worktree });
  write('ignored.txt', 'x\n');
  mkdirSync(join(worktree, '.scratch'));
  write('.scratch/note.md', 'x\n');

  assert.deepEqual(changesBetween(worktree, 'HEAD', snapshot()), [
    { file: 'deleted.txt', status: 'D' },
    { file: 'edited.txt', status: 'M' },
    { file: 'new.txt', status: 'A' },
    { file: 'src/scripted.txt', status: 'A' },
  ]);
});

test('a snapshot between git add and git commit leaves the commit, git status, the index file, refs, reflog and stash as they were', () => {
  const { worktree, write, snapshot } = linkedWorktree();
  write('edited.txt', 'stashed\n');
  git(worktree, 'stash', 'push', '-q');
  write('new.txt', 'added\n');
  write('edited.txt', 'changed, not added\n');
  git(worktree, 'add', 'new.txt');
  const seen = whatTheRoleSees(worktree);
  assert.match(seen.stash, /^stash@\{0\}/);

  const tree = snapshot();

  assert.deepEqual(whatTheRoleSees(worktree), seen);
  assert.equal(git(worktree, 'show', `${tree}:edited.txt`), 'changed, not added\n');
  git(worktree, 'commit', '-qm', 'one file');
  assert.equal(git(worktree, 'show', '--format=', '--name-only', 'HEAD'), 'new.txt\n');
  assert.equal(git(worktree, 'status', '--porcelain'), ' M edited.txt\n');
});

// git trusts a file's size and time unless the file is as new as the index.
test('an edit of the same size in the same second as the git add is seen', () => {
  const { worktree, write, snapshot } = linkedWorktree();
  const second = 1_700_000_000;
  const writeInThatSecond = (content: string) => {
    write('edited.txt', content);
    utimesSync(join(worktree, 'edited.txt'), second, second);
  };
  git(worktree, 'config', 'core.trustctime', 'false');
  writeInThatSecond('one\n');
  git(worktree, 'add', 'edited.txt');
  utimesSync(indexOf(worktree), second, second);
  writeInThatSecond('two\n');

  assert.equal(git(worktree, 'show', `${snapshot()}:edited.txt`), 'two\n');
});

test('a file added with git add -f though it is ignored shows', () => {
  const { worktree, write, snapshot } = linkedWorktree();
  write('ignored.txt', 'x\n');
  git(worktree, 'add', '-f', 'ignored.txt');
  assert.deepEqual(changesBetween(worktree, 'HEAD', snapshot()), [{ file: 'ignored.txt', status: 'A' }]);
});

test('a rename shows both names', () => {
  const { worktree, snapshot } = linkedWorktree();
  git(worktree, 'config', 'diff.renames', 'true');
  git(worktree, 'mv', 'edited.txt', 'renamed.txt');
  assert.deepEqual(changesBetween(worktree, 'HEAD', snapshot()), [
    { file: 'edited.txt', status: 'D' },
    { file: 'renamed.txt', status: 'A' },
  ]);
});

test('a file name with spaces, quotes or é is given as it is', () => {
  const { worktree, write, snapshot } = linkedWorktree();
  const names = ['a "quoted" name.txt', "it's.txt", 'résumé.txt'];
  for (const name of names) write(name, 'x\n');
  const changed = changesBetween(worktree, 'HEAD', snapshot()).map(({ file }) => file);
  assert.deepEqual(changed.sort(), names.sort());
});

test('ten snapshots saved at the same time are all read back', async () => {
  const card = linkedWorktree();
  card.write('new.txt', 'new\n');
  const ids = Array.from({ length: 10 }, (_, i) => `toolu_${i}`);

  const runs = await Promise.all(ids.map((id) => runHook(card, hookInput(id, card.worktree))));

  for (const run of runs) assert.deepEqual(run, { status: 0, stdout: '', stderr: '' });
  const snapshots = readSnapshots(card.file);
  assert.deepEqual([...snapshots.keys()].sort(), ids);
  for (const saved of snapshots.values()) {
    assert.ok('tree' in saved);
    assert.deepEqual(changesBetween(card.worktree, 'HEAD', saved.tree), [{ file: 'new.txt', status: 'A' }]);
  }
  assert.deepEqual(readdirSync(card.records), ['session.snapshots.jsonl']);
});

test('a role that deleted its temporary folder still has its snapshots saved', async () => {
  const card = linkedWorktree();
  const run = await runHook(card, hookInput('toolu_1', card.worktree), { TMPDIR: join(card.base, 'deleted') });
  assert.deepEqual(run, { status: 0, stdout: '', stderr: '' });
  assert.ok(readSnapshots(card.file).has('toolu_1'));
});

// The clean filter runs while git add works through the files it has listed, so the second file is gone when git gets there.
test('a file that vanishes while the snapshot is taken does not stop it', () => {
  const { worktree, write, snapshot } = linkedWorktree();
  git(worktree, 'config', 'filter.delete-second.clean', 'rm -f second.txt; cat');
  write('.gitattributes', 'first.txt filter=delete-second\n');
  write('first.txt', 'first\n');
  write('second.txt', 'second\n');
  const tree = snapshot();
  assert.equal(existsSync(join(worktree, 'second.txt')), false);
  assert.deepEqual(changesBetween(worktree, 'HEAD', tree), [
    { file: '.gitattributes', status: 'A' },
    { file: 'first.txt', status: 'A' },
  ]);
});

test('the hook saves the real path of the folder the command starts in', async () => {
  const card = linkedWorktree();
  const link = join(card.base, 'link');
  symlinkSync(join(card.worktree, 'src'), link);
  await runHook(card, hookInput('toolu_1', link));
  assert.equal(readSnapshots(card.file).get('toolu_1')?.folder, realpathSync(join(card.worktree, 'src')));
});

for (const [missing, input] of [
  ['tool_use_id', { cwd: '/' }],
  ['cwd', { tool_use_id: 'toolu_1' }],
] as const) {
  test(`a hook with no ${missing} says so in one line, exits 1 and saves nothing`, async () => {
    const card = linkedWorktree();
    assert.deepEqual(await runHook(card, JSON.stringify(input)), {
      status: 1,
      stdout: '',
      stderr: `temper-worktree-snapshot: the hook input has no ${missing}\n`,
    });
    assert.equal(existsSync(card.file), false);
  });
}

test("a hook that git fails gives git's own reason in one line, exits 1 and saves that reason with the folder", async () => {
  const card = linkedWorktree();
  hermeticGit(['init', '-q', join(card.worktree, 'nested')]);
  const { status, stdout, stderr } = await runHook(card, hookInput('toolu_1', card.worktree));
  assert.deepEqual([status, stdout], [1, '']);
  assert.match(stderr, /^temper-worktree-snapshot: error: 'nested\/' does not have a commit checked out .*\n$/);
  const saved = readSnapshots(card.file).get('toolu_1');
  assert.ok(saved && 'problem' in saved, JSON.stringify(saved));
  assert.equal(saved.folder, realpathSync(card.worktree));
  assert.match(saved.problem, /^error: 'nested\/' does not have a commit checked out$/m);
});

// The clean filter runs when git reads the file.
test('a snapshot holds a time from before the files are read', () => {
  const { base, worktree, file, write, snapshot } = linkedWorktree();
  const readMark = join(base, 'read');
  git(worktree, 'config', 'filter.mark-read.clean', `sleep 0.05; touch '${readMark}'; cat`);
  write('.gitattributes', 'new.txt filter=mark-read\n');
  write('new.txt', 'new\n');
  const start = Date.now();
  snapshot();
  const at = readSnapshots(file).get('toolu_1')?.at;
  assert.ok(at !== undefined && at >= start && at < statSync(readMark).mtimeMs, `saved at ${at}`);
});

test('a snapshot git can not take holds its time too', () => {
  const { worktree, file, snapshot } = linkedWorktree();
  hermeticGit(['init', '-q', join(worktree, 'nested')]);
  const start = Date.now();
  assert.throws(snapshot, /nested/);
  const at = readSnapshots(file).get('toolu_1')?.at;
  assert.ok(at !== undefined && at >= start && at <= Date.now(), `saved at ${at}`);
});

test('a snapshot git can not take leaves no copy of the index behind', () => {
  const { worktree, records, file, snapshot } = linkedWorktree();
  hermeticGit(['init', '-q', join(worktree, 'nested')]);
  assert.throws(snapshot, /nested/);
  assert.deepEqual(readdirSync(records), [basename(file)]);
});

test('no snapshots file reads as no snapshots', () => {
  const { file } = linkedWorktree();
  assert.deepEqual(readSnapshots(file), new Map());
});

for (const line of [
  '{"toolUseId":"toolu_2","tr',
  '{"toolUseId":"toolu_2","at":1,"folder":"/w"}',
  '{"toolUseId":"toolu_2","at":1,"tree":"4b825dc"}',
  '{"toolUseId":"toolu_2","folder":"/w","tree":"4b825dc"}',
  'null',
]) {
  test(`a broken line throws: ${line}`, () => {
    const { file, snapshot } = linkedWorktree();
    snapshot();
    writeFileSync(file, `${line}\n`, { flag: 'a' });
    assert.throws(() => readSnapshots(file), { message: `${file} has a line that is not a snapshot: ${line}` });
  });
}
