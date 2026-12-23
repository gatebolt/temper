import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertInside, hermeticEnv } from './helpers/hermetic.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { tempDir } from './helpers/temp-dir.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GATES = join(ROOT, 'bin', 'temper-gates');

let base;

before(async () => {
  base = tempDir('temper-gates-');
  await mkdir(join(base, 'home'));
});

async function scratch(gates) {
  const cwd = await mkdtemp(join(base, 'wt-'));
  await mkdir(join(cwd, '.claude'));
  await writeFile(join(cwd, '.claude', 'temper.md'), `# app\n\n- Gates: ${gates}\n- Verify: none\n`);
  return cwd;
}

function gates(cwd, extra = [], env = { PATH: process.env.PATH }) {
  return new Promise((resolve) => {
    assertInside(base, cwd);
    execFile(process.execPath, [GATES, '--cwd', cwd, ...extra],
      { cwd: base, env: hermeticEnv(base, { HOME: join(base, 'home'), ...env }) },
      (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
  });
}

function git(dir, args) {
  assertInside(base, dir, { mustExist: false });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-C', dir, ...args],
    { cwd: base, env: hermeticEnv(base), stdio: ['ignore', 'pipe', 'pipe'] });
}


test('a gate runs as a plain command in its cwd', async () => {
  const cwd = await scratch('touch made-here');
  const r = await gates(cwd);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.ok(existsSync(join(cwd, 'made-here')));
});

test('stops at the first failing gate, and prints its output to stderr', async () => {
  const cwd = await scratch('touch one; echo broke >&2 && false; touch three');
  const r = await gates(cwd);
  assert.equal(r.code, 1);
  assert.ok(existsSync(join(cwd, 'one')));
  assert.equal(existsSync(join(cwd, 'three')), false);
  assert.doesNotMatch(r.stdout, /touch three/);
  assert.match(r.stdout, /^land: gates — echo broke >&2 && false: fail/m);
  assert.match(r.stderr, /^broke$/m);
});

test('--result-file says how the gates went and names the gate that did not pass', async () => {
  const resultOf = async (line, extra = []) => {
    const file = join(await mkdtemp(join(base, 'result-')), 'r.json');
    const r = await gates(await scratch(line), ['--result-file', file, ...extra]);
    return { code: r.code, ...JSON.parse(readFileSync(file, 'utf8')) };
  };
  assert.deepEqual(await resultOf('true; true'), { code: 0, result: 'pass', command: null });
  assert.deepEqual(await resultOf('true; echo red && false; true'), { code: 1, result: 'fail', command: 'echo red && false' });
  assert.deepEqual(await resultOf('true; sleep 30', ['--timeout-ms', '300']), { code: 124, result: 'timeout', command: 'sleep 30' });
});

test('temper-gates reads the Gates line and reports each gate', async () => {
  const cwd = await scratch("echo hi; node -e 'process.exit(0)'");
  const r = await gates(cwd);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^land: gates — echo hi: pass \(\d+(\.\d)?s\)$/);
  assert.match(lines[1], /^land: gates — node -e 'process\.exit\(0\)': pass \(\d+(\.\d)?s\)$/);
});

test('temper-gates with Gates: none passes with no commands', async () => {
  const cwd = await scratch('none');
  const r = await gates(cwd);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, '');
});

test('a Gates line that names no command is refused, from the file and from --gates', async () => {
  for (const [cwd, extra, where] of [
    [await scratch(''), [], 'the Gates: line in .claude/temper.md'],
    [await scratch(';'), [], 'the Gates: line in .claude/temper.md'],
    [await scratch('true'), ['--gates', ''], 'the --gates value'],
    [await scratch('true'), ['--gates', ' ; '], 'the --gates value'],
  ]) {
    const r = await gates(cwd, extra);
    assert.equal(r.code, 2, r.stdout + r.stderr);
    assert.equal(r.stderr, `temper-gates: ${where} names no command: write "- Gates: none" for no gates\n`);
  }
});

