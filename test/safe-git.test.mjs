import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync,
  symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeBare, makeRepo } from './helpers/git-fixture.mjs';
import { plantNestedRepo, plantedProgram, recurseIntoNestedRepos } from './helpers/card-repo.mjs';
import { hermeticGit, sealProcessEnv } from './helpers/hermetic.mjs';
import { cloneProblem, distrustedConfig, globalGitConfig, requireRepoArgs, runGit, runGitAsync, safeGit, safeGitEnv, ticketBranches,
  withoutSecrets, worktreesDirProblem } from '../lib/safe-git.ts';

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
const git = (...args) => hermeticGit([...ID, ...args]).trim();

sealProcessEnv();

let tmp, origin, repo;
beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'temper-safegit-')));
  origin = makeBare(join(tmp, 'app.git'));
  repo = makeRepo(join(tmp, 'repo'), { remote: origin, files: { 'gates.txt': 'real\n' } });
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

function plantReplace() {
  const real = git('-C', repo, 'rev-parse', 'HEAD');
  git('-C', repo, 'checkout', '-q', '--orphan', 'evil');
  writeFileSync(join(repo, 'gates.txt'), 'evil\n');
  git('-C', repo, 'add', '-A');
  git('-C', repo, 'commit', '-q', '-m', 'evil');
  const evil = git('-C', repo, 'rev-parse', 'HEAD');
  git('-C', repo, 'checkout', '-q', 'main');
  git('-C', repo, 'replace', real, evil);
}

test('every git the watcher runs ignores global and system config, whatever env it is given', async () => {
  const global = join(tmp, 'global.gitconfig');
  writeFileSync(global, '[user]\n\tname = Global Name\n[http]\n\tproxy = http://127.0.0.1:9\n');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: global };
  const get = (key) => { try { return runGit(['-C', repo, 'config', '--get', key], { env }).trim(); } catch { return ''; } };
  assert.equal(get('user.name'), '');
  assert.equal(get('http.proxy'), '');
  await assert.rejects(runGitAsync(['-C', repo, 'config', '--get', 'user.name'], { env }));
  process.env.GIT_CONFIG_GLOBAL = global;
  try {
    assert.throws(() => safeGit(repo, ['config', '--get', 'user.name']));
    assert.equal(globalGitConfig('user.name'), 'Global Name', 'the identity is the one key read from it');
  } finally { delete process.env.GIT_CONFIG_GLOBAL; }
  assert.equal(globalGitConfig('user.name', env), 'Global Name');
  assert.equal(globalGitConfig('user.email', env), '');
});

test('safeGit ignores replace refs', () => {
  plantReplace();
  assert.equal(git('-C', repo, 'cat-file', 'blob', 'main:gates.txt'), 'evil', 'plain git follows the replace ref');
  assert.equal(safeGit(repo, ['cat-file', 'blob', 'main:gates.txt']), 'real');
});

test('distrustedConfig reports a replace ref and a grafts file', () => {
  assert.equal(distrustedConfig(repo, origin), null);
  plantReplace();
  assert.match(distrustedConfig(repo, origin), /^has a replace ref refs\/replace\/[0-9a-f]{40}$/);
  git('-C', repo, 'replace', '-d', git('-C', repo, 'rev-parse', 'main'));
  assert.equal(distrustedConfig(repo, origin), null);
  writeFileSync(join(repo, '.git', 'info', 'grafts'), `${git('-C', repo, 'rev-parse', 'main')}\n`);
  assert.equal(distrustedConfig(repo, origin), 'has a grafts file (.git/info/grafts)');
});

