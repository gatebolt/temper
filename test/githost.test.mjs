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
const { DraftsUnavailable, HostError, githubHost } = await import('../lib/githost/github.ts');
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

test('github host: openPr asks for a draft only when told to', () => {
  const { host, stateFile } = ghFixture();
  host.openPr({ head: 'feat/x', base: 'main', title: 't', body: '', draft: true });
  host.openPr({ head: 'feat/y', base: 'main', title: 't', body: '' });
  assert.deepEqual(JSON.parse(readFileSync(stateFile, 'utf8')).prs.map((p) => p.draft), [true, false]);
});

test('github host: only GitHub saying a repo has no drafts is DraftsUnavailable', () => {
  const { host, setState } = ghFixture({ draftsUnavailable: true });
  const open = (draft) => host.openPr({ head: 'feat/x', base: 'main', title: 't', body: '', draft });
  assert.throws(() => open(true), DraftsUnavailable);
  assert.equal(open(false).number, 1);
  setState({ fail: { 'pr create': 'pull request create failed: draft: HTTP 502' } });
  assert.throws(() => open(true), (err) => err instanceof HostError && !(err instanceof DraftsUnavailable));
});

test('github host: describePr and markReady turn a draft into the finished pull request', () => {
  const { host, stateFile } = ghFixture({ prs: [pr({ draft: true }), pr({ number: 8, draft: true })] });
  host.describePr(7, { title: 'New "title"', body: '@file\nline two' });
  host.markReady(7);
  const [finished, other] = JSON.parse(readFileSync(stateFile, 'utf8')).prs;
  assert.deepEqual(finished, pr({ draft: false, title: 'New "title"', body: '@file\nline two' }));
  assert.deepEqual(other, pr({ number: 8, draft: true }));
});

test('github host: markDraft turns an open pull request back into a draft, also one that is a draft already', () => {
  const { host, stateFile } = ghFixture({ prs: [pr({ draft: false }), pr({ number: 8, draft: false })] });
  host.markDraft(7);
  host.markDraft(7);
  assert.deepEqual(JSON.parse(readFileSync(stateFile, 'utf8')).prs, [pr({ draft: true }), pr({ number: 8, draft: false })]);
});

test('github host: markDraft is DraftsUnavailable only when GitHub says that the repo has no drafts', () => {
  const { host, stateFile, setState } = ghFixture({ draftsUnavailable: true, prs: [pr({ draft: false })] });
  assert.throws(() => host.markDraft(7), DraftsUnavailable);
  assert.deepEqual(JSON.parse(readFileSync(stateFile, 'utf8')).prs, [pr({ draft: false })]);
});

for (const said of [
  'API call failed: HTTP 502: Bad Gateway (https://api.github.com/graphql)',
  'API call failed: non-200 OK status code: 502 Bad Gateway body: "<html>Bad Gateway</html>"',
  'API call failed: non-200 OK status code: 503 Service Unavailable body: "{\\"message\\":\\"down\\"}"',
  'API call failed: non-200 OK status code: 429 Too Many Requests body: "{}"',
  'API call failed: non-200 OK status code: 403 Forbidden body: "{\\"message\\":\\"You have exceeded a secondary rate limit\\"}"',
  'API call failed: Post "https://api.github.com/graphql": read tcp 10.0.0.2:5000->140.82.121.5:443: read: operation timed out',
  'API call failed: Post "https://api.github.com/graphql": read tcp 10.0.0.2:5000->140.82.121.5:443: read: connection timed out',
  'API call failed: Post "https://api.github.com/graphql": write tcp 10.0.0.2:5000->140.82.121.5:443: write: broken pipe',
  'HTTP 429: too many requests (https://api.github.com/graphql)',
  'GraphQL: API rate limit already exceeded for user ID 1.',
  'HTTP 403: You have exceeded a secondary rate limit. (https://api.github.com/graphql)',
  'error connecting to api.github.com\ncheck your internet connection or https://githubstatus.com',
  'Post "https://api.github.com/graphql": dial tcp 140.82.121.5:443: i/o timeout',
  'Post "https://api.github.com/graphql": net/http: TLS handshake timeout',
  'Post "https://api.github.com/graphql": read tcp 10.0.0.2:5000->140.82.121.5:443: read: connection reset by peer',
  'Post "https://api.github.com/graphql": unexpected EOF',
]) {
  test(`github host: markDraft can be tried again after "${said.split('\n')[0]}"`, () => {
    const { host } = ghFixture({ prs: [pr({ draft: false })], fail: { 'pr ready': said } });
    assert.throws(() => host.markDraft(7), { name: 'HostError', kind: 'transient' });
  });
}