test('--gates runs the given line instead of the cwd\'s Gates line', async () => {
  const cwd = await scratch('true');
  const r = await gates(cwd, ['--gates', 'touch given; false']);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.ok(existsSync(join(cwd, 'given')));
  assert.match(r.stdout, /^land: gates — false: fail/m);
  assert.equal((await gates(await scratch('false'), ['--gates', 'none'])).code, 0);
});

test('a gate inherits the environment less the Kaneo variables, and gets its compose project', async () => {
  const cwd = await scratch("env | grep -E '^(TEMPER_KANEO_[A-Z_]*|KEEP_ME|COMPOSE_PROJECT_NAME)=' | sort > seen.txt");
  const r = await gates(cwd, ['--compose-project', 'temper-kan-3-land'], { PATH: process.env.PATH, KEEP_ME: 'yes', TEMPER_KANEO_TOKEN: 'tok', TEMPER_KANEO_URL: 'http://k' });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(readFileSync(join(cwd, 'seen.txt'), 'utf8'), 'COMPOSE_PROJECT_NAME=temper-kan-3-land\nKEEP_ME=yes\n');
});

test('a process a gate started outside its process group is gone once temper-gates exits', async () => {
  const child = "let i=0;setInterval(()=>require('fs').writeFileSync('beat',String(++i)),100)";
  const cwd = await scratch(`${JSON.stringify(process.execPath)} -e "require('child_process').spawn(process.execPath,['-e',${JSON.stringify(child).replace(/"/g, "\\\"")}],{detached:true,stdio:'ignore'}).unref()" && sleep 0.5`);
  const r = await gates(cwd);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const beat = join(cwd, 'beat');
  assert.ok(existsSync(beat), 'the detached child ran');
  const last = readFileSync(beat, 'utf8');
  await new Promise((res) => setTimeout(res, 600));
  assert.equal(readFileSync(beat, 'utf8'), last, 'the detached child outlived the gate');
});

test('temper-gates reports a timed-out gate, fails, and what the gate started goes with it', async () => {
  // No '; ' in it: that separates gates on the Gates: line.
  const cwd = await scratch('(i=0;while :;do i=$((i+1));echo $i > beat;sleep 0.1;done) & wait; true');
  const started = Date.now();
  const r = await gates(cwd, ['--timeout-ms', '600']);
  assert.ok(Date.now() - started < 10_000, 'the timeout ended the gate');
  assert.equal(r.code, 124, r.stdout + r.stderr);
  assert.match(r.stdout, /: timed out \(\d+(\.\d)?s\)$/m);
  assert.doesNotMatch(r.stdout, /— true:/);
  assert.ok(existsSync(join(cwd, 'beat')), 'the background process ran');
  const last = readFileSync(join(cwd, 'beat'), 'utf8');
  await new Promise((res) => setTimeout(res, 600));
  assert.equal(readFileSync(join(cwd, 'beat'), 'utf8'), last, 'the background process the gate started is gone');
});

test('SIGTERM to temper-gates stops the gate it is running', async () => {
  const cwd = await scratch('i=0;while :;do i=$((i+1));echo $i > beat;sleep 0.1;done');
  const child = execFile(process.execPath, [GATES, '--cwd', cwd],
    { cwd: base, env: hermeticEnv(base, { HOME: join(base, 'home'), PATH: process.env.PATH }) });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  const beat = join(cwd, 'beat');
  await waitFor(() => existsSync(beat) && Number(readFileSync(beat, 'utf8')) > 1, 'the gate to beat twice');
  assert.ok(existsSync(beat), 'the gate is running');
  child.kill('SIGTERM');
  await exited;
  const last = readFileSync(beat, 'utf8');
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(readFileSync(beat, 'utf8'), last, 'the gate is gone');
});

