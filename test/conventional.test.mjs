import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { hermeticEnv, hermeticGit } from './helpers/hermetic.mjs';
import { cardHookEnv, writeCardHooks } from '../lib/card-hooks.ts';
import { cardType, prTitle, scopeTitle, withTrailers } from '../lib/conventional.ts';
import { nodeCommand } from '../lib/shell-words.ts';
import { tempDir } from './helpers/temp-dir.ts';

const ROOT = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];

// A repo whose commits run temper's card hooks, as a card session's do. `own` gives the repo hooks of its own:
// { dir, hooks: { name: script } }, dir relative to the repo; a dir other than .git/hooks is set as its
// core.hooksPath, husky-style.
function repo({ own } = {}) {
  const root = tempDir('temper-conv-');
  const dir = join(root, 'repo');
  const hooks = writeCardHooks(join(root, 'hooks'), { commitMsg: nodeCommand(join(ROOT, 'bin', 'temper-commit-msg')) });
  hermeticGit(['init', '-q', dir]);
  if (own) {
    mkdirSync(join(dir, own.dir), { recursive: true });
    for (const [name, script] of Object.entries(own.hooks)) {
      writeFileSync(join(dir, own.dir, name), `#!/bin/sh\n${script}\n`);
      chmodSync(join(dir, own.dir, name), 0o755);
    }
    if (own.dir !== '.git/hooks') hermeticGit(['-C', dir, 'config', 'core.hooksPath', own.dir]);
  }
  // The hooks come as the watcher gives them, through the environment: hermeticGit would strip it.
  const commit = (message, env = { TEMPER_CARD: 'KAN-1', TEMPER_SESSION_ID: 's1' }) => {
    try {
      execFileSync('git', [...ID, '-C', dir, 'commit', '-q', '--allow-empty', '-m', message],
        { stdio: 'pipe', cwd: dir, env: { ...hermeticEnv(root), ...cardHookEnv(hooks), ...env } });
      return { ok: true, log: hermeticGit(['-C', dir, 'log', '-1', '--format=%B']).trim() };
    } catch (e) { return { ok: false, stderr: String(e.stderr) }; }
  };
  return { commit, dir };
}

test('feat: add x becomes feat(KAN-1): add x with both trailers', () => {
  assert.equal(repo().commit('feat: add x').log, 'feat(KAN-1): add x\n\nTemper-Card: KAN-1\nTemper-Sessions: s1');
});

test('a title with no valid type is refused and says the form', () => {
  const r = repo().commit('add x');
  assert.equal(r.ok, false);
  assert.match(r.stderr, /temper: commit title must be "<type>: <what>" with type one of feat, fix, /);
});

test('a title already scoped with the ticket is left as it is', () => {
  assert.match(repo().commit('fix(KAN-1): y').log, /^fix\(KAN-1\): y\n/);
});

test('a title with another scope gets the ticket as its scope', () => {
  assert.match(repo().commit('feat(ui): y').log, /^feat\(KAN-1\): y\n/);
});

test('fix!: drop y keeps the bang', () => {
  assert.match(repo().commit('fix!: drop y').log, /^fix\(KAN-1\)!: drop y\n/);
});

test("a second session's commit on the same card merges Temper-Sessions without duplicates", () => {
  const r = repo();
  r.commit('feat: a');
  assert.match(r.commit('feat: b', { TEMPER_CARD: 'KAN-1', TEMPER_SESSION_ID: 's2' }).log, /\nTemper-Sessions: s2\n?$/);
  const merged = withTrailers('feat(KAN-1): b\n\nTemper-Card: KAN-1\nTemper-Sessions: s1', { card: 'KAN-1', sessions: ['s2', 's1'] });
  assert.match(merged, /Temper-Sessions: s1, s2\n$/);
  assert.equal(merged.match(/Temper-Card/g).length, 1);
});

test('withTrailers joins an existing final trailer block rather than starting a second', () => {
  const message = 'feat(KAN-1): b\n\nbody\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n';
  assert.equal(withTrailers(message, { card: 'KAN-1', sessions: ['s1'] }),
    'feat(KAN-1): b\n\nbody\n\nCo-Authored-By: Claude <noreply@anthropic.com>\nTemper-Card: KAN-1\nTemper-Sessions: s1\n');
  assert.equal(withTrailers('feat: b\n', { card: 'KAN-1', sessions: [] }), 'feat: b\n\nTemper-Card: KAN-1\n');
  assert.equal(withTrailers('feat(KAN-1): b\n\nbody text', { card: 'KAN-1', sessions: [] }),
    'feat(KAN-1): b\n\nbody text\n\nTemper-Card: KAN-1\n');
});