test('github host: any other answer to markDraft is a refusal, with all that GitHub said', () => {
  const { host, setState } = ghFixture({ prs: [pr({ state: 'CLOSED', draft: false })] });
  assert.throws(() => host.markDraft(7), { name: 'HostError', kind: 'refused', stderr: /is closed/ });
  const said = 'GraphQL: Resource not accessible by personal access token (convertPullRequestToDraft)\nsee pull/502';
  setState({ fail: { 'pr ready': said }, prs: [pr({ draft: false })] });
  assert.throws(() => host.markDraft(7), { name: 'HostError', kind: 'refused', stderr: `${said}\n` });
  assert.throws(() => host.markReady(7), { kind: 'transient' });
  const forbidden = 'API call failed: non-200 OK status code: 403 Forbidden body: "{\\"message\\":\\"Resource not accessible\\"}"';
  setState({ fail: { 'pr ready': forbidden } });
  assert.throws(() => host.markDraft(7), { kind: 'refused', stderr: `${forbidden}\n` });
});

test('github host: findPr finds an existing PR for the head, any state', () => {
  const { host } = ghFixture({ prs: [pr({ state: 'MERGED' })] });
  assert.deepEqual(host.findPr('feat/x'), { number: 7, url: 'https://github.com/o/r/pull/7', state: 'MERGED' });
  assert.equal(host.findPr('nope'), null);
});

test('github host: findPr leaves out pull requests from forks, whose branch can have the same name', () => {
  const fork = (number) => pr({ number, isCrossRepository: true });
  const { host, setState } = ghFixture({ prs: [fork(9), fork(8), pr()] });
  assert.equal(host.findPr('feat/x').number, 7);
  setState({ prs: [fork(9)] });
  assert.equal(host.findPr('feat/x'), null);
});

test('github host: findPr prefers an open pull request to a newer closed one, and else takes the newest', () => {
  const { host, setState } = ghFixture({ prs: [pr({ number: 9, state: 'CLOSED' }), pr({ number: 8, state: 'MERGED' }), pr()] });
  assert.equal(host.findPr('feat/x').number, 7);
  setState({ prs: [pr({ number: 9, state: 'CLOSED' }), pr({ number: 8, state: 'MERGED' })] });
  assert.equal(host.findPr('feat/x').number, 9);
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
    assert.equal(host.checks(host.headSha(7)), want, JSON.stringify(checks));
  }
});

test('github host: headSha is the head commit of the pull request', () => {
  const { host } = ghFixture({ prs: [pr({ headSha: 'a'.repeat(40) })] });
  assert.equal(host.headSha(7), 'a'.repeat(40));
});

test('github host: failedLog returns the last failed run log tail', () => {
  const log = Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join('\n');
  const { host } = ghFixture({ runs: { 'feat/x': { id: 42, log, headSha: 'aaa' } } });
  const tail = host.failedLog('feat/x', 'aaa').split('\n');
  assert.equal(tail.length, 200);
  assert.equal(tail.at(-1), 'line 300');
  assert.match(host.failedLog('none', 'aaa'), /no failed run log found on none/);
});

test('github host: failedLog skips runs that passed, and runs of any other commit', () => {
  const { host, calls } = ghFixture({ runs: { 'feat/x': [
    { id: 3, log: 'lint passed', conclusion: 'success', headSha: 'bbb' },
    { id: 2, log: 'FAIL: new test', conclusion: 'failure', headSha: 'bbb' },
    { id: 1, log: 'FAIL: old test', conclusion: 'failure', headSha: 'aaa' },
  ], 'feat/y': [{ id: 9, log: 'ok', conclusion: 'success' }] } });
  assert.equal(host.failedLog('feat/x', 'bbb'), 'FAIL: new test');
  assert.equal(host.failedLog('feat/x', 'aaa'), 'FAIL: old test');
  assert.match(host.failedLog('feat/x', 'ccc'), /no failed run log found on feat\/x at ccc/);
  assert.match(host.failedLog('feat/y', 'aaa'), /no failed run log found on feat\/y/);
  const list = calls().find((c) => c[0] === 'run' && c[1] === 'list');
  assert.ok(list.includes('databaseId,conclusion,headSha'), JSON.stringify(list));
});

test('github host: gh and network git failures are HostErrors; a non-fast-forward push is rejected', () => {
  const { host, setState, seed, clone } = ghFixture();
  setState({ fail: { 'pr create': 'HTTP 502: Bad Gateway' } });
  assert.throws(() => host.openPr({ head: 'h', base: 'main', title: 't', body: '' }),
    { name: 'HostError', kind: 'transient', message: /502/ });
  const lost = githubHost({ repo: 'o/r', remote: join(tmp, 'gone.git'), mirror: join(tmp, 'lost.git') });
  assert.throws(() => lost.fetch(), { name: 'HostError', kind: 'transient' });
  const w = clone();
  hermeticGit([...ID, '-C', seed, 'commit', '-q', '--allow-empty', '-m', 'moved']);
  git('-C', seed, 'push', '-q', 'origin', 'main');
  hermeticGit([...ID, '-C', w, 'commit', '-q', '--allow-empty', '-m', 'mine']);
  assert.throws(() => host.pushBranch(w, 'main'), { name: 'HostError', kind: 'rejected' });
});

