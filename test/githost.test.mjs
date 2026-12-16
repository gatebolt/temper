import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, existsSync, readdirSync, readFileSync, realpathSync, statSync,
  writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeBare, makeRepo, refsOf } from './helpers/git-fixture.mjs';
import { assertInside, hermeticEnv, hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import * as host from '../lib/githost/plain.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'temper-repo');
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
const git = (...args) => hermeticGit(args).trim();

sealProcessEnv();

let tmp;
beforeEach(() => { tmp = realpathSync(mkdtempSync(join(tmpdir(), 'temper-githost-'))); });
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

// Every path the bin is handed must sit under this test's temp dir, or the test throws before spawning it.
function repo(verb, args) {
  const paths = Object.entries(args)
    .filter(([k]) => /^(folder|loopFolder|barePath|clonePath|loopClonePath|originPath)$/.test(k));
  assert.ok(paths.length, `no repo path in ${JSON.stringify(args)}`);
  for (const [k, p] of paths) assertInside(tmp, p, { mustExist: false, what: k });
  const r = spawnSync(process.execPath, [BIN, verb, '--json', JSON.stringify(args)], {
    encoding: 'utf8',
    cwd: tmp,
    env: hermeticEnv(tmp, {
      PATH: process.env.PATH, HOME: tmp, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }),
  });
  return { code: r.status, stderr: r.stderr, json: r.stdout ? JSON.parse(r.stdout) : undefined };
}
const ok = (verb, args) => { const r = repo(verb, args); assert.equal(r.code, 0, r.stderr); return r.json; };

function objectFiles(gitDir) {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) out.push({ p, nlink: statSync(p).nlink });
    }
  };
  walk(join(gitDir, 'objects'));
  return out;
}
const shared = (gitDir) => objectFiles(gitDir).filter((f) => f.nlink > 1);

function overwriteObject(file) {
  chmodSync(file, 0o644);
  writeFileSync(file, 'not the object any more');
}

test('new app: bare repo, clone with origin, initial commit with Board, Origin and Gates lines', () => {
  const barePath = join(tmp, 'git', 'shop.git');
  const clonePath = join(tmp, 'dev', 'shop');
  const out = ok('new-app', { name: 'shop', barePath, clonePath, boardLine: 'kaneo project p1' });
  assert.deepEqual(out, { loopFolder: clonePath, originPath: barePath });
  assert.equal(git('-C', clonePath, 'remote', 'get-url', 'origin'), barePath);
  assert.equal(git('--git-dir', barePath, 'symbolic-ref', '--short', 'HEAD'), 'main');
  assert.equal(git('--git-dir', barePath, 'log', '--format=%s', 'main'), 'start shop');
  const md = readFileSync(join(clonePath, '.claude', 'temper.md'), 'utf8');
  assert.match(md, /^- Gates: none$/m);
  assert.match(md, /^- Risky paths: none$/m);
  assert.match(md, /^- Verify: none$/m);
  assert.match(md, /^- Commits: subject line only, lowercase, at most 80 characters, saying what changed; one logical change per commit, and each commit passes its gates$/m);
  assert.match(md, /^- Board: kaneo project p1$/m);
  assert.match(md, new RegExp(`^- Origin: ${barePath.replace(/[.]/g, '\\.')}$`, 'm'));
  assert.match(readFileSync(join(clonePath, '.gitignore'), 'utf8'), /^\.claude\/worktrees\/$/m);
  assert.ok(existsSync(join(clonePath, 'README.md')));
  assert.equal(git('-C', clonePath, 'status', '--porcelain'), '');
});

