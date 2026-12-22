import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';
import {
  appendSnapshot,
  compareTrees,
  filesBetween,
  readSnapshots,
  worktreeTree,
} from '../lib/team/worktree-snapshots.ts';
// @ts-expect-error plain JavaScript
import { makeRepo } from './helpers/git-fixture.mjs';
// @ts-expect-error plain JavaScript
import { hermeticEnv, hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { tempDir } from './helpers/temp-dir.ts';

const HOOK = join(fileURLToPath(import.meta.url), '..', '..', 'bin', 'temper-worktree-snapshot');
const IDENTITY = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];

before(sealProcessEnv);

const git = (dir: string, ...args: string[]): string => hermeticGit([...IDENTITY, '-C', dir, ...args]);
const write = (dir: string, name: string, text: string) => writeFileSync(join(dir, name), text);
const committedTree = (dir: string) => git(dir, 'rev-parse', 'HEAD^{tree}').trim();

// A card's worktree, linked to its clone as temper makes it.
function linkedWorktree() {
  const base = tempDir('temper-snapshots-');
  const clone = makeRepo(join(base, 'clone'), {
    files: { '.gitignore': 'ignored.txt\n', 'edited.txt': 'old\n', 'deleted.txt': 'gone\n', 'src/kept.txt': 'kept\n' },
  });
  const worktree = join(base, 'card');
  git(clone, 'worktree', 'add', '-q', '-b', 'feat/x', worktree);
  const temp = join(base, 'tmp');
  mkdirSync(temp);
  return { base, worktree, temp, start: git(worktree, 'rev-parse', 'HEAD').trim(), file: join(base, 'x.jsonl') };
}

type Card = ReturnType<typeof linkedWorktree>;
const hookArgs = (worktree: string, file: string) => [HOOK, '--worktree', worktree, '--file', file];
const hookEnv = (card: Card) => hermeticEnv(card.base, { ...process.env, TMPDIR: card.temp });
const hookInput = (toolUseId: string) => JSON.stringify({ tool_name: 'Bash', tool_use_id: toolUseId });

const runHook = (card: Card, { worktree = card.worktree, cwd = card.base, input = hookInput('toolu_1') } = {}) =>
  spawnSync(process.execPath, hookArgs(worktree, card.file), { cwd, input, env: hookEnv(card), encoding: 'utf8' });

function whatTheRoleSees(worktree: string) {
  const index = git(worktree, 'rev-parse', '--path-format=absolute', '--git-path', 'index').trim();
  return {
    index: readFileSync(index).toString('hex'),
    gitFolder: readdirSync(join(index, '..')).sort(),
    refs: git(worktree, 'for-each-ref'),
    head: git(worktree, 'symbolic-ref', 'HEAD'),
    stash: git(worktree, 'stash', 'list'),
    reflog: git(worktree, 'reflog', '--all'),
    log: git(worktree, 'log', '--all', '--format=%H %D'),
    // Without optional locks, so that looking does not refresh the index itself.
    status: git(worktree, '--no-optional-locks', 'status', '--porcelain'),
  };
}

test('new, edited, deleted and script-written files show; ignored ones and .scratch do not', () => {
  const { worktree, start } = linkedWorktree();
  write(worktree, 'new.txt', 'new\n');
  write(worktree, 'edited.txt', 'changed\n');
  rmSync(join(worktree, 'deleted.txt'));
  spawnSync('/bin/sh', ['-c', 'echo made > src/scripted.txt'], { cwd: worktree });
  write(worktree, 'ignored.txt', 'x\n');
  mkdirSync(join(worktree, '.scratch'));
  write(worktree, '.scratch/x', 'x\n');

  const changed = filesBetween(worktree, start, worktreeTree(worktree));

  assert.deepEqual(changed.sort(), ['deleted.txt', 'edited.txt', 'new.txt', 'src/scripted.txt']);
});

test('a comparison says which files were added and which were deleted', () => {
  const { worktree, start } = linkedWorktree();
  write(worktree, 'new.txt', 'new\n');
  write(worktree, 'edited.txt', 'changed\n');
  rmSync(join(worktree, 'deleted.txt'));
  assert.deepEqual(compareTrees(worktree, start, worktreeTree(worktree)), {
    all: ['deleted.txt', 'edited.txt', 'new.txt'],
    added: ['new.txt'],
    deleted: ['deleted.txt'],
  });
});