test('github host: a push declined by a rule is told from one GitHub could not take', () => {
  const { host, remote, clone } = ghFixture();
  const w = clone();
  hermeticGit([...ID, '-C', w, 'commit', '-q', '--allow-empty', '-m', 'mine']);
  fakeBin(join(remote, 'hooks'), 'pre-receive', '#!/bin/sh\necho "error: GH013: a rule" >&2\nexit 1\n');
  assert.throws(() => host.pushBranch(w, 'main'), { name: 'HostError', kind: 'declined', message: /declined/ });
  rmSync(join(remote, 'hooks', 'pre-receive'));
  writeFileSync(join(remote, 'refs', 'heads', 'main.lock'), '');
  assert.throws(() => host.pushBranch(w, 'main'), { name: 'HostError', kind: 'transient' });
});

test('github host: a branch name that reads like a refusal does not make a failed push one', () => {
  const { host, remote, clone } = ghFixture();
  const w = clone();
  for (const branch of ['feat/KAN-12-declined-payments', 'feat/KAN-13-non-fast-forward']) {
    git('-C', w, 'branch', branch);
    mkdirSync(join(remote, 'refs', 'heads', 'feat'), { recursive: true });
    writeFileSync(join(remote, 'refs', 'heads', `${branch}.lock`), '');
    assert.throws(() => host.pushBranch(w, branch), { kind: 'transient', message: /remote rejected/ });
  }
});

test('github host: a declined push says what GitHub said of it, by whole lines and not at any length', () => {
  const { host, remote, clone } = ghFixture();
  const w = clone();
  hermeticGit([...ID, '-C', w, 'commit', '-q', '--allow-empty', '-m', 'mine']);
  fakeBin(join(remote, 'hooks'), 'pre-receive', `#!/bin/sh
printf 'error: GH013: a rule\\n\\n    path: README.md:4\\n' >&2
for i in $(seq 1000); do echo "line-$i-end" >&2; done
exit 1
`);
  assert.throws(() => host.pushBranch(w, 'main'), ({ message }) => {
    assert.match(message, /^! \[remote rejected\] .*declined\): error: GH013: a rule path: README\.md:4 line-1-end /);
    assert.match(message, /line-\d+-end$/);
    assert.ok(message.length < 2500, String(message.length));
    return true;
  });
});

function hostAnsweringPush({ host, remote }, line) {
  const refusing = fakeBin(join(tmp, 'refusing'), 'git', `#!/bin/sh
case "$*" in
  *" push "*) cat >&2 <<'END'
To https://github.com/o/r.git
${line}
END
  exit 1 ;;
  *) PATH="${process.env.PATH}" exec git "$@" ;;
esac
`);
  return githubHost({ repo: 'o/r', remote, mirror: host.mirror,
    env: { ...process.env, PATH: `${dirname(refusing)}:${process.env.PATH}` } });
}

test('github host: a push the token may not make, as it changes a workflow, is declined', () => {
  const fixture = ghFixture();
  fixture.clone();
  const refusing = hostAnsweringPush(fixture, ' ! [remote rejected] main -> main (refusing to allow a Personal Access '
    + 'Token to create or update workflow `.github/workflows/ci.yml` without `workflow` scope)');
  assert.throws(() => refusing.push('main', 'main'), { kind: 'declined', message: /without `workflow` scope/ });
});

test('github host: a reason that quotes a branch named like a refusal does not make the push declined', () => {
  const fixture = ghFixture();
  fixture.clone();
  const branch = 'feat/KAN-12-declined-payments';
  const locked = hostAnsweringPush(fixture, ` ! [remote rejected] main -> ${branch} (cannot lock ref `
    + `'refs/heads/${branch}': is at aaa but expected bbb)`);
  assert.throws(() => locked.push('main', branch), { kind: 'transient', message: /cannot lock ref/ });
});

test('github host: checks reads actions runs and commit statuses on the head commit, never gh pr checks', () => {
  const { host, setState, calls } = ghFixture();
  const sha = 'c'.repeat(40);
  const status = (state) => ({ context: 'ci/ext', state });
  for (const [statuses, want] of [[[status('success')], 'green'], [[status('pending')], 'pending'],
    [[status('failure')], 'red'], [[status('error')], 'red']]) {
    setState({ prs: [pr({ headSha: sha, statuses })] });
    assert.equal(host.checks(host.headSha(7)), want, JSON.stringify(statuses));
  }
  setState({ prs: [pr({ headSha: sha, checks: ['pass'], statuses: [status('failure')] })] });
  assert.equal(host.checks(host.headSha(7)), 'red');
  for (const argv of calls()) assert.equal(argv[0], 'api', JSON.stringify(argv));
  assert.ok(calls().some((argv) => argv[1] === `repos/o/r/actions/runs?head_sha=${sha}&per_page=100`));
  assert.ok(calls().some((argv) => argv[1] === `repos/o/r/commits/${sha}/status?per_page=100`));
});