test('no clone temper makes shares an object file with the bare repo', () => {
  const app = ok('new-app', {
    name: 'shop', barePath: join(tmp, 'git', 'shop.git'), clonePath: join(tmp, 'dev', 'shop'),
    boardLine: 'kaneo project p1' });
  const mine = makeRepo(join(tmp, 'mine'), { files: { 'a.txt': 'a\n' } });
  const own = ok('attach', {
    folder: mine, barePath: join(tmp, 'git', 'mine.git'), loopClonePath: join(tmp, 'mine-temper'),
    boardLine: 'kaneo project p2' });
  const standIn = makeBare(join(tmp, 'github.git'));
  const theirs = makeRepo(join(tmp, 'theirs'), { remote: standIn, files: { 'b.txt': 'b\n' } });
  git('-C', theirs, 'push', '-q', 'origin', 'main');
  const remote = ok('attach', {
    folder: theirs, barePath: join(tmp, 'git', 'theirs.git'), loopClonePath: join(tmp, 'theirs-temper'),
    boardLine: 'kaneo project p3' });
  for (const { originPath, loopFolder } of [app, own, remote]) {
    assert.ok(objectFiles(originPath).length > 0, originPath);
    assert.deepEqual(shared(originPath), [], `bare ${originPath}`);
    assert.deepEqual(shared(join(loopFolder, '.git')), [], `loop ${loopFolder}`);
  }
});

test('an object overwritten through a hard-linked clone changes the bare repo; unsharing first stops it, and fsck finds it', () => {
  // A plain local clone, which hard-links its objects.
  const bare = makeBare(join(tmp, 'app.git'));
  const seed = makeRepo(join(tmp, 'seed'), { remote: bare, files: { 'README.md': 'real\n' } });
  git('-C', seed, 'push', '-q', 'origin', 'main');
  const loop = join(tmp, 'loop');
  git('clone', '-q', bare, loop);
  const blob = git('--git-dir', bare, 'rev-parse', 'main:README.md');
  const objectPath = (gitDir) => join(gitDir, 'objects', blob.slice(0, 2), blob.slice(2));
  assert.ok(statSync(objectPath(bare)).nlink > 1, 'the old clone shares the object');

  assert.ok(host.unshareObjects(bare) > 0);
  assert.deepEqual(shared(bare), []);
  overwriteObject(objectPath(join(loop, '.git')));
  assert.equal(git('--git-dir', bare, 'show', 'main:README.md'), 'real');
  host.verifyBare(bare);

  // Without unsharing, fsck notices the write.
  const bare2 = makeBare(join(tmp, 'app2.git'));
  git('-C', seed, 'push', '-q', bare2, 'main');
  const loop2 = join(tmp, 'loop2');
  git('clone', '-q', bare2, loop2);
  overwriteObject(objectPath(join(loop2, '.git')));
  assert.throws(() => host.verifyBare(bare2), /the bare repo fails git fsck/);
});

test('new app refuses existing paths', () => {
  const barePath = join(tmp, 'a.git');
  const clonePath = join(tmp, 'a');
  makeBare(barePath);
  assert.notEqual(repo('new-app', { name: 'a', barePath, clonePath, boardLine: 'x' }).code, 0);
  rmSync(barePath, { recursive: true });
  makeRepo(clonePath);
  assert.notEqual(repo('new-app', { name: 'a', barePath, clonePath, boardLine: 'x' }).code, 0);
  assert.equal(existsSync(barePath), false);
});

test('existing repo with no remote: bare created, becomes origin', () => {
  const folder = makeRepo(join(tmp, 'app'));
  const barePath = join(tmp, 'app.git');
  const out = ok('attach', { folder, barePath, loopClonePath: join(tmp, 'app-temper'), boardLine: 'kaneo project p2' });
  assert.deepEqual(out, { loopFolder: folder, originPath: barePath, mode: 'origin' });
  assert.equal(git('-C', folder, 'remote', 'get-url', 'origin'), barePath);
  assert.equal(git('--git-dir', barePath, 'rev-parse', 'main'), git('-C', folder, 'rev-parse', 'main'));
  assert.match(readFileSync(join(folder, '.git', 'info', 'exclude'), 'utf8'), /^\.claude\/worktrees\/$/m);
  const md = readFileSync(join(folder, '.claude', 'temper.md'), 'utf8');
  assert.match(md, /^- Board: kaneo project p2$/m);
  assert.match(md, /^- Origin: .*app\.git$/m);
  assert.equal(git('-C', folder, 'status', '--porcelain', '-uall'), '');
  assert.equal(git('-C', folder, 'log', '-1', '--format=%s'), 'link the kaneo board');
});