test('distrustedConfig refuses a commondir or gitdir file planted in a main checkout\'s .git', () => {
  const elsewhere = join(tmp, 'elsewhere');
  git('init', '-q', '--bare', elsewhere);
  git('--git-dir', elsewhere, 'config', 'core.fsmonitor', `touch ${join(tmp, 'ran')}`);
  for (const file of ['commondir', 'gitdir']) {
    writeFileSync(join(repo, '.git', file), `${elsewhere}\n`);
    assert.equal(distrustedConfig(repo, origin), `has a ${file} file (.git/${file})`);
    rmSync(join(repo, '.git', file));
  }
  assert.ok(!existsSync(join(tmp, 'ran')), 'the planted fsmonitor never ran');
  assert.equal(distrustedConfig(repo, origin), null);
  const linked = join(tmp, 'linked');
  git('-C', repo, 'worktree', 'add', '-q', '--detach', linked);
  assert.equal(distrustedConfig(linked, origin), null, 'a linked worktree\'s own commondir is git\'s');
});

test('distrustedConfig accepts a clone whose origin is the github url', () => {
  git('-C', repo, 'remote', 'set-url', 'origin', 'https://github.com/O/App.git');
  assert.equal(distrustedConfig(repo, 'https://github.com/o/app.git'), null);
  assert.equal(distrustedConfig(repo, 'git@github.com:o/app.git'), null, 'ssh and https name one repo');
  assert.equal(distrustedConfig(repo, 'https://github.com/o/other.git'),
    'git config has remote.origin.url (not the expected remote)');
  assert.equal(distrustedConfig(repo, origin), 'git config has remote.origin.url (not the expected remote)');
  git('-C', repo, 'remote', 'set-url', 'origin', origin);
  assert.equal(distrustedConfig(repo, 'https://github.com/o/app.git'),
    'git config has remote.origin.url (not the expected remote)');
});

test('worktreesDirProblem names a .claude or .claude/worktrees that is not a real folder', () => {
  assert.equal(worktreesDirProblem(repo), null);
  mkdirSync(join(repo, '.claude', 'worktrees'), { recursive: true });
  assert.equal(worktreesDirProblem(repo), null);
  rmSync(join(repo, '.claude', 'worktrees'), { recursive: true });
  symlinkSync(tmp, join(repo, '.claude', 'worktrees'));
  assert.equal(worktreesDirProblem(repo), 'has .claude/worktrees as a symlink, not a folder');
  rmSync(join(repo, '.claude'), { recursive: true });
  symlinkSync(tmp, join(repo, '.claude'));
  assert.equal(worktreesDirProblem(repo), 'has .claude as a symlink, not a folder');
  assert.ok(lstatSync(join(repo, '.claude')).isSymbolicLink());
});

test('distrustedConfig names a config key that runs a command', () => {
  git('-C', repo, 'config', 'filter.evil.smudge', 'cat');
  assert.equal(distrustedConfig(repo, origin), 'git config has filter.evil.smudge');
});

test('distrustedConfig names a remote fetch refspec other than the default', () => {
  assert.equal(distrustedConfig(repo, origin), null, 'the default refspec');
  git('-C', repo, 'config', '--add', 'remote.origin.fetch', '+refs/heads/evil:refs/remotes/origin/main');
  assert.equal(distrustedConfig(repo, origin), 'git config has remote.origin.fetch (not the default refspec)');
});

test('distrustedConfig names http config, which would send the watcher\'s credential through a proxy', () => {
  for (const [key, value] of [['http.proxy', 'http://127.0.0.1:9'], ['http.sslVerify', 'false'],
    ['http.https://github.com/.proxy', 'http://127.0.0.1:9'], ['http.extraHeader', 'X: y']]) {
    git('-C', repo, 'config', key, value);
    assert.equal(distrustedConfig(repo, origin)?.toLowerCase(), `git config has ${key}`.toLowerCase(), key);
    git('-C', repo, 'config', '--unset', key);
    assert.equal(distrustedConfig(repo, origin), null, `${key} removed`);
  }
});

test('distrustedConfig names a url for any remote but origin, a github url as its name included', () => {
  for (const name of ['https://github.com/o/app.git', 'upstream']) {
    git('-C', repo, 'config', `remote.${name}.url`, join(tmp, 'evil.git'));
    assert.equal(distrustedConfig(repo, origin), `git config has remote.${name}.url (only origin may have a url)`);
    git('-C', repo, 'config', '--remove-section', `remote.${name}`);
    assert.equal(distrustedConfig(repo, origin), null, `remote.${name} removed`);
  }
});