test('github host: checks reads only the newest run of each workflow, and headSha refuses a pr with no head commit', () => {
  const { host, setState } = ghFixture();
  const run = (id, conclusion, workflow = 1) => ({ id, workflow_id: workflow, event: 'pull_request', status: 'completed',
    conclusion });
  setState({ prs: [pr({ runs: [run(5, 'success'), run(4, 'failure')] })] });
  assert.equal(host.checks(host.headSha(7)), 'green');
  setState({ prs: [pr({ runs: [run(5, 'success'), run(4, 'failure', 2)] })] });
  assert.equal(host.checks(host.headSha(7)), 'red');
  setState({ prs: [pr({ runs: [run(5, 'timed_out')] })] });
  assert.equal(host.checks(host.headSha(7)), 'red');
  setState({ prs: [pr({ headSha: 'nope' })] });
  assert.throws(() => host.headSha(7), { name: 'HostError', message: /no head commit/ });
});

test('github host: failed checks have their workflow\'s own name, and main is asked about those workflows only', () => {
  const sha = 'd'.repeat(40);
  const run = (id, workflow, conclusion, jobs) => (
    { id, workflow_id: workflow, name: `#${id} a title`, event: 'push', status: 'completed', conclusion, jobs });
  const job = (id, name, conclusion) => ({ id, name, status: 'completed', conclusion });
  const { host, calls } = ghFixture({ workflows: { 1: 'CI', 2: 'Docs' }, commits: { [sha]: {
    runs: [run(3, 1, 'failure', [job(31, 'test', 'failure'), job(32, 'build', 'success')]), run(4, 2, 'success', [job(41, 'docs', 'success')])],
    statuses: [{ context: 'ci/ext', state: 'success' }],
  } } });
  const failed = host.failedChecks(sha);
  assert.deepEqual(failed, [{ name: 'CI / test', workflowId: 1, job: 'test', jobId: 31 }]);
  const { runs, statuses } = host.ciFor(failed, sha);
  assert.deepEqual(runs.map((found) => [found.run.id, found.jobs.length]), [[3, 2]]);
  assert.equal(statuses.length, 1);
  assert.ok(!calls().some(([, route]) => route.includes('actions/runs/4/')));
  assert.deepEqual(host.failedChecks('e'.repeat(40)), []);
});

test('github host: checks reads every page of runs and statuses', () => {
  const { host, setState } = ghFixture();
  setState({ prs: [pr({ checks: [...Array(100).fill('pass'), 'fail'] })] });
  assert.equal(host.checks(host.headSha(7)), 'red');
  const statuses = [...Array.from({ length: 100 }, (_, i) => ({ context: `c${i}`, state: 'success' })), { context: 'last', state: 'failure' }];
  setState({ prs: [pr({ statuses })] });
  assert.equal(host.checks(host.headSha(7)), 'red');
});

test('github host: jobLog returns the end of the log of that job', () => {
  const log = Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join('\n');
  const { host } = ghFixture({ jobLogs: { 42: log, 43: 'another' } });
  const tail = host.jobLog(42).split('\n');
  assert.deepEqual([tail.length, tail.at(-1)], [200, 'line 300']);
});

test('github host: failedLog survives a log over 1 MiB', () => {
  const log = Array.from({ length: 40000 }, (_, i) => `line ${i + 1} ${'x'.repeat(40)}`).join('\n');
  assert.ok(log.length > 1024 * 1024);
  const { host } = ghFixture({ runs: { 'feat/x': { id: 1, log, headSha: 'aaa' } } });
  const tail = host.failedLog('feat/x', 'aaa').split('\n');
  assert.equal(tail.length, 200);
  assert.match(tail.at(-1), /^line 40000 /);
});

test('github host: openPr and prState refuse output they cannot read', () => {
  const { host, setState } = ghFixture({ prs: [pr({ state: 'DRAFT' })] });
  assert.throws(() => host.prState(7), /unknown pull request state/);
  setState({ prs: [] });
  const noUrl = fakeBin(join(tmp, 'nourl'), 'gh', '#!/bin/sh\necho created\n');
  assert.throws(() => githubHost({ repo: 'o/r', gh: noUrl }).openPr({ head: 'h', base: 'b', title: 't', body: '' }),
    { name: 'HostError', kind: 'transient', message: /no pull request url/ });
});