test('attach with no remote needs no loop clone path, and with a remote refuses to go without one', () => {
  const folder = makeRepo(join(tmp, 'app'));
  assert.equal(ok('attach', { folder, barePath: join(tmp, 'app.git'), boardLine: 'kaneo project p2' }).mode, 'origin');
  const remote = makeRepo(join(tmp, 'other'), { remote: makeBare(join(tmp, 'gh.git')) });
  const r = repo('attach', { folder: remote, barePath: join(tmp, 'other.git'), boardLine: 'kaneo project p3' });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /loopClonePath is missing/);
  assert.equal(existsSync(join(tmp, 'other.git')), false);
});

test('attach runs none of the folder\'s hooks, through the same safe git as the runner', () => {
  const folder = makeRepo(join(tmp, 'app'));
  const marker = join(tmp, 'hook-ran');
  mkdirSync(join(folder, '.git', 'hooks'), { recursive: true });
  for (const hook of ['pre-commit', 'commit-msg', 'post-commit', 'pre-push', 'reference-transaction']) {
    writeFileSync(join(folder, '.git', 'hooks', hook), `#!/bin/sh\ntouch '${marker}'\n`);
    chmodSync(join(folder, '.git', 'hooks', hook), 0o755);
  }
  ok('attach',
    { folder, barePath: join(tmp, 'app.git'), loopClonePath: join(tmp, 'app-temper'), boardLine: 'kaneo project p2' });
  assert.equal(existsSync(marker), false, 'a hook in the folder ran');
});

test('attach writes a Gates: none line and the other default fields when the repo had no temper.md', () => {
  const folder = makeRepo(join(tmp, 'app'));
  ok('attach',
    { folder, barePath: join(tmp, 'app.git'), loopClonePath: join(tmp, 'app-temper'), boardLine: 'kaneo project p2' });
  const md = readFileSync(join(folder, '.claude', 'temper.md'), 'utf8').split('\n');
  assert.deepEqual(md.slice(0, 6), ['# temper', '', '- Gates: none', '- Risky paths: none', '- Verify: none', md[5]]);
  assert.match(md[5], /^- Commits: subject line only, lowercase/);
  assert.equal(git('--git-dir', join(tmp, 'app.git'), 'show', 'main:.claude/temper.md').split('\n')
    .filter((l) => l.startsWith('- Gates: ')).length, 1);
});

test('attach keeps an existing Gates line and adds only the fields that are missing', () => {
  const folder = makeRepo(join(tmp, 'app'), {
    files: { 'README.md': '# app\n', '.claude/temper.md': '# temper\n\n- Gates: npm test\n- Verify: npm run e2e\n' } });
  ok('attach',
    { folder, barePath: join(tmp, 'app.git'), loopClonePath: join(tmp, 'app-temper'), boardLine: 'kaneo project p2' });
  const md = readFileSync(join(folder, '.claude', 'temper.md'), 'utf8');
  assert.equal(md.match(/^- Gates: /gm).length, 1);
  assert.match(md, /^- Gates: npm test$/m);
  assert.match(md, /^- Verify: npm run e2e$/m);
  assert.match(md, /^- Risky paths: none$/m);
  assert.match(md, /^- Commits: /m);
  assert.match(md, /^- Board: kaneo project p2$/m);
});

test('attach with no remote refuses a folder off its default branch, before creating anything', () => {
  const folder = makeRepo(join(tmp, 'app'));
  git('-C', folder, 'checkout', '-q', '-b', 'feature/x');
  const barePath = join(tmp, 'app.git');
  const r = repo('attach', { folder, barePath, loopClonePath: join(tmp, 'l'), boardLine: 'x' });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /not on main/);
  assert.equal(existsSync(barePath), false);
});

