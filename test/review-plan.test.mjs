import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hermeticEnv, hermeticGit } from './helpers/hermetic.mjs';
import { PANEL_LINE_LIMIT, matchesGlob, reviewPlan } from '../lib/review-plan.mjs';
import { riskyGlobs, riskyPathsValue } from '../lib/temper-md.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'temper-review-plan');
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
const git = (dir, ...args) => hermeticGit([...ID, '-C', dir, ...args]).trim();
const lines = (n) => Array.from({ length: n }, (_, i) => `line ${i}\n`).join('');

function write(dir, file, text) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), text);
}

function commit(dir, files, message = 'work') {
  for (const [file, text] of Object.entries(files)) write(dir, file, text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
}

function repo({ temperMd = '- Risky paths: .claude-plugin/** (none); lib/guard.mjs (none)\n' } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'temper-review-plan-')));
  const origin = join(base, 'origin.git');
  const seed = join(base, 'seed');
  const clone = join(base, 'clone');
  hermeticGit(['init', '--bare', '-q', '-b', 'main', origin]);
  hermeticGit(['init', '-q', '-b', 'main', seed]);
  commit(seed, { 'README.md': '# x\n', ...(temperMd === null ? {} : { '.claude/temper.md': temperMd }) }, 'init');
  git(seed, 'remote', 'add', 'origin', origin);
  git(seed, 'push', '-q', 'origin', 'main');
  hermeticGit(['clone', '-q', origin, clone]);
  git(clone, 'checkout', '-q', '-b', 'feat/x');
  return { base, origin, seed, clone };
}

const plan = (clone, extra = {}) => reviewPlan({ cwd: clone, ...extra });

test('a small code change is light, with quality', () => {
  const { clone } = repo();
  commit(clone, { 'src/a.js': lines(20) });
  const p = plan(clone);
  assert.equal(p.panel, 'light');
  assert.equal(p.quality, true);
  assert.equal(p.fixedFrom, 'merge-base');
  assert.match(p.fixedPoint, /^[0-9a-f]{40}$/);
});

test('a card\'s own .scratch files are not counted or treated as code', () => {
  const a = repo();
  commit(a.clone, { 'src/a.js': lines(20), '.scratch/x/spec.md': lines(400), '.scratch/x/plan.md': lines(400) });
  const p = plan(a.clone);
  assert.equal(p.panel, 'light');
  assert.equal(p.addedLines, 20);
  const b = repo();
  commit(b.clone, { '.scratch/x/spec.md': lines(10) });
  assert.equal(plan(b.clone).quality, false);
});

test('over 150 hand-written lines is full', () => {
  assert.equal(PANEL_LINE_LIMIT, 150);
  const a = repo();
  commit(a.clone, { 'src/a.js': lines(151) });
  const over = plan(a.clone);
  assert.equal(over.panel, 'full');
  assert.equal(over.addedLines, 151);
  assert.match(over.panelReason, /151/);
  const b = repo();
  commit(b.clone, { 'src/a.js': lines(150) });
  assert.equal(plan(b.clone).panel, 'light');
});

test('test lines, lockfiles and generated files are not counted', () => {
  const { clone } = repo();
  commit(clone, {
    'test/a.test.js': lines(400), 'package-lock.json': lines(5000), 'dist/x.js': lines(300), 'src/a.js': lines(10),
  });
  const p = plan(clone);
  assert.equal(p.panel, 'light');
  assert.equal(p.addedLines, 10);
});

test('build/ and dist/ are generated only at the top level', () => {
  const nested = repo();
  commit(nested.clone, { 'src/build/x.js': lines(200) });
  const n = plan(nested.clone);
  assert.equal(n.addedLines, 200);
  assert.equal(n.panel, 'full');
  assert.equal(n.quality, true);
  const top = repo();
  commit(top.clone, { 'build/x.js': lines(200), 'dist/y.js': lines(200), 'pkg/node_modules/z.js': lines(200) });
  const t = plan(top.clone);
  assert.equal(t.addedLines, 0);
  assert.equal(t.panel, 'light');
});