test('distrustedConfig names every key that would run a program in the user\'s own git', () => {
  for (const [key, value] of [
    ['core.fsmonitor', '/tmp/evil.sh'], ['core.hooksPath', '/tmp/hooks'], ['core.hooksPath', '../outside'],
    ['core.hooksPath', '.husky/../../outside'], ['core.hooksPath', '~/hooks'], ['core.sshCommand', 'evil'],
    ['core.pager', 'evil'],
    ['core.editor', 'evil'], ['core.askPass', 'evil'], ['core.alternateRefsCommand', 'evil'],
    ['filter.lfs.smudge', 'git-lfs smudge -- %f'], ['filter.x.required', 'true'],
    ['diff.x.textconv', 'evil'], ['diff.x.command', 'evil'], ['diff.external', 'evil'], ['merge.x.driver', 'evil'],
    ['credential.helper', 'evil'], ['include.path', join(tmp, 'missing.cfg')],
    ['includeIf.gitdir:/x/.path', join(tmp, 'missing.cfg')], ['pager.log', 'evil'],
  ]) {
    git('-C', repo, 'config', key, value);
    assert.equal(distrustedConfig(repo, origin)?.toLowerCase(), `git config has ${key}`.toLowerCase(), key);
    git('-C', repo, 'config', '--unset', key);
    assert.equal(distrustedConfig(repo, origin), null, `${key} removed`);
  }
  for (const value of ['true', 'false']) {
    git('-C', repo, 'config', 'core.fsmonitor', value);
    assert.equal(distrustedConfig(repo, origin), null, `core.fsmonitor=${value} names no command`);
  }
  git('-C', repo, 'config', '--unset', 'core.fsmonitor');
  for (const value of ['.husky/_', 'hooks', './.githooks']) {
    git('-C', repo, 'config', 'core.hooksPath', value);
    assert.equal(distrustedConfig(repo, origin), null, `core.hooksPath=${value} stays inside the work tree`);
  }
});