test('existing GitHub remote is untouched', () => {
  const standIn = makeBare(join(tmp, 'github.git'));
  const folder = makeRepo(join(tmp, 'app'), { remote: standIn });
  git('-C', folder, 'push', '-q', 'origin', 'main');
  const refsBefore = refsOf(standIn);
  const urlBefore = git('-C', folder, 'remote', 'get-url', 'origin');
  const barePath = join(tmp, 'app.git');
  const loopClonePath = join(tmp, 'app-temper');
  const out = ok('attach', { folder, barePath, loopClonePath, boardLine: 'kaneo project p3' });
  assert.deepEqual(out, { loopFolder: loopClonePath, originPath: barePath, mode: 'temper-remote' });
  assert.equal(git('-C', folder, 'remote', 'get-url', 'origin'), urlBefore);
  assert.equal(git('-C', folder, 'remote', 'get-url', 'temper'), barePath);
  assert.equal(git('-C', loopClonePath, 'remote', 'get-url', 'origin'), barePath);
  assert.notEqual(loopClonePath, folder);
  assert.equal(refsOf(standIn), refsBefore);
  assert.equal(existsSync(join(folder, '.claude', 'temper.md')), false, 'nothing is written into the user\'s folder');
  assert.equal(git('-C', folder, 'status', '--porcelain', '-uall'), '');
  assert.match(readFileSync(join(loopClonePath, '.claude', 'temper.md'), 'utf8'), /^- Origin: /m);
  assert.equal(git('-C', loopClonePath, 'status', '--porcelain', '-uall'), '');
  assert.equal(git('-C', loopClonePath, 'log', '-1', '--format=%s'), 'link the kaneo board');
  assert.equal(git('--git-dir', barePath, 'rev-parse', 'main'), git('-C', loopClonePath, 'rev-parse', 'HEAD'));
  assert.equal(git('-C', loopClonePath, 'rev-parse', 'origin/main'), git('-C', loopClonePath, 'rev-parse', 'HEAD'));
  assert.match(readFileSync(join(loopClonePath, '.git', 'info', 'exclude'), 'utf8'), /^\.claude\/worktrees\/$/m);
});

test('default-branch reads the bare repo HEAD', () => {
  const bare = makeBare(join(tmp, 'x.git'));
  git('--git-dir', bare, 'symbolic-ref', 'HEAD', 'refs/heads/trunk');
  assert.deepEqual(ok('default-branch', { originPath: bare }), { defaultBranch: 'trunk' });
});

function publishFixture() {
  const barePath = join(tmp, 'p.git');
  const clonePath = join(tmp, 'p');
  ok('new-app', { name: 'p', barePath, clonePath, boardLine: 'x' });
  git('-C', clonePath, 'checkout', '-q', '-b', 'story/one');
  writeFileSync(join(clonePath, 'a.txt'), 'a');
  git(...ID, '-C', clonePath, 'add', '-A');
  git(...ID, '-C', clonePath, 'commit', '-q', '-m', 'one');
  return { barePath, clonePath };
}

test('publish pushes main and keeps the story branch on the bare repo', () => {
  const { barePath, clonePath } = publishFixture();
  const sha = git('-C', clonePath, 'rev-parse', 'HEAD');
  ok('publish', { loopFolder: clonePath, mainCommit: sha, defaultBranch: 'main', branch: 'story/one' });
  assert.equal(git('--git-dir', barePath, 'rev-parse', 'main'), sha);
  assert.equal(git('--git-dir', barePath, 'rev-parse', 'story/one'), sha);
});