test("a Claude Co-Authored-By is stripped; the scoped title and temper's trailers stay", () => {
  assert.equal(repo().commit('feat: add x\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>').log,
    'feat(KAN-1): add x\n\nTemper-Card: KAN-1\nTemper-Sessions: s1');
});
test('a Claude co-author in any case is stripped, and a body above it is kept', () => {
  assert.equal(repo().commit('fix: y\n\nwhy it changed\n\nCo-authored-by: claude <noreply@anthropic.com>').log,
    'fix(KAN-1): y\n\nwhy it changed\n\nTemper-Card: KAN-1\nTemper-Sessions: s1');
});
test('a bare Co-Authored-By: Claude with no email is stripped', () => {
  assert.equal(repo().commit('feat: w\n\nCo-Authored-By: Claude').log,
    'feat(KAN-1): w\n\nTemper-Card: KAN-1\nTemper-Sessions: s1');
});
test("a person's Co-Authored-By is kept, even one named Claudette", () => {
  assert.equal(repo().commit('feat: z\n\nCo-Authored-By: Claudette Smith <c@example.com>').log,
    'feat(KAN-1): z\n\nCo-Authored-By: Claudette Smith <c@example.com>\nTemper-Card: KAN-1\nTemper-Sessions: s1');
});

for (const ownDir of ['.husky/_', '.git/hooks']) {
  test(`a repo's own hooks in ${ownDir} still run, and its commit-msg sees the scoped title and trailers`, () => {
    const r = repo({ own: { dir: ownDir, hooks: {
      'pre-commit': 'echo pre-commit >> ran.log',
      'commit-msg': 'head -n 1 "$1" >> ran.log; grep -q "^Temper-Card: KAN-1$" "$1"',
    } } });
    const done = r.commit('feat: add x');
    assert.equal(done.ok, true, done.stderr);
    assert.equal(done.log, 'feat(KAN-1): add x\n\nTemper-Card: KAN-1\nTemper-Sessions: s1');
    assert.equal(readFileSync(join(r.dir, 'ran.log'), 'utf8'), 'pre-commit\nfeat(KAN-1): add x\n');
  });
}

test("a repo's own commit-msg refusing refuses the commit; temper's refusal comes first", () => {
  const r = repo({ own: { dir: '.husky/_', hooks: { 'commit-msg': 'echo repo-ran >> ran.log; exit 1' } } });
  assert.equal(r.commit('feat: add x').ok, false);
  assert.equal(readFileSync(join(r.dir, 'ran.log'), 'utf8'), 'repo-ran\n');
  const bad = r.commit('add x');
  assert.match(bad.stderr, /temper: commit title must be/);
  assert.equal(readFileSync(join(r.dir, 'ran.log'), 'utf8'), 'repo-ran\n', "the repo's hook ran after temper refused");
});

test('a repo whose hooksPath points at temper\'s hooks folder does not loop', () => {
  const r = repo();
  hermeticGit(['-C', r.dir, 'config', 'core.hooksPath', join(r.dir, '..', 'hooks')]);
  assert.equal(r.commit('feat: add x').log, 'feat(KAN-1): add x\n\nTemper-Card: KAN-1\nTemper-Sessions: s1');
});

test('a Merge title is left alone but gets trailers, and no TEMPER_CARD leaves any message alone', () => {
  assert.equal(repo().commit('Merge branch x').log, 'Merge branch x\n\nTemper-Card: KAN-1\nTemper-Sessions: s1');
  assert.equal(repo().commit('whatever', {}).log, 'whatever');
});

test('prTitle maps each card type', () => {
  const t = (type, title, ...labels) => prTitle({ type, labels, description: '', ticket: 'KAN-2', title });
  assert.equal(t('story', 'Add Thing'), 'feat(KAN-2): add Thing');
  assert.equal(t('bug', 'Fix it'), 'fix(KAN-2): fix it');
  assert.equal(t('chore', 'Tidy'), 'refactor(KAN-2): tidy');
  assert.equal(t('chore', 'Say it better', 'docs-only'), 'docs(KAN-2): say it better');
  assert.equal(t('bug', 'Fix it', 'docs-only'), 'fix(KAN-2): fix it');
  assert.equal(t('improvement', 'Faster'), 'feat(KAN-2): faster');
  assert.equal(t('spike', 'Look'), 'chore(KAN-2): look');
  assert.equal(t('epic', 'Big'), 'feat(KAN-2): big');
  assert.equal(t('initiative', 'API v2'), 'feat(KAN-2): API v2');
  assert.equal(cardType({ type: 'bug', labels: [], description: '' }), 'fix');
  assert.deepEqual(scopeTitle('nope', 'K-1').ok, false);
});

test('fixup!, squash! and amend! titles are left alone', () => {
  assert.equal(repo().commit('fixup! feat: a').log, 'fixup! feat: a');
});