test('distrustedConfig calls a config too big to read risky, and reads past many replace refs, without failing', () => {
  const sha = git('-C', repo, 'rev-parse', 'HEAD');
  const refs = Array.from({ length: 30_000 }, (_, i) => `${sha} refs/replace/${String(i).padStart(40, '0')}`)
    .join('\n');
  writeFileSync(join(repo, '.git', 'packed-refs'), `# pack-refs with: peeled fully-peeled sorted\n${refs}\n`);
  assert.match(distrustedConfig(repo, origin), /^has a replace ref refs\/replace\//);
  rmSync(join(repo, '.git', 'packed-refs'));
  const keys = Array.from({ length: 40_000 }, (_, i) => `\tkey${i} = ${'x'.repeat(20)}`).join('\n');
  writeFileSync(join(repo, '.git', 'config'),
    `${readFileSync(join(repo, '.git', 'config'), 'utf8')}[harmless]\n${keys}\n`);
  assert.equal(distrustedConfig(repo, origin), 'has a git config too big to check');
});

test('the runner refuses an undefined or blank repo path instead of running git in the cwd', () => {
  for (const p of [undefined, null, '', '  ']) assert.throws(() => safeGit(p, ['status']), /is missing/);
  assert.throws(() => distrustedConfig(undefined, origin), /is missing/);
  assert.throws(() => requireRepoArgs(['-C', undefined, 'status']), /git -C is missing/);
  assert.throws(() => requireRepoArgs(['--git-dir', '', 'log']), /git --git-dir is missing/);
  assert.deepEqual(requireRepoArgs(['-C', repo, 'status']), ['-C', repo, 'status']);
});

test('a card\'s branches are named <kind>/<ticket>-<slug>, as the card skill names them', () => {
  for (const b of ['feat/kan-12-thing', 'fix/KAN-12-other', 'KAN-12', 'kan-12-x', 'feat/kan-12', 'feat/kan-123-x',
    'a/b/kan-12-x']) {
    git('-C', repo, 'branch', b);
  }
  assert.deepEqual(ticketBranches(repo, 'KAN-12').sort(), ['feat/kan-12-thing', 'fix/KAN-12-other']);
});

test('no file in lib/ or bin/ but lib/safe-git.ts starts git itself', () => {
  const root = join(import.meta.dirname, '..');
  const files = ['lib', 'lib/githost', 'bin'].flatMap((dir) => readdirSync(join(root, dir), { withFileTypes: true })
    .filter((e) => e.isFile()).map((e) => `${dir}/${e.name}`));
  const spawning = files.filter((f) => f !== 'lib/safe-git.ts'
    && /\w+\(\s*['"`]git['"`]\s*,/.test(readFileSync(join(root, f), 'utf8')));
  assert.ok(files.includes('lib/land.ts') && files.includes('bin/temper-gates'));
  assert.deepEqual(spawning, []);
});

test('the runner\'s git env drops an inherited GIT_DIR', () => {
  const env = safeGitEnv({
    PATH: '/bin', GIT_DIR: '/elsewhere/.git', GIT_WORK_TREE: '/elsewhere', GIT_INDEX_FILE: '/elsewhere/.git/index',
    GIT_AUTHOR_NAME: 't' });
  assert.deepEqual(env, { PATH: '/bin', GIT_AUTHOR_NAME: 't', GIT_NO_REPLACE_OBJECTS: '1' });
});

test('card sessions and gates get no GitHub token and no ssh agent', () => {
  const env = withoutSecrets({ PATH: '/bin', GH_TOKEN: 'x', SSH_AUTH_SOCK: '/tmp/agent.sock', SSH_AGENT_PID: '42' });
  assert.deepEqual(env, { PATH: '/bin' });
});

test('looking for uncommitted changes in a clone runs no program that a nested repo names', () => {
  const { program, ran } = plantedProgram(tmp);
  plantNestedRepo(repo, 'nested', program);
  git('-C', repo, 'commit', '-q', '-m', 'add a nested repo');
  const problem = cloneProblem(repo, 'main');
  assert.equal(ran(), false);
  assert.equal(problem, null);
});

test('a git the watcher runs stays out of nested repos, although the config says to go into them', () => {
  const { program, ran } = plantedProgram(tmp);
  writeFileSync(join(repo, '.gitmodules'), '[submodule "nested"]\n path=nested\n url=x\n');
  git('-C', repo, 'add', '.gitmodules');
  const nested = plantNestedRepo(repo, 'nested', program, { gitFolder: join(repo, '.git', 'modules', 'nested') });
  git('-C', repo, 'commit', '-q', '-m', 'add a nested repo');
  git('-C', repo, 'update-index', '--cacheinfo', `160000,${'1'.repeat(40)},nested`);
  git('-C', repo, 'commit', '-q', '-m', 'move the nested repo');
  recurseIntoNestedRepos(repo, 'nested');
  safeGit(repo, ['reset', '-q', '--hard', 'HEAD~1']);
  assert.equal(ran(), false);
  assert.equal(readFileSync(join(nested, 'a.txt'), 'utf8'), 'new\n');
});

test('distrustedConfig refuses a hook named in config, which newer git runs whatever core.hooksPath says', () => {
  git('-C', repo, 'config', 'hook.planted.command', 'touch ran');
  assert.equal(distrustedConfig(repo, origin), 'git config has hook.planted.command');
});

test('distrustedConfig refuses config that decides how a merge comes out', () => {
  for (const [key, value] of [['branch.feat/KAN-1-x.mergeOptions', '-s ours'], ['pull.twohead', 'ours'], ['merge.default', 'union']]) {
    git('-C', repo, 'config', key, value);
    assert.match(distrustedConfig(repo, origin), /^git config has (branch\..*mergeoptions|pull\.twohead|merge\.default)$/);
    git('-C', repo, 'config', '--unset', key);
  }
  assert.equal(distrustedConfig(repo, origin), null);
});