test('the plain host publishes to its own bare repo, whatever the folder\'s origin remote names', () => {
  const { barePath, clonePath } = publishFixture();
  const elsewhere = makeBare(join(tmp, 'elsewhere.git'));
  git('-C', clonePath, 'remote', 'set-url', 'origin', elsewhere);
  const sha = git('-C', clonePath, 'rev-parse', 'HEAD');
  host.plainHost(barePath)
    .publish({ loopFolder: clonePath, mainCommit: sha, defaultBranch: 'main', branch: 'story/one' });
  assert.equal(git('--git-dir', barePath, 'rev-parse', 'main'), sha);
  assert.equal(String(refsOf(elsewhere)).trim(), '', 'nothing went to the folder\'s origin');
});

test('publish runs none of the bare repo\'s own hooks, which a card session could have written', () => {
  const { barePath, clonePath } = publishFixture();
  const marker = join(tmp, 'hook-ran');
  mkdirSync(join(barePath, 'hooks'), { recursive: true });
  for (const hook of ['pre-receive', 'update', 'post-receive', 'reference-transaction']) {
    writeFileSync(join(barePath, 'hooks', hook), `#!/bin/sh\ntouch '${marker}'\n`);
    chmodSync(join(barePath, 'hooks', hook), 0o755);
  }
  const sha = git('-C', clonePath, 'rev-parse', 'HEAD');
  ok('publish', { loopFolder: clonePath, mainCommit: sha, defaultBranch: 'main', branch: 'story/one' });
  assert.equal(git('--git-dir', barePath, 'rev-parse', 'main'), sha);
  assert.equal(existsSync(marker), false, 'a bare repo hook ran');
});

test('publish refuses a non-fast-forward', () => {
  const { barePath, clonePath } = publishFixture();
  const before = git('--git-dir', barePath, 'rev-parse', 'main');
  git(...ID, '-C', clonePath, 'checkout', '-q', '--orphan', 'other');
  git(...ID, '-C', clonePath, 'commit', '-q', '--allow-empty', '-m', 'unrelated');
  const sha = git('-C', clonePath, 'rev-parse', 'HEAD');
  const r = repo('publish', { loopFolder: clonePath, mainCommit: sha, defaultBranch: 'main', branch: 'other' });
  assert.notEqual(r.code, 0);
  assert.equal(git('--git-dir', barePath, 'rev-parse', 'main'), before);
  assert.throws(() => git('--git-dir', barePath, 'rev-parse', '--verify', 'refs/heads/other'));
});

test('attach from a feature branch sets the bare HEAD to the default branch', () => {
  const seed = makeRepo(join(tmp, 'seed'));
  git('-C', seed, 'branch', '-m', 'trunk');
  const standIn = makeBare(join(tmp, 'github.git'));
  git('--git-dir', standIn, 'symbolic-ref', 'HEAD', 'refs/heads/trunk');
  git('-C', seed, 'push', '-q', standIn, 'trunk');
  const folder = join(tmp, 'app');
  git('clone', '-q', standIn, folder);
  git('-C', folder, 'checkout', '-q', '-b', 'feature/x');
  const barePath = join(tmp, 'app.git');
  ok('attach', { folder, barePath, loopClonePath: join(tmp, 'l'), boardLine: 'x' });
  assert.equal(git('--git-dir', barePath, 'symbolic-ref', '--short', 'HEAD'), 'trunk');
  assert.equal(ok('default-branch', { originPath: barePath }).defaultBranch, 'trunk');
});

test('attach refuses a folder with no discoverable default branch', () => {
  const folder = makeRepo(join(tmp, 'app'));
  git('-C', folder, 'branch', '-m', 'dev');
  const r = repo('attach', { folder, barePath: join(tmp, 'app.git'), loopClonePath: join(tmp, 'l'), boardLine: 'x' });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /default branch/);
  assert.equal(existsSync(join(tmp, 'app.git')), false);
});

test('the fixtures refuse an undefined or outside dir', () => {
  assert.throws(() => makeRepo(undefined), /hermetic:/);
  assert.throws(() => makeBare(undefined), /hermetic:/);
  assert.throws(() => makeRepo(join(process.cwd(), 'x')), /hermetic:/);
  assert.throws(() => refsOf(undefined), /hermetic:/);
});