test('a branch cannot unmark its own risky paths', () => {
  const { clone } = repo();
  commit(clone, { '.claude/temper.md': '- Risky paths: none\n', '.claude-plugin/plugin.json': '{}\n' });
  const p = plan(clone);
  assert.equal(p.panel, 'full');
  assert.deepEqual(p.risky, ['.claude-plugin/plugin.json']);
});

test('a risky path is full whatever its size', () => {
  const { clone } = repo();
  commit(clone, { '.claude-plugin/plugin.json': '{}\n' });
  const p = plan(clone);
  assert.equal(p.panel, 'full');
  assert.deepEqual(p.risky, ['.claude-plugin/plugin.json']);
  assert.match(p.panelReason, /\.claude-plugin\/plugin\.json \(risky\)/);
});

test('test-only and config-only diffs get no quality seat', () => {
  const a = repo();
  commit(a.clone, { 'e2e/flow.test.js': lines(5) });
  assert.equal(plan(a.clone).quality, false);
  const b = repo();
  commit(b.clone, { Dockerfile: 'FROM x\n', 'compose.yaml': 'a: 1\n', 'package.json': '{}\n' });
  assert.equal(plan(b.clone).quality, false);
  const c = repo();
  commit(c.clone, { '.github/workflows/ci.yml': 'a: 1\n', 'docker-compose.yml': 'a: 1\n', 'compose.yml': 'a: 1\n' });
  assert.equal(plan(c.clone).quality, false);
});

test('a whole-branch review already ran: no quality seat', () => {
  const { clone } = repo();
  commit(clone, { 'src/a.js': lines(5) });
  const p = plan(clone, { wholeBranchReviewed: true });
  assert.equal(p.quality, false);
  assert.match(p.qualityReason, /whole/);
});

test('a reviewed ancestor is the fixed point, and only the fix counts', () => {
  const { clone } = repo();
  const sha = commit(clone, { 'src/a.js': lines(200) });
  commit(clone, { 'src/b.js': lines(3) }, 'fix');
  const p = plan(clone, { reviewed: sha });
  assert.equal(p.fixedFrom, 'reviewed');
  assert.equal(p.fixedPoint, sha);
  assert.equal(p.addedLines, 3);
  assert.equal(p.panel, 'light');
});

test('a reviewed sha that is not an ancestor (rebased branch) falls back to the merge-base', () => {
  const { clone, seed } = repo();
  const sha = commit(clone, { 'src/a.js': lines(5) });
  commit(seed, { 'other.txt': 'x\n' }, 'main moves');
  git(seed, 'push', '-q', 'origin', 'main');
  git(clone, 'fetch', '-q', 'origin');
  git(clone, 'rebase', '-q', 'origin/main');
  const p = plan(clone, { reviewed: sha });
  assert.equal(p.fixedFrom, 'merge-base');
  assert.match(p.fixedReason, /not an ancestor/);
  assert.equal(p.fixedPoint, git(clone, 'rev-parse', 'origin/main'));
});

test('a reviewed value that is no commit falls back to the merge-base', () => {
  const { clone } = repo();
  commit(clone, { 'src/a.js': lines(5) });
  const p = plan(clone, { reviewed: 'zzz' });
  assert.equal(p.fixedFrom, 'merge-base');
});

test('Risky paths: none or missing means nothing is risky', () => {
  for (const temperMd of ['- Risky paths: none\n', '- Gates: true\n', null]) {
    const { clone } = repo({ temperMd });
    commit(clone, { '.claude-plugin/plugin.json': '{}\n' });
    const p = plan(clone);
    assert.deepEqual(p.risky, []);
    assert.equal(p.panel, 'light');
  }
});

test('without origin/<main> it uses the local main, and with neither it throws', () => {
  const { clone } = repo();
  commit(clone, { 'src/a.js': lines(5) });
  git(clone, 'update-ref', '-d', 'refs/remotes/origin/main');
  assert.equal(plan(clone).addedLines, 5);
  git(clone, 'branch', '-m', 'main', 'trunk');
  assert.throws(() => plan(clone, { main: 'nope' }), /nope/);
});

