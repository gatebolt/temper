import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeBare, makeRepo } from './helpers/git-fixture.mjs';
import { hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';

sealProcessEnv();

let tmp;
beforeEach(() => { tmp = realpathSync(mkdtempSync(join(tmpdir(), 'temper-githost-'))); });
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

// ---- the GitHub host, against a bare repo as its remote and a fake gh ----
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
const git = (...args) => hermeticGit(args).trim();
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

test('github host: createBranch pushes the remote\'s own main, never a clone ref a card could write', () => {
  const { remote, stateFile } = ghFixture();
  const host = githubHost({ repo: 'o/r', remote, gh: join(tmp, 'bin', 'gh'), env: fakeGhEnv(stateFile) });
  const w = join(tmp, 'cb');
  host.ensureClone(w);
  host.fetch(w);
  hermeticGit([...ID, '-C', w, 'commit', '-q', '--allow-empty', '-m', 'local only']);
  git('-C', w, 'branch', 'project/x', 'HEAD');
  git('-C', w, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  host.createBranch(w, 'main', 'project/x');
  assert.equal(git('--git-dir', remote, 'rev-parse', 'project/x'), git('--git-dir', remote, 'rev-parse', 'main'));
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
  const { host, setState, seed } = ghFixture();
  setState({ fail: { 'pr create': 'HTTP 502: Bad Gateway' } });
  assert.throws(() => host.openPr({ head: 'h', base: 'main', title: 't', body: '' }),
    { name: 'HostError', kind: 'transient', message: /502/ });
  const lost = join(tmp, 'lost');
  hermeticGit(['init', '-q', '-b', 'main', lost]);
  hermeticGit(['-C', lost, 'remote', 'add', 'origin', join(tmp, 'gone.git')]);
  assert.throws(() => host.fetch(lost), { name: 'HostError', kind: 'transient' });
  const w = join(tmp, 'w');
  host.ensureClone(w);
  hermeticGit([...ID, '-C', seed, 'commit', '-q', '--allow-empty', '-m', 'moved']);
  git('-C', seed, 'push', '-q', 'origin', 'main');
  hermeticGit([...ID, '-C', w, 'commit', '-q', '--allow-empty', '-m', 'mine']);
  assert.throws(() => host.pushBranch(w, 'main'), { name: 'HostError', kind: 'rejected' });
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