test('the plain host refuses undefined or empty repo paths instead of falling back to the cwd', () => {
  const folder = makeRepo(join(tmp, 'app'));
  const head = git('-C', folder, 'rev-parse', 'HEAD');
  for (const [fn, args] of [
    [host.createNewApp, { name: 'a', barePath: undefined, clonePath: join(tmp, 'c'), boardLine: 'x' }],
    [host.createNewApp, { name: 'a', barePath: join(tmp, 'a.git'), clonePath: '', boardLine: 'x' }],
    [host.attachExisting,
      { folder: undefined, barePath: join(tmp, 'a.git'), loopClonePath: join(tmp, 'l'), boardLine: 'x' }],
    [host.attachExisting, { folder, barePath: undefined, loopClonePath: join(tmp, 'l'), boardLine: 'x' }],
    [host.publish, { loopFolder: undefined, mainCommit: head, defaultBranch: 'main' }],
    [host.publish, { loopFolder: folder, mainCommit: '', defaultBranch: 'main' }],
    [host.publish, { loopFolder: folder, mainCommit: head, defaultBranch: undefined }],
  ]) assert.throws(() => fn(args), /is missing/, JSON.stringify(args));
  assert.throws(() => host.defaultBranch(undefined), /is missing/);
  assert.throws(() => host.defaultBranch(''), /is missing/);
  assert.equal(existsSync(join(tmp, 'a.git')), false);
  assert.equal(git('-C', folder, 'rev-parse', 'HEAD'), head);
});

test('temper-repo refuses a missing path argument', () => {
  const r = spawnSync(process.execPath, [BIN, 'default-branch', '--json', '{}'],
    { encoding: 'utf8', cwd: tmp, env: hermeticEnv(tmp, { PATH: process.env.PATH, HOME: tmp }) });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /originPath is missing/);
});

test('temper-repo exits 2 on a usage error and 1 on a failure', () => {
  const env = hermeticEnv(tmp, { PATH: process.env.PATH, HOME: tmp });
  for (const [args, message] of [[['default-branch'], /usage: temper-repo/],
    [['nope', '--json', '{}'], /unknown verb nope/], [['default-branch', '--json', '{'], /not valid JSON/]]) {
    const r = spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', cwd: tmp, env });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, message);
  }
  const r = spawnSync(process.execPath,
    [BIN, 'default-branch', '--json', JSON.stringify({ originPath: join(tmp, 'none.git') })],
    { encoding: 'utf8', cwd: tmp, env });
  assert.equal(r.status, 1, r.stderr);
});

