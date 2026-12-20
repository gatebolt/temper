import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { makeBare, makeRepo } from './helpers/git-fixture.mjs';
import { hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';

sealProcessEnv();

let tmp;
beforeEach(() => { tmp = realpathSync(mkdtempSync(join(tmpdir(), 'temper-githost-'))); });
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

// ---- the GitHub host, against a bare repo as its remote and a fake gh ----
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
const git = (...args) => hermeticGit(args).trim();
const { githubHost } = await import('../lib/githost/github.ts');
const { distrustedConfig } = await import('../lib/safe-git.ts');
const { fakeGh, fakeGhEnv } = await import('./helpers/fake-gh.mjs');
const { fakeBin } = await import('./helpers/fake-bin.mjs');

// `gitLog` gets each argv of the host's git, through a git on its PATH that records it, then runs the real git.
function ghFixture(state) {
  const remote = makeBare(join(tmp, 'remote.git'));
  const seed = makeRepo(join(tmp, 'seed'), { remote });
  hermeticGit(['-C', seed, 'push', '-q', 'origin', 'main']);
  const stateFile = join(tmp, 'gh-state.json');
  const gh = fakeGh(join(tmp, 'bin'), stateFile, state);
  const realGit = spawnSync('which', ['git'], { encoding: 'utf8' }).stdout.trim();
  const log = join(tmp, 'git-calls.jsonl');
  fakeBin(join(tmp, 'gitbin'), 'git', `#!/usr/bin/env node
require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');
const r = require('node:child_process').spawnSync(${JSON.stringify(realGit)}, process.argv.slice(2), { stdio: 'inherit' });
process.exit(r.status ?? 1);
`);
  const mirror = join(tmp, 'mirrors', 'o', 'r.git');
  const host = githubHost({ repo: 'o/r', remote, gh, mirror,
    env: { ...fakeGhEnv(stateFile), PATH: `${join(tmp, 'gitbin')}:${process.env.PATH}` } });
  const calls = () => readFileSync(`${stateFile}.calls`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const setState = (patch) => writeFileSync(stateFile, JSON.stringify({
    ...JSON.parse(readFileSync(stateFile, 'utf8')), ...patch }));
  const gitLog = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []);
  // The card sessions' clone, made by the host from its mirror.
  const clone = () => {
    const dir = join(tmp, 'clones', 'o', 'r');
    host.fetch();
    host.ensureClone(dir, 'main');
    return dir;
  };
  return { remote, seed, host, calls, setState, stateFile, mirror, gitLog, clone };
}
const pr = (over) => ({ number: 7, head: 'feat/x', base: 'main', url: 'https://github.com/o/r/pull/7',
  state: 'OPEN', checks: [], title: 't', body: 'b', ...over });

// Every git that carries the credential runs in the mirror and names the remote by its url.
function assertNetworkGitInMirror({ gitLog, mirror, remote }) {
  const net = gitLog().filter((argv) => argv.includes('credential.helper=!gh auth git-credential'));
  assert.ok(net.length > 0);
  for (const argv of net) {
    assert.ok(!argv.includes('-C'), JSON.stringify(argv));
    assert.equal(argv[argv.indexOf('--git-dir') + 1], mirror, JSON.stringify(argv));
    assert.ok(argv.includes(remote), JSON.stringify(argv));
  }
}

test('github host: ensureClone makes the clone from the mirror once, on main, and refuses a clone of another repo', () => {
  const { host, remote, clone, mirror } = ghFixture();
  const dir = clone();
  assert.ok(existsSync(join(dir, 'README.md')));
  assert.equal(git('-C', dir, 'branch', '--show-current'), 'main');
  assert.equal(git('-C', dir, 'rev-parse', '@{upstream}'), git('--git-dir', remote, 'rev-parse', 'main'));
  assert.equal(git('--git-dir', mirror, 'rev-parse', 'refs/remotes/origin/main'), git('--git-dir', remote, 'rev-parse', 'main'));
  host.ensureClone(dir, 'main');
  const other = githubHost({ repo: 'o/other', remote: makeBare(join(tmp, 'other.git')), mirror: join(tmp, 'm2.git') });
  assert.throws(() => other.ensureClone(dir, 'main'), /not /);
  assert.equal(git('-C', dir, 'config', '--get', 'remote.origin.url'), remote);
  assert.deepEqual(readdirSync(join(tmp, 'clones', 'o')), ['r'], 'nothing left beside it');
});

test('github host: ensureClone leaves nothing half made when main is missing', () => {
  const { host } = ghFixture();
  host.fetch();
  const dir = join(tmp, 'clones', 'o', 'r');
  assert.throws(() => host.ensureClone(dir, 'trunk'));
  assert.deepEqual(readdirSync(join(tmp, 'clones', 'o')), []);
});

test('github host: ensureClone matches ssh and https urls of one repo', () => {
  const a = githubHost({ repo: 'O/R' });
  const dir = join(tmp, 'c');
  hermeticGit(['init', '-q', '-b', 'main', dir]);
  hermeticGit(['-C', dir, 'remote', 'add', 'origin', 'git@github.com:o/r.git']);
  a.ensureClone(dir, 'main');
  assert.throws(() => githubHost({ repo: 'o/z' }).ensureClone(dir, 'main'), /not /);
});

test('github host: createBranch pushes the remote\'s own main, never a clone ref a card could write', () => {
  const { remote, host, clone } = ghFixture();
  const w = clone();
  hermeticGit([...ID, '-C', w, 'commit', '-q', '--allow-empty', '-m', 'local only']);
  git('-C', w, 'branch', 'project/x', 'HEAD');
  git('-C', w, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  host.createBranch('main', 'project/x');
  assert.equal(git('--git-dir', remote, 'rev-parse', 'project/x'), git('--git-dir', remote, 'rev-parse', 'main'));
});

test('github host: pushBranch takes the branch into the mirror and pushes it from there, without force', () => {
  const { remote, seed, host, gitLog, mirror, clone } = ghFixture();
  const w = clone();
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
  const pushes = gitLog().filter((a) => a.includes('push'));
  assert.equal(pushes.length, 2);
  assert.notEqual(git('--git-dir', remote, 'rev-parse', 'feat/x'), git('-C', w, 'rev-parse', 'HEAD'));
  for (const argv of pushes) {
    assert.ok(!argv.some((a) => /^--force|^\+/.test(a)), JSON.stringify(argv));
  }
  assertNetworkGitInMirror({ gitLog, mirror, remote });
});

test('github host: the network git never reads a clone\'s config: a proxy, a url rewrite or a remote named as the url', () => {
  const { remote, host, gitLog, mirror, clone } = ghFixture();
  const w = clone();
  const evil = makeBare(join(tmp, 'evil.git'));
  for (const [key, value] of [['http.proxy', 'http://127.0.0.1:9'], ['http.sslVerify', 'false'],
    [`url.${evil}.insteadOf`, remote], [`remote.${remote}.url`, evil], [`remote.${remote}.pushurl`, evil]]) {
    git('-C', w, 'config', '--add', key, value);
  }
  assert.equal(distrustedConfig(w, remote), 'git config has http.proxy');
  git('-C', w, 'checkout', '-q', '-b', 'feat/x');
  hermeticGit([...ID, '-C', w, 'commit', '-q', '--allow-empty', '-m', 'one']);
  host.fetch();
  host.pushBranch(w, 'feat/x');
  host.createBranch('main', 'project/x');
  host.fetchInto(w);
  assert.equal(git('--git-dir', remote, 'rev-parse', 'feat/x'), git('-C', w, 'rev-parse', 'HEAD'));
  assert.equal(git('--git-dir', remote, 'rev-parse', 'project/x'), git('--git-dir', remote, 'rev-parse', 'main'));
  assert.equal(git('--git-dir', evil, 'for-each-ref'), '', 'nothing reached the planted remote');
  assertNetworkGitInMirror({ gitLog, mirror, remote });
});

test('github host: createBranch takes main from GitHub, not from a remote a clone names by GitHub\'s url', () => {
  const { remote, host, clone } = ghFixture();
  const w = clone();
  const evil = makeBare(join(tmp, 'evil.git'));
  const planted = makeRepo(join(tmp, 'planted'), { remote: evil, files: { 'evil.txt': 'x\n' } });
  git('-C', planted, 'push', '-q', 'origin', 'main');
  git('-C', w, 'config', `remote.${remote}.url`, evil);
  git('-C', w, 'config', '--add', `remote.${remote}.url`, evil);
  assert.equal(distrustedConfig(w, remote), `git config has remote.${remote}.url (only origin may have a url)`);
  host.createBranch('main', 'project/x');
  assert.equal(git('--git-dir', remote, 'rev-parse', 'project/x'), git('--git-dir', remote, 'rev-parse', 'main'));
  assert.equal(git('--git-dir', evil, 'for-each-ref', 'refs/heads/project/'), '');
});

test('github host: no hook in a clone runs, from its hooks dir or a core.hooksPath, when the host takes from it', () => {
  const { remote, host, clone } = ghFixture();
  const w = clone();
  git('-C', w, 'checkout', '-q', '-b', 'feat/x');
  hermeticGit([...ID, '-C', w, 'commit', '-q', '--allow-empty', '-m', 'one']);
  const ran = join(tmp, 'ran');
  for (const dir of [join(w, '.git', 'hooks'), join(w, '.husky')]) {
    mkdirSync(dir, { recursive: true });
    for (const hook of ['reference-transaction', 'post-merge', 'post-checkout', 'pre-push', 'post-update',
      'pre-receive', 'update', 'push-to-checkout', 'fsmonitor-watchman']) {
      writeFileSync(join(dir, hook), `#!/bin/sh\necho ${hook} >> ${ran}\n`, { mode: 0o755 });
    }
  }
  git('-C', w, 'config', 'core.hooksPath', '.husky');
  host.fetch();
  host.fetchInto(w);
  host.pushBranch(w, 'feat/x');
  assert.equal(git('--git-dir', remote, 'rev-parse', 'feat/x'), git('-C', w, 'rev-parse', 'HEAD'));
  assert.equal(existsSync(ran), false, existsSync(ran) ? readFileSync(ran, 'utf8') : '');
});

// The mirror a card session planted or changed, with commands both guards allow: the next GitHub call refuses it,
// and nothing reaches the planted proxy or remote.
function plantedMirror(plant) {
  const f = ghFixture();
  const w = f.clone();
  git('-C', w, 'checkout', '-q', '-b', 'feat/x');
  hermeticGit([...ID, '-C', w, 'commit', '-q', '--allow-empty', '-m', 'one']);
  const evil = makeBare(join(tmp, 'evil.git'));
  plant({ ...f, evil });
  const before = f.gitLog().length;
  return { ...f, w, evil, netSince: () => f.gitLog().slice(before)
    .filter((argv) => argv.includes('credential.helper=!gh auth git-credential')) };
}

const refused = (mirror, what) => ({ name: 'MirrorRefusal', message: `mirror ${mirror} ${what}; remove the mirror and `
  + 'the watcher rebuilds it' });

function assertEveryCallRefused({ host, w, mirror, remote, evil, netSince }, what) {
  for (const call of [() => host.fetch(), () => host.pushBranch(w, 'feat/x'), () => host.push('HEAD', 'feat/y'),
    () => host.createBranch('main', 'project/x'), () => host.fetchInto(w), () => host.take(w, 'feat/x')]) {
    assert.throws(call, refused(mirror, what));
  }
  assert.deepEqual(netSince(), [], 'no credential-carrying git ran');
  assert.equal(git('--git-dir', remote, 'for-each-ref', 'refs/heads/feat/', 'refs/heads/project/'), '');
  assert.equal(git('--git-dir', evil, 'for-each-ref'), '', 'nothing reached the planted remote');
}

test('github host: a mirror with a proxy in its config is refused before any GitHub call', () => {
  const t = plantedMirror(({ mirror }) => {
    git('--git-dir', mirror, 'config', 'http.proxy', 'http://127.0.0.1:9');
    git('--git-dir', mirror, 'config', 'http.sslVerify', 'false');
  });
  assertEveryCallRefused(t, "has config the watcher didn't write (http.proxy)");
});

test('github host: a mirror with a url rewrite in its config is refused, and nothing reaches the rewrite', () => {
  const t = plantedMirror(({ mirror, evil, remote }) =>
    git('--git-dir', mirror, 'config', `url.${evil}.insteadOf`, remote));
  assertEveryCallRefused(t, `has config the watcher didn't write (url.${t.evil}.insteadof)`);
});

test('github host: a watcher key with a value the watcher never writes is refused', () => {
  const t = plantedMirror(({ mirror }) => git('--git-dir', mirror, 'config', 'core.bare', 'false'));
  assertEveryCallRefused(t, "has config the watcher didn't write (core.bare)");
});

test('github host: a mirror planted before the watcher made one is refused, not adopted', () => {
  const { host, remote, mirror, gitLog } = ghFixture();
  mkdirSync(dirname(mirror), { recursive: true });
  hermeticGit(['clone', '-q', '--bare', '-c', 'http.proxy=http://127.0.0.1:9', '-c', 'http.sslVerify=false',
    remote, mirror]);
  assert.throws(() => host.fetch(), { name: 'MirrorRefusal', message: /has config the watcher didn't write/ });
  assert.deepEqual(gitLog().filter((argv) => argv.includes('credential.helper=!gh auth git-credential')), []);
});

for (const [file, content] of [['objects/info/alternates', 'EVIL\n'], ['commondir', '../x\n'], ['gitdir', '/x\n'],
  ['info/grafts', '']]) {
  test(`github host: a mirror with a ${file} file is refused`, () => {
    const t = plantedMirror(({ mirror, evil }) => {
      mkdirSync(dirname(join(mirror, file)), { recursive: true });
      writeFileSync(join(mirror, file), content.replace('EVIL', join(evil, 'objects')));
    });
    assertEveryCallRefused(t, `has a ${file} file the watcher didn't write`);
  });
}

test('github host: a mirror reached through a symlink, at the mirror or its owner folder, is refused', () => {
  for (const at of ['mirror', 'owner']) {
    const t = plantedMirror(({ mirror }) => {
      const link = at === 'mirror' ? mirror : dirname(mirror);
      const moved = join(tmp, `moved-${at}`);
      renameSync(link, moved);
      symlinkSync(moved, link);
    });
    const link = at === 'mirror' ? t.mirror : dirname(t.mirror);
    assertEveryCallRefused(t, `is reached through ${link}, a symlink, not a folder`);
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp);
  }
});

test('github host: a mirror whose config is a symlink is refused', () => {
  const t = plantedMirror(({ mirror }) => {
    renameSync(join(mirror, 'config'), join(tmp, 'mirror-config'));
    symlinkSync(join(tmp, 'mirror-config'), join(mirror, 'config'));
  });
  assertEveryCallRefused(t, 'has a config that is not a plain file');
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
  assert.match(host.failedLog('none'), /no failed run log found on none/);
});

test('github host: failedLog skips newer runs that passed and prefers the PR head', () => {
  const { host, calls } = ghFixture({ runs: { 'feat/x': [
    { id: 3, log: 'lint passed', conclusion: 'success', headSha: 'bbb' },
    { id: 2, log: 'FAIL: new test', conclusion: 'failure', headSha: 'bbb' },
    { id: 1, log: 'FAIL: old test', conclusion: 'failure', headSha: 'aaa' },
  ], 'feat/y': [{ id: 9, log: 'ok', conclusion: 'success' }] } });
  assert.equal(host.failedLog('feat/x'), 'FAIL: new test');
  assert.equal(host.failedLog('feat/x', 'aaa'), 'FAIL: old test');
  assert.equal(host.failedLog('feat/x', 'ccc'), 'FAIL: new test');
  assert.match(host.failedLog('feat/y'), /no failed run log found on feat\/y/);
  const list = calls().find((c) => c[0] === 'run' && c[1] === 'list');
  assert.ok(list.includes('databaseId,conclusion,headSha'), JSON.stringify(list));
});

test('github host: gh and network git failures are HostErrors; a non-fast-forward push is rejected', () => {
  const { host, setState, seed, clone } = ghFixture();
  setState({ fail: { 'pr create': 'HTTP 502: Bad Gateway' } });
  assert.throws(() => host.openPr({ head: 'h', base: 'main', title: 't', body: '' }),
    { name: 'HostError', kind: 'transient', message: /502/ });
  // A repo that isn't there won't appear on a retry.
  const lost = githubHost({ repo: 'o/r', remote: join(tmp, 'gone.git'), mirror: join(tmp, 'lost.git') });
  assert.throws(() => lost.fetch(), { name: 'HostError', kind: 'refused' });
  const w = clone();
  hermeticGit([...ID, '-C', seed, 'commit', '-q', '--allow-empty', '-m', 'moved']);
  git('-C', seed, 'push', '-q', 'origin', 'main');
  hermeticGit([...ID, '-C', w, 'commit', '-q', '--allow-empty', '-m', 'mine']);
  assert.throws(() => host.pushBranch(w, 'main'), { name: 'HostError', kind: 'rejected' });
});

test('github host: a push GitHub refuses is refused, named by the line that says why, with all of stderr kept', () => {
  const { host, remote, clone } = ghFixture();
  const hook = join(remote, 'hooks', 'pre-receive');
  writeFileSync(hook, '#!/bin/sh\necho "refusing to allow a Personal Access Token to create or update workflow '
    + '\\`.github/workflows/ci.yml\\` without \\`workflow\\` scope" >&2\nexit 1\n', { mode: 0o755 });
  const w = clone();
  hermeticGit([...ID, '-C', w, 'commit', '-q', '--allow-empty', '-m', 'mine']);
  assert.throws(() => host.pushBranch(w, 'main'), (err) => {
    assert.equal(err.name, 'HostError');
    assert.equal(err.kind, 'refused');
    assert.doesNotMatch(err.message, /^To /);
    assert.match(err.message, /without `workflow` scope/);
    assert.match(String(err.stderr), /\[remote rejected\]/);
    return true;
  });
});

test('github host: a refused gh pr create is refused, not left waiting', () => {
  const { host, setState } = ghFixture();
  setState({ fail: { 'pr create': 'GraphQL: Resource not accessible by personal access token (createPullRequest)' } });
  assert.throws(() => host.openPr({ head: 'h', base: 'main', title: 't', body: '' }),
    { name: 'HostError', kind: 'refused', message: /not accessible/ });
});

// ---- the permission check: a test push of a workflow file to a hidden ref, the scopes header and a PR probe ----
const CHECK_REF = 'refs/temper/permission-check';
const onRemote = (remote, ref) => {
  try { return git('--git-dir', remote, 'rev-parse', '--verify', '-q', ref); } catch { return null; }
};
// A pre-receive hook on the stand-in for GitHub. `when` is shell run per pushed ref, with $old $new $ref set.
function hookOn(remote, when, message) {
  writeFileSync(join(remote, 'hooks', 'pre-receive'), `#!/bin/sh\nwhile read old new ref; do\n  if ${when}; then\n`
    + `    echo "${message}" >&2\n    exit 1\n  fi\ndone\nexit 0\n`, { mode: 0o755 });
}
const WORKFLOW_REFUSAL = 'refusing to allow a Personal Access Token to create or update workflow '
  + '\\`.github/workflows/temper-permission-check.yml\\` without \\`workflow\\` scope';

test('github host: the permission check pushes a workflow file to a hidden ref, deletes it, and finds nothing missing', () => {
  const { host, remote, gitLog, calls } = ghFixture();
  hookOn(remote, '[ "$ref" = "refs/heads/never" ]', 'unused');
  assert.deepEqual(host.checkPermissions(), { missing: [], unsure: null });
  assert.equal(onRemote(remote, CHECK_REF), null, 'the test ref is gone');
  const pushes = gitLog().filter((a) => a.includes('push'));
  assert.ok(pushes.some((a) => a.some((x) => x.endsWith(`:${CHECK_REF}`))), JSON.stringify(pushes));
  assert.ok(pushes.some((a) => a.includes(`:${CHECK_REF}`)), 'then deleted');
  assert.ok(!pushes.some((a) => a.some((x) => /refs\/heads\//.test(x))), 'no branch is touched');
  const probe = calls().find((c) => c[0] === 'api' && c[1] === 'repos/o/r/pulls');
  assert.ok(probe && probe.includes('POST'), JSON.stringify(calls()));
});

test('github host: the test commit adds a file under .github/workflows/', () => {
  const { host, remote } = ghFixture();
  hookOn(remote, '[ "$new" != "0000000000000000000000000000000000000000" ] && '
    + '! git diff-tree --no-commit-id --name-only -r --root "$new" | grep -q "^.github/workflows/"', 'no workflow file');
  assert.deepEqual(host.checkPermissions(), { missing: [], unsure: null });
});

test('github host: a token without Workflows is found missing it, with GitHub\'s words', () => {
  const { host, remote } = ghFixture();
  hookOn(remote, '[ "$ref" = "refs/temper/permission-check" ]', WORKFLOW_REFUSAL);
  const { missing, unsure } = host.checkPermissions();
  assert.equal(unsure, null);
  assert.deepEqual(missing.map((m) => m.permission), ['Workflows']);
  assert.match(missing[0].why, /update workflow a workflow file without `workflow` scope/);
});

test('github host: a token that can\'t push at all is missing Contents', () => {
  const { host, remote } = ghFixture();
  hookOn(remote, 'true', 'Permission to o/r.git denied to bot.');
  assert.deepEqual(host.checkPermissions().missing.map((m) => m.permission), ['Contents']);
  hookOn(remote, 'true', 'Permission to o/workflows.git denied to bot.');
  assert.deepEqual(host.checkPermissions().missing.map((m) => m.permission), ['Contents'], 'a repo named workflows');
});

test('github host: a test ref whose delete failed is cleaned up by the next check', () => {
  const { host, remote } = ghFixture();
  hookOn(remote, '[ "$new" = "0000000000000000000000000000000000000000" ]', 'deletes refused for now');
  assert.deepEqual(host.checkPermissions(), { missing: [], unsure: null }, 'a failed delete is no missing permission');
  assert.ok(onRemote(remote, CHECK_REF), 'left behind');
  rmSync(join(remote, 'hooks', 'pre-receive'));
  host.checkPermissions();
  assert.equal(onRemote(remote, CHECK_REF), null);
});

test('github host: a token that may not open PRs is missing Pull requests', () => {
  const { host, setState } = ghFixture();
  setState({ fail: { 'api repos/o/r/pulls': 'gh: Resource not accessible by personal access token (HTTP 403)' } });
  const { missing } = host.checkPermissions();
  assert.deepEqual(missing.map((m) => m.permission), ['Pull requests']);
  assert.match(missing[0].why, /HTTP 403/);
});

test('github host: a classic token without the workflow scope is missing Workflows', () => {
  const { host, setState } = ghFixture();
  setState({ scopes: 'repo, read:org' });
  assert.deepEqual(host.checkPermissions().missing.map((m) => m.permission), ['Workflows']);
  setState({ scopes: 'repo, workflow' });
  assert.deepEqual(host.checkPermissions().missing, []);
});

test('github host: GitHub having a bad moment makes the check unsure, never missing', () => {
  const { host, setState } = ghFixture();
  setState({ fail: { 'api repos/o/r/pulls': 'HTTP 502: Bad Gateway' } });
  const { missing, unsure } = host.checkPermissions();
  assert.deepEqual(missing, []);
  assert.match(unsure, /502/);
});

test('github host: checks reads actions runs and commit statuses on the head commit, never gh pr checks', () => {
  const { host, setState, calls } = ghFixture();
  const sha = 'c'.repeat(40);
  const status = (state) => ({ context: 'ci/ext', state });
  for (const [statuses, want] of [[[status('success')], 'green'], [[status('pending')], 'pending'],
    [[status('failure')], 'red'], [[status('error')], 'red']]) {
    setState({ prs: [pr({ headSha: sha, statuses })] });
    assert.equal(host.checks(7), want, JSON.stringify(statuses));
  }
  setState({ prs: [pr({ headSha: sha, checks: ['pass'], statuses: [status('failure')] })] });
  assert.equal(host.checks(7), 'red');
  for (const argv of calls()) assert.equal(argv[0], 'api', JSON.stringify(argv));
  assert.ok(calls().some((argv) => argv[1] === `repos/o/r/actions/runs?head_sha=${sha}&per_page=100`));
  assert.ok(calls().some((argv) => argv[1] === `repos/o/r/commits/${sha}/status`));
});

test('github host: checks reads only the newest run of each workflow, and refuses a pr with no head commit', () => {
  const { host, setState } = ghFixture();
  const run = (id, conclusion, workflow = 1) => ({ id, workflow_id: workflow, event: 'pull_request', status: 'completed',
    conclusion });
  setState({ prs: [pr({ runs: [run(5, 'success'), run(4, 'failure')] })] });
  assert.equal(host.checks(7), 'green');
  setState({ prs: [pr({ runs: [run(5, 'success'), run(4, 'failure', 2)] })] });
  assert.equal(host.checks(7), 'red');
  setState({ prs: [pr({ runs: [run(5, 'timed_out')] })] });
  assert.equal(host.checks(7), 'red');
  setState({ prs: [pr({ headSha: 'nope' })] });
  assert.throws(() => host.checks(7), { name: 'HostError', message: /no head commit/ });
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