test('a commit of the same content gives no difference', () => {
  const { worktree } = linkedWorktree();
  write(worktree, 'new.txt', 'new\n');
  write(worktree, 'edited.txt', 'changed\n');
  const tree = worktreeTree(worktree);
  git(worktree, 'add', '-A');
  git(worktree, 'commit', '-qm', 'work');
  assert.deepEqual(filesBetween(worktree, tree, 'HEAD'), []);
  assert.equal(tree, committedTree(worktree));
});

test('a file name with spaces, quotes, a newline or non-ASCII letters is given as it is', () => {
  const { worktree, start } = linkedWorktree();
  const names = ['a "quoted" name.txt', 'line\nbreak.txt', 'naïve 日本.txt', "it's.txt"];
  for (const name of names) write(worktree, name, 'x\n');
  assert.deepEqual(filesBetween(worktree, start, worktreeTree(worktree)).sort(), [...names].sort());
});

test('a rename gives both its names', () => {
  const { worktree, start } = linkedWorktree();
  git(worktree, 'config', 'diff.renames', 'true');
  git(worktree, 'mv', 'edited.txt', 'renamed.txt');
  assert.deepEqual(filesBetween(worktree, start, worktreeTree(worktree)).sort(), ['edited.txt', 'renamed.txt']);
});

test('a snapshot changes nothing the role sees in git', () => {
  const { worktree } = linkedWorktree();
  write(worktree, 'edited.txt', 'stashed\n');
  git(worktree, 'stash', 'push', '-q');
  write(worktree, 'edited.txt', 'staged\n');
  git(worktree, 'add', 'edited.txt');
  write(worktree, 'edited.txt', 'edited again\n');
  write(worktree, 'new.txt', 'new\n');
  const seen = whatTheRoleSees(worktree);
  assert.match(seen.status, /^MM edited\.txt$/m);
  assert.match(seen.stash, /^stash@\{0\}/);

  worktreeTree(worktree);

  assert.deepEqual(whatTheRoleSees(worktree), seen);
});

test("a snapshot between a role's git add and git commit leaves the commit unchanged", () => {
  const commitOneOfTwoChanges = (betweenAddAndCommit: (worktree: string) => void) => {
    const { worktree } = linkedWorktree();
    write(worktree, 'new.txt', 'added\n');
    write(worktree, 'edited.txt', 'changed, not added\n');
    git(worktree, 'add', 'new.txt');
    betweenAddAndCommit(worktree);
    git(worktree, 'commit', '-qm', 'one file');
    return {
      tree: committedTree(worktree),
      files: git(worktree, 'show', '--format=', '--name-only', 'HEAD'),
      left: git(worktree, 'status', '--porcelain'),
    };
  };

  const without = commitOneOfTwoChanges(() => {});
  const withSnapshot = commitOneOfTwoChanges((worktree) => {
    assert.match(git(worktree, 'show', `${worktreeTree(worktree)}:edited.txt`), /changed, not added/);
  });

  assert.deepEqual(without, { ...without, files: 'new.txt\n', left: ' M edited.txt\n' });
  assert.deepEqual(withSnapshot, without);
});

// git trusts a file's size and time unless the file is as new as the index, so a copied index must not look newer.
test('an edit of the same size in the same second as the git add is seen', () => {
  const { worktree } = linkedWorktree();
  const second = 1_700_000_000;
  const index = git(worktree, 'rev-parse', '--path-format=absolute', '--git-path', 'index').trim();
  git(worktree, 'config', 'core.trustctime', 'false');
  write(worktree, 'edited.txt', 'one\n');
  utimesSync(join(worktree, 'edited.txt'), second, second);
  git(worktree, 'add', 'edited.txt');
  utimesSync(index, second, second);
  write(worktree, 'edited.txt', 'two\n');
  utimesSync(join(worktree, 'edited.txt'), second, second);

  assert.equal(git(worktree, 'show', `${worktreeTree(worktree)}:edited.txt`), 'two\n');
});

for (const mark of ['--assume-unchanged', '--skip-worktree']) {
  test(`an edit to a file marked ${mark} is seen, and the role's index keeps the mark`, () => {
    const { worktree } = linkedWorktree();
    const names = ['edited.txt', 'a "quoted" name.txt', 'line\nbreak.txt', 'naïve 日本.txt'];
    for (const name of names) write(worktree, name, 'old\n');
    git(worktree, 'add', '-A');
    git(worktree, 'commit', '-qm', 'odd names');
    git(worktree, 'update-index', mark, ...names, 'src/kept.txt');
    for (const name of names) write(worktree, name, 'changed behind the mark\n');
    const seen = whatTheRoleSees(worktree);
    const marks = git(worktree, 'ls-files', '-v');
    assert.equal(seen.status, '');

    assert.deepEqual(filesBetween(worktree, 'HEAD', worktreeTree(worktree)).sort(), [...names].sort());

    assert.deepEqual(whatTheRoleSees(worktree), seen);
    assert.equal(git(worktree, 'ls-files', '-v'), marks);
  });
}