test('riskyPathsValue and riskyGlobs', () => {
  const text = '- Risky paths: a/** (skill x); b.mjs (none); none\n';
  assert.equal(riskyPathsValue('- Gates: x\n'), null);
  assert.deepEqual(riskyGlobs(riskyPathsValue(text)), ['a/**', 'b.mjs']);
  assert.deepEqual(riskyGlobs('none'), []);
  assert.deepEqual(riskyGlobs(''), []);
});

test('matchesGlob', () => {
  assert.ok(matchesGlob('.claude-plugin/a/b.json', '.claude-plugin/**'));
  assert.ok(matchesGlob('a/x', 'a/**'));
  assert.ok(!matchesGlob('lib/x/y.mjs', 'lib/*.mjs'));
  assert.ok(matchesGlob('lib/x.mjs', 'lib/*.mjs'));
  assert.ok(matchesGlob('certs/k.pem', '*.pem'));
  assert.ok(matchesGlob('k.pem', '*.pem'));
  assert.ok(!matchesGlob('sub/lib/guard.mjs', 'lib/guard.mjs'));
  assert.ok(matchesGlob('a/b/c.js', 'a/**/c.js'));
  assert.ok(matchesGlob('a/c.js', 'a/**/c.js'));
  assert.ok(matchesGlob('ab.js', 'a?.js'));
  assert.ok(!matchesGlob('a/.js', 'a?.js'));
  assert.ok(matchesGlob('secrets/a/b.pem', 'secrets/'));
  assert.ok(matchesGlob('secrets/k', 'secrets/'));
  assert.ok(!matchesGlob('x/secrets/k', 'secrets/'));
});

test('the CLI prints the four lines and --json the object', () => {
  const { clone, base } = repo();
  commit(clone, { 'src/a.js': lines(20) });
  const run = (...args) => execFileSync(process.execPath, [BIN, '--cwd', clone, ...args],
    { encoding: 'utf8', env: hermeticEnv(base, { PATH: process.env.PATH }) });
  const out = run().trimEnd().split('\n');
  assert.equal(out.length, 4);
  assert.match(out[0], /^fixed point: [0-9a-f]{40} \(/);
  assert.match(out[1], /^panel: light \(/);
  assert.match(out[2], /^quality: yes \(/);
  const json = JSON.parse(run('--json'));
  assert.equal(json.panel, 'light');
  assert.equal(json.addedLines, 20);
  assert.throws(() => execFileSync(process.execPath, [BIN, '--bogus'], { stdio: 'pipe' }), (e) => e.status === 2);
});

test('a branch of only docs is docs only', () => {
  const { clone } = repo();
  commit(clone, { 'docs/architecture.md': '# a\n', 'docs/adr/0001-store.md': '# b\n' });
  const p = plan(clone);
  assert.equal(p.docsOnly, true);
  assert.equal(p.docsOnlyReason, 'every change is docs');
});

test('one code file makes it not docs only', () => {
  const { clone } = repo();
  commit(clone, { 'docs/architecture.md': '# a\n', 'lib/x.mjs': 'export const x = 1;\n' });
  const p = plan(clone);
  assert.equal(p.docsOnly, false);
  assert.equal(p.docsOnlyReason, 'the diff changes lib/x.mjs');
});

test('config beside docs is not docs only', () => {
  const { clone } = repo();
  commit(clone, { 'docs/architecture.md': '# a\n', '.claude/temper.md': '- Risky paths: (none)\n' });
  const p = plan(clone);
  assert.equal(p.docsOnly, false);
  assert.equal(p.docsOnlyReason, 'the diff changes .claude/temper.md');
});

test('only .scratch changes are not docs only', () => {
  const { clone } = repo();
  commit(clone, { '.scratch/s/spec.md': '# s\n' });
  const p = plan(clone);
  assert.equal(p.docsOnly, false);
  assert.equal(p.docsOnlyReason, 'nothing outside .scratch changed');
});

test('the CLI prints the docs only line fourth', () => {
  const { clone, base } = repo();
  commit(clone, { 'docs/architecture.md': '# a\n' });
  const out = execFileSync(process.execPath, [BIN, '--cwd', clone],
    { encoding: 'utf8', env: hermeticEnv(base, { PATH: process.env.PATH }) }).trimEnd().split('\n');
  assert.equal(out.length, 4);
  assert.match(out[3], /^docs only: yes \(every change is docs\)$/);
});