test('a signal stops temper-gates with 128 plus its number', async () => {
  for (const [sig, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]]) {
    const cwd = await scratch('i=0;while :;do i=$((i+1));echo $i > beat;sleep 0.1;done');
    const child = execFile(process.execPath, [GATES, '--cwd', cwd],
      { cwd: base, env: hermeticEnv(base, { HOME: join(base, 'home'), PATH: process.env.PATH }) });
    const exited = new Promise((resolve) => child.on('exit', (c) => resolve(c)));
    const beat = join(cwd, 'beat');
    await waitFor(() => existsSync(beat), 'the gate to beat');
    child.kill(sig);
    assert.equal(await exited, code, sig);
  }
});

// A repo whose gates need node_modules, which is gitignored: it exists in the folder but not in a fresh clone.
async function repoNeedingInstall(gatesLine) {
  const repo = await mkdtemp(join(base, 'repo-'));
  await mkdir(join(repo, '.claude'));
  await writeFile(join(repo, '.claude', 'temper.md'), `# app\n\n- Gates: ${gatesLine}\n- Verify: none\n`);
  await writeFile(join(repo, '.gitignore'), 'node_modules/\n');
  git(repo, ['init', '-q', '-b', 'main']);
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'app']);
  await mkdir(join(repo, 'node_modules'));
  return repo;
}

const tmpFor = () => mkdtemp(join(base, 'tmp-'));
const freshEnv = (tmp) => ({ PATH: process.env.PATH, TMPDIR: tmp });

test('--fresh: gates that pass only on what is not committed fail before landing', async () => {
  const repo = await repoNeedingInstall('test -d node_modules');
  assert.equal((await gates(repo)).code, 0, 'they pass in the folder itself');
  const tmp = await tmpFor();
  const r = await gates(repo, ['--fresh'], freshEnv(tmp));
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^card: gates — test -d node_modules: fail/m);
  assert.deepEqual(readdirSync(tmp), [], 'the fresh clone is removed');
});

test('--fresh: an empty Gates line is refused and the fresh clone is removed', async () => {
  const repo = await repoNeedingInstall('');
  const tmp = await tmpFor();
  const r = await gates(repo, ['--fresh'], freshEnv(tmp));
  assert.equal(r.code, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /names no command/);
  assert.deepEqual(readdirSync(tmp), []);
});

test('--fresh runs the committed Gates line, so a line that installs first passes', async () => {
  const repo = await repoNeedingInstall('test -d node_modules');
  await writeFile(join(repo, '.claude', 'temper.md'), '# app\n\n- Gates: mkdir node_modules; test -d node_modules\n- Verify: none\n');
  git(repo, ['commit', '-q', '-am', 'install first']);
  const tmp = await tmpFor();
  const r = await gates(repo, ['--fresh'], freshEnv(tmp));
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^card: gates — mkdir node_modules: pass/m);
  assert.deepEqual(readdirSync(tmp), []);
});

test('--fresh clones a linked worktree at its own HEAD', async () => {
  const repo = await repoNeedingInstall('true');
  const wt = join(base, `wt-card-${Date.now()}`);
  git(repo, ['worktree', 'add', '-q', '-b', 'card', wt]);
  await writeFile(join(wt, '.claude', 'temper.md'), '# app\n\n- Gates: test -f on-card\n- Verify: none\n');
  await writeFile(join(wt, 'on-card'), 'x');
  git(wt, ['add', '-A']);
  git(wt, ['commit', '-q', '-m', 'card']);
  const r = await gates(wt, ['--fresh'], freshEnv(await tmpFor()));
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /^card: gates — test -f on-card: pass/m);
});

test('--fresh refuses a folder with uncommitted changes', async () => {
  const repo = await repoNeedingInstall('true');
  await writeFile(join(repo, '.gitignore'), 'node_modules/\nchanged\n');
  const r = await gates(repo, ['--fresh'], freshEnv(await tmpFor()));
  assert.equal(r.code, 2);
  assert.match(r.stderr, /uncommitted changes: commit them first/);
});