test('temper-repo expands a leading ~/ in its path arguments to the home folder', () => {
  const args = { name: 'app', barePath: '~/app.git', clonePath: '~/app', boardLine: 'kaneo project p1' };
  const r = spawnSync(process.execPath, [BIN, 'new-app', '--json', JSON.stringify(args)], {
    encoding: 'utf8',
    cwd: tmp,
    env: hermeticEnv(tmp, {
      PATH: process.env.PATH, HOME: tmp, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com',
      GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com' }),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { loopFolder: join(tmp, 'app'), originPath: join(tmp, 'app.git') });
  assert.equal(existsSync(join(tmp, '~')), false);
  assert.match(readFileSync(join(tmp, 'app', '.claude', 'temper.md'), 'utf8'),
    new RegExp(`^- Origin: ${join(tmp, 'app.git')}$`, 'm'));
});

// ---- the GitHub host, against a bare repo as its remote and a fake gh ----
const { githubHost } = await import('../lib/githost/github.mjs');
const { fakeGh, fakeGhEnv } = await import('./helpers/fake-gh.mjs');
const { fakeBin } = await import('./helpers/fake-bin.mjs');

function ghFixture(state) {
  const remote = makeBare(join(tmp, 'remote.git'));
  const seed = makeRepo(join(tmp, 'seed'), { remote });
  hermeticGit(['-C', seed, 'push', '-q', 'origin', 'main']);
  const stateFile = join(tmp, 'gh-state.json');
  const gh = fakeGh(join(tmp, 'bin'), stateFile, state);
  const host = githubHost({ repo: 'o/r', remote, gh, env: fakeGhEnv(stateFile) });
  const calls = () => readFileSync(`${stateFile}.calls`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const setState = (patch) => writeFileSync(stateFile, JSON.stringify({
    ...JSON.parse(readFileSync(stateFile, 'utf8')), ...patch }));
  return { remote, seed, host, calls, setState, stateFile };
}
const pr = (over) => ({ number: 7, head: 'feat/x', base: 'main', url: 'https://github.com/o/r/pull/7',
  state: 'OPEN', checks: [], title: 't', body: 'b', ...over });

test('github host: ensureClone clones once and refuses a clone of another repo', () => {
  const { host, remote } = ghFixture();
  const dir = join(tmp, 'clones', 'o', 'r');
  host.ensureClone(dir);
  assert.ok(existsSync(join(dir, 'README.md')));
  host.ensureClone(dir);
  const other = githubHost({ repo: 'o/other', remote: makeBare(join(tmp, 'other.git')) });
  assert.throws(() => other.ensureClone(dir), /not /);
  assert.equal(git('-C', dir, 'config', '--get', 'remote.origin.url'), remote);
});

test('github host: ensureClone matches ssh and https urls of one repo', () => {
  const a = githubHost({ repo: 'O/R' });
  const dir = join(tmp, 'c');
  hermeticGit(['init', '-q', '-b', 'main', dir]);
  hermeticGit(['-C', dir, 'remote', 'add', 'origin', 'git@github.com:o/r.git']);
  a.ensureClone(dir);
  assert.throws(() => githubHost({ repo: 'o/z' }).ensureClone(dir), /not /);
});

test('github host: pushBranch pushes without force', () => {
  const { remote, seed, stateFile } = ghFixture();
  // a git on PATH that records each push argv, then runs the real git
  const realGit = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();
  const log = join(tmp, 'git-calls.jsonl');
  fakeBin(join(tmp, 'gitbin'), 'git', `#!/usr/bin/env node
require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');
const r = require('node:child_process').spawnSync(${JSON.stringify(realGit)}, process.argv.slice(2), { stdio: 'inherit' });
process.exit(r.status ?? 1);
`);
  const host = githubHost({ repo: 'o/r', remote, gh: join(tmp, 'bin', 'gh'),
    env: { ...fakeGhEnv(stateFile), PATH: `${join(tmp, 'gitbin')}:${process.env.PATH}` } });
  const pushes = [];
  host.ensureClone(join(tmp, 'w'));
  const w = join(tmp, 'w');
  git('-C', w, 'checkout', '-q', '-b', 'feat/x');
  hermeticGit([...ID, '-C', w, 'commit', '-q', '--allow-empty', '-m', 'one']);
  host.pushBranch(w, 'feat/x');
  assert.equal(git('--git-dir', remote, 'rev-parse', 'feat/x'), git('-C', w, 'rev-parse', 'HEAD'));
  // the remote branch moves to a commit that is not an ancestor
  git('-C', seed, 'checkout', '-q', '-b', 'feat/x');
  hermeticGit([...ID, '-C', seed, 'commit', '-q', '--allow-empty', '-m', 'other']);
  git('-C', seed, 'push', '-q', '--force', 'origin', 'feat/x');
  hermeticGit([...ID, '-C', w, 'commit', '-q', '--allow-empty', '-m', 'two']);
  assert.throws(() => host.pushBranch(w, 'feat/x'));
  pushes.push(...readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((a) => a.includes('push')));
  assert.ok(pushes.length >= 2);
  assert.notEqual(git('--git-dir', remote, 'rev-parse', 'feat/x'), git('-C', w, 'rev-parse', 'HEAD'));
  for (const argv of pushes) {
    assert.ok(!argv.some((a) => /^--force|^\+/.test(a)), JSON.stringify(argv));
  }
});

test('github host: openPr sends the body on stdin and returns the number and url', () => {
  const { host, stateFile } = ghFixture({ prs: [pr()] });
  const made = host.openPr({ head: 'feat/y', base: 'main', title: 'Title', body: 'the body\nline two' });
  assert.deepEqual(made, { number: 8, url: 'https://github.com/o/r/pull/8' });
  const saved = JSON.parse(readFileSync(stateFile, 'utf8')).prs.find((p) => p.number === 8);
  assert.equal(saved.body, 'the body\nline two');
  assert.equal(saved.title, 'Title');
  assert.equal(saved.base, 'main');
});

test('github host: findPr finds an existing PR for the head, any state', () => {
  const { host } = ghFixture({ prs: [pr({ state: 'MERGED' })] });
  assert.deepEqual(host.findPr('feat/x'), { number: 7, url: 'https://github.com/o/r/pull/7', state: 'MERGED' });
  assert.equal(host.findPr('nope'), null);
});

test('github host: prState maps OPEN, MERGED, CLOSED', () => {
  const { host, setState } = ghFixture();
  for (const [s, want] of [['OPEN', 'open'], ['MERGED', 'merged'], ['CLOSED', 'closed']]) {
    setState({ prs: [pr({ state: s })] });
    assert.equal(host.prState(7), want);
  }
});

test('github host: checks reads the buckets', () => {
  const { host, setState } = ghFixture();
  for (const [checks, want] of [[['pass'], 'green'], [['pass', 'pending'], 'pending'], [['pass', 'fail'], 'red'],
    [['cancel'], 'red'], [['skipping'], 'none'], [['pass', 'skipping'], 'green'], [[], 'none']]) {
    setState({ prs: [pr({ checks })] });
    assert.equal(host.checks(7), want, JSON.stringify(checks));
  }
});

test('github host: failedLog returns the last failed run log tail', () => {
  const log = Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join('\n');
  const { host } = ghFixture({ runs: { 'feat/x': { id: 42, log } } });
  const tail = host.failedLog('feat/x').split('\n');
  assert.equal(tail.length, 200);
  assert.equal(tail.at(-1), 'line 300');
  assert.equal(host.failedLog('none'), '');
});

test('github host: checks reads the json gh prints with exit 1 or 8', () => {
  const { host, setState, calls } = ghFixture();
  setState({ prs: [pr({ checks: ['pass', 'pending'] })] });
  assert.equal(host.checks(7), 'pending');
  setState({ prs: [pr({ checks: ['pass', 'fail'] })] });
  assert.equal(host.checks(7), 'red');
  assert.equal(calls().length, 2);
});

test('github host: failedLog survives a log over 1 MiB', () => {
  const log = Array.from({ length: 40000 }, (_, i) => `line ${i + 1} ${'x'.repeat(40)}`).join('\n');
  assert.ok(log.length > 1024 * 1024);
  const { host } = ghFixture({ runs: { 'feat/x': { id: 1, log } } });
  const tail = host.failedLog('feat/x').split('\n');
  assert.equal(tail.length, 200);
  assert.match(tail.at(-1), /^line 40000 /);
});

test('github host: openPr and prState refuse output they cannot read', () => {
  const { host, setState } = ghFixture({ prs: [pr({ state: 'DRAFT' })] });
  assert.throws(() => host.prState(7), /unknown pull request state/);
  setState({ prs: [] });
  const noUrl = fakeBin(join(tmp, 'nourl'), 'gh', '#!/bin/sh\necho created\n');
  assert.throws(() => githubHost({ repo: 'o/r', gh: noUrl }).openPr({ head: 'h', base: 'b', title: 't', body: '' }),
    /no pull request url/);
});