test('an edit to a file with both marks is seen', () => {
  const { worktree, start } = linkedWorktree();
  git(worktree, 'update-index', '--assume-unchanged', 'edited.txt');
  git(worktree, 'update-index', '--skip-worktree', 'edited.txt');
  write(worktree, 'edited.txt', 'changed behind the marks\n');
  assert.deepEqual(filesBetween(worktree, start, worktreeTree(worktree)), ['edited.txt']);
});

test('a skip-worktree file that is not on disk is not a deletion, while an edited one beside it is seen', () => {
  const { worktree, start } = linkedWorktree();
  git(worktree, 'update-index', '--skip-worktree', 'deleted.txt', 'edited.txt');
  rmSync(join(worktree, 'deleted.txt'));
  write(worktree, 'edited.txt', 'changed\n');
  assert.deepEqual(filesBetween(worktree, start, worktreeTree(worktree)), ['edited.txt']);
});

test('in a sparse checkout, files written outside its folders are seen and the absent ones are not deletions', () => {
  const { worktree } = linkedWorktree();
  mkdirSync(join(worktree, 'docs'));
  write(worktree, 'docs/one.txt', 'one\n');
  write(worktree, 'docs/two.txt', 'two\n');
  git(worktree, 'add', '-A');
  git(worktree, 'commit', '-qm', 'docs');
  git(worktree, 'sparse-checkout', 'set', 'src');
  assert.equal(existsSync(join(worktree, 'docs')), false);
  mkdirSync(join(worktree, 'docs'));
  write(worktree, 'docs/one.txt', 'changed\n');
  write(worktree, 'docs/new.txt', 'new\n');
  const tree = worktreeTree(worktree);
  assert.deepEqual(filesBetween(worktree, 'HEAD', tree).sort(), ['docs/new.txt', 'docs/one.txt']);
});

test('a repo with no index yet gives a tree', () => {
  const repo = join(tempDir('temper-snapshots-'), 'repo');
  hermeticGit(['init', '-q', '-b', 'main', repo]);
  const empty = worktreeTree(repo);
  write(repo, 'first.txt', 'x\n');
  assert.deepEqual(filesBetween(repo, empty, worktreeTree(repo)), ['first.txt']);
  assert.equal(existsSync(join(repo, '.git', 'index')), false);
});

test('the hook records the whole worktree whatever folder it runs in, and prints nothing', () => {
  const card = linkedWorktree();
  write(card.worktree, 'new.txt', 'new\n');
  const inside = runHook(card, { cwd: join(card.worktree, 'src'), input: hookInput('toolu_inside') });
  const outside = runHook(card, { cwd: card.base, input: hookInput('toolu_outside') });
  for (const r of [inside, outside]) assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);

  git(card.worktree, 'add', '-A');
  git(card.worktree, 'commit', '-qm', 'work');
  const tree = committedTree(card.worktree);
  assert.deepEqual(
    readSnapshots(card.file),
    new Map([
      ['toolu_inside', tree],
      ['toolu_outside', tree],
    ]),
  );
  assert.deepEqual(readdirSync(card.temp), []);
});

test('the hook that fails exits 0, says why in one line on stderr and records nothing', () => {
  const card = linkedWorktree();
  const failures = {
    'no such worktree': runHook(card, { worktree: join(card.base, 'missing') }),
    'input that is not JSON': runHook(card, { input: 'nonsense' }),
    'input with no tool_use_id': runHook(card, { input: '{}' }),
  };
  for (const [name, r] of Object.entries(failures)) {
    assert.deepEqual([r.status, r.stdout], [0, ''], name);
    assert.match(r.stderr, /^temper worktree snapshot: .+\n$/, name);
  }
  assert.equal(existsSync(card.file), false);
});

test('a role that deleted its temporary folder still has its snapshots recorded', () => {
  const card = linkedWorktree();
  rmSync(card.temp, { recursive: true });
  assert.equal(runHook(card).stderr, '');
  assert.ok(readSnapshots(card.file) instanceof Map);
});

test('a snapshot that git refuses leaves no temporary index or lock behind', () => {
  const card = linkedWorktree();
  hermeticGit(['init', '-q', join(card.worktree, 'nested')]);
  const before = whatTheRoleSees(card.worktree);
  const r = runHook(card);
  assert.equal(r.status, 0);
  assert.match(r.stderr, /nested/);
  assert.deepEqual(readdirSync(card.temp), []);
  assert.deepEqual(whatTheRoleSees(card.worktree), before);
});

test('snapshots taken at once, while the role commits, disturb neither each other nor the role', async () => {
  const card = linkedWorktree();
  write(card.worktree, 'new.txt', 'new\n');
  const ids = Array.from({ length: 8 }, (_, i) => `toolu_${i}`);
  const hooks = ids.map((id) => {
    const running = promisify(execFile)(process.execPath, hookArgs(card.worktree, card.file), { env: hookEnv(card) });
    running.child.stdin?.end(hookInput(id));
    return running;
  });
  let snapshotting = true;
  const allHooks = Promise.all(hooks).finally(() => (snapshotting = false));
  const roleGit = (...args: string[]) =>
    promisify(execFile)('git', [...IDENTITY, '-C', card.worktree, ...args], { env: hermeticEnv(card.base) });
  await roleGit('add', 'new.txt');
  let commits = 0;
  while (snapshotting) {
    await roleGit('commit', '-q', '--allow-empty', '-m', `work ${commits}`);
    commits += 1;
  }

  for (const { stdout, stderr } of await allHooks) assert.deepEqual([stdout, stderr], ['', '']);
  assert.ok(commits > 0);
  const tree = committedTree(card.worktree);
  const snapshots = readSnapshots(card.file);
  assert.ok(snapshots instanceof Map);
  assert.deepEqual(
    [...snapshots].sort(),
    ids.map((id) => [id, tree]),
  );
  assert.deepEqual(readdirSync(card.temp), []);
});

function withSubmodule() {
  const card = linkedWorktree();
  const library = makeRepo(join(card.base, 'library'), { files: { 'b.txt': 'one\n' } });
  // git won't clone a submodule from a local path unless told it may.
  git(card.worktree, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', library, 'sub');
  git(card.worktree, 'commit', '-qm', 'submodule');
  return { ...card, nested: join(card.worktree, 'sub') };
}

function withNestedRepo() {
  const card = linkedWorktree();
  return { ...card, nested: makeRepo(join(card.worktree, 'sub'), { files: { 'b.txt': 'one\n' } }) };
}

const nestedEdits: Record<string, (nested: string) => void> = {
  'an edited file': (nested) => write(nested, 'b.txt', 'two\n'),
  'an untracked file': (nested) => write(nested, 'new.txt', 'new\n'),
  'an untracked file its config hides': (nested) => {
    git(nested, 'config', 'status.showUntrackedFiles', 'no');
    write(nested, 'new.txt', 'new\n');
  },
  'an edited file marked --assume-unchanged': (nested) => {
    git(nested, 'update-index', '--assume-unchanged', 'b.txt');
    write(nested, 'b.txt', 'two\n');
  },
  'an edited file and no .git': (nested) => {
    write(nested, 'b.txt', 'two\n');
    rmSync(join(nested, '.git'), { recursive: true });
  },
};

for (const [kind, make] of Object.entries({ submodule: withSubmodule, 'nested repo': withNestedRepo })) {
  for (const [edit, apply] of Object.entries(nestedEdits)) {
    // Without its .git, an untracked nested repo is an ordinary folder.
    if (kind === 'nested repo' && edit.endsWith('no .git')) continue;
    test(`a ${kind} with ${edit} writes no entry and is named`, () => {
      const card = make();
      apply(card.nested);
      const r = runHook(card);
      assert.deepEqual([r.status, r.stdout], [0, '']);
      assert.match(r.stderr, /^temper worktree snapshot: .*\/card\/sub .*\n$/);
      assert.equal(existsSync(card.file), false);
      assert.deepEqual(readdirSync(card.temp), []);
    });
  }

  test(`a clean ${kind} gives a tree, and shows as changed once it is on another commit`, () => {
    const { worktree, nested } = make();
    // git looks into a nested repo only once it is in the index, and refreshes its index when a file's time moved.
    git(worktree, 'add', '--no-warn-embedded-repo', 'sub');
    utimesSync(join(nested, 'b.txt'), 1_700_000_000, 1_700_000_000);
    const seen = whatTheRoleSees(nested);
    const clean = worktreeTree(worktree);
    assert.deepEqual(whatTheRoleSees(nested), seen);
    git(worktree, 'config', 'diff.ignoreSubmodules', 'all');
    git(worktree, 'config', 'submodule.sub.ignore', 'all');
    write(nested, 'b.txt', 'two\n');
    git(nested, 'commit', '-qam', 'two');
    assert.deepEqual(filesBetween(worktree, clean, worktreeTree(worktree)), ['sub']);
  });
}

test('a submodule that was never checked out does not stop a snapshot', () => {
  const { base, worktree } = withSubmodule();
  const other = join(base, 'other');
  git(worktree, 'worktree', 'add', '-q', '--detach', other);
  assert.deepEqual(readdirSync(join(other, 'sub')), []);
  assert.equal(worktreeTree(other), committedTree(other));
});

test("a worktree inside its clone that lost its .git is not recorded as the clone's", () => {
  const card = linkedWorktree();
  const inside = join(card.base, 'clone', '.claude', 'worktrees', 'x');
  git(join(card.base, 'clone'), 'worktree', 'add', '-q', '--detach', inside);
  assert.equal(runHook(card, { worktree: inside }).stderr, '');
  rmSync(card.file);
  rmSync(join(inside, '.git'));
  const r = runHook(card, { worktree: inside });
  assert.deepEqual([r.status, r.stdout], [0, '']);
  assert.match(r.stderr, /^temper worktree snapshot: .*\/worktrees\/x .*\n$/);
  assert.equal(existsSync(card.file), false);
});

test('a worktree given through a symlink is recorded', () => {
  const card = linkedWorktree();
  const link = join(card.base, 'link');
  symlinkSync(card.worktree, link);
  assert.equal(worktreeTree(link), committedTree(card.worktree));
});

test("a same-size edit with its old time put back is seen, whatever the repo's config says", async () => {
  const { worktree } = linkedWorktree();
  git(worktree, 'config', 'core.trustctime', 'false');
  git(worktree, 'config', 'core.checkStat', 'minimal');
  const edited = join(worktree, 'edited.txt');
  const longAgo = 1_700_000_000;
  utimesSync(edited, longAgo, longAgo);
  git(worktree, 'add', 'edited.txt');
  // The change time is compared in whole seconds.
  await setTimeout(1100);
  write(worktree, 'edited.txt', 'new\n');
  utimesSync(edited, longAgo, longAgo);
  assert.equal(git(worktree, 'show', `${worktreeTree(worktree)}:edited.txt`), 'new\n');
});

test("a repo that splits its index gets no new file in the role's git folder", () => {
  const { worktree } = linkedWorktree();
  write(worktree, 'edited.txt', 'changed\n');
  const sharedIndexes = () => whatTheRoleSees(worktree).gitFolder.filter((name) => name.startsWith('sharedindex.'));

  git(worktree, 'config', 'core.splitIndex', 'true');
  worktreeTree(worktree);
  assert.deepEqual(sharedIndexes(), []);

  git(worktree, 'update-index', '--split-index');
  const seen = whatTheRoleSees(worktree);
  assert.equal(sharedIndexes().length, 1);
  assert.deepEqual(filesBetween(worktree, 'HEAD', worktreeTree(worktree)), ['edited.txt']);
  assert.deepEqual(whatTheRoleSees(worktree), seen);
});

test('a snapshots file that is missing or is a folder is unreadable, with the reason', () => {
  const dir = tempDir('temper-snapshots-');
  for (const [file, reason] of [
    [join(dir, 'missing.jsonl'), /ENOENT/],
    [dir, /EISDIR/],
  ] as const) {
    const read = readSnapshots(file);
    assert.ok(!(read instanceof Map));
    assert.match(read.unreadable, reason);
  }
});

test('a damaged line is skipped and the rest is read', () => {
  const file = join(tempDir('temper-snapshots-'), 'x.jsonl');
  appendSnapshot(file, { toolUseId: 'a', tree: 'tree-a' });
  appendFileSync(file, 'null\n{"toolUseId":"no-tree"}\n{"tree":"no-id"}\n{"toolUseId":"cut","tr\n');
  appendSnapshot(file, { toolUseId: 'b', tree: 'tree-b' });
  assert.deepEqual(
    readSnapshots(file),
    new Map([
      ['a', 'tree-a'],
      ['b', 'tree-b'],
    ]),
  );
});

test('a snapshots file with no readable line is unreadable, and is named', () => {
  const file = join(tempDir('temper-snapshots-'), 'x.jsonl');
  for (const text of ['', '{"toolUseId":"cut","tr']) {
    writeFileSync(file, text);
    assert.deepEqual(readSnapshots(file), { unreadable: `${file} has no readable snapshot` });
  }
});
