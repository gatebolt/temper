import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { statePaths } from '../lib/paths.ts';
import { encodeFolder } from '../lib/vm/builds.ts';
import { main } from '../lib/vm/main.ts';
import { PLATFORM_REFUSAL } from '../lib/preflight.cjs';
import {
  breakLineMidFile,
  FIXTURE_FACTS,
  installFixture,
  touchAll,
  type FixtureName,
} from './helpers/agent-tree-fixtures.ts';
import { fakeVm, GIT, knows, ROOT } from './helpers/fake-vm.ts';
// @ts-expect-error plain JavaScript
import { makeRepo } from './helpers/git-fixture.mjs';
// @ts-expect-error plain JavaScript
import { hermeticEnv } from './helpers/hermetic.mjs';
import { stopAfter } from './helpers/stop-after.ts';
import { tempDir } from './helpers/temp-dir.ts';

process.env.TZ = 'UTC';

// Twelve minutes after the `running` fixture's session began, on the same day.
const NOW = Date.parse('2026-12-16T12:10:00.000Z');
const MIN = 60_000;
const USAGE = 'say which build: temper tree, temper tree <ticket>, temper tree --list or temper tree <number>';
// As the real git: the nearest folder up with a .git, which in a worktree is a file naming the main .git's worktrees/<name>.
const FIND_REPO = `d=$(pwd); while [ "$d" != / ] && [ ! -e "$d/.git" ]; do d=\${d%/*}; d=\${d:-/}; done
  [ -e "$d/.git" ] || { echo "fatal: not a git repository" >&2; exit 128; }`;
const COMMON_DIR = `${FIND_REPO}
  if [ -d "$d/.git" ]; then echo "$d/.git"; else read -r line < "$d/.git"; g=\${line#gitdir: }; echo "\${g%/worktrees/*}"; fi`;
const macGit = (commonDir = COMMON_DIR) =>
  knows({
    ...GIT,
    'rev-parse --path-format=absolute --git-common-dir': commonDir,
    'rev-parse --show-toplevel': `${FIND_REPO}\n  echo "$d"`,
  });
const MAC_GIT = macGit();

type Options = Parameters<typeof fakeVm>[0];

function vm(options: Options = {}) {
  const t = fakeVm({ now: NOW, ...options });
  const configDir = join(t.home, '.claude');
  const state = statePaths(t.home);
  return {
    ...t,
    configDir,
    state,
    tree: (...args: string[]) => main(['tree', ...args], t.vm),
    // A card build of `fixture`: the watcher's card state names its session, and `current` makes it the card in hand.
    card(fixture: FixtureName, ticket: string, { current = false } = {}) {
      const installed = installFixture(fixture, { configDir });
      mkdirSync(state.cards, { recursive: true });
      writeFileSync(
        join(state.cards, `${ticket}.json`),
        JSON.stringify({ sessions: [FIXTURE_FACTS[fixture].session] }),
      );
      if (current) {
        mkdirSync(state.state, { recursive: true });
        writeFileSync(state.status, JSON.stringify({ current: { ticket, phase: 'build', startedAt: 'x' } }));
      }
      return installed;
    },
    // The watcher logs the session's end, so the card is no longer running.
    finish(ticket: string, fixture: FixtureName) {
      appendFileSync(
        state.sessions,
        `${JSON.stringify({ at: '2026-12-16T12:11:00.000Z', ticket, session: FIXTURE_FACTS[fixture].session, outcome: 'done', minutes: 12 })}\n`,
      );
    },
  };
}

function settings(home: string, text: string) {
  mkdirSync(join(home, '.config', 'temper'), { recursive: true });
  writeFileSync(join(home, '.config', 'temper', 'watch.json'), text);
}

function macRepo() {
  const repo = tempDir('tree-mac-repo-');
  mkdirSync(join(repo, '.git'));
  return repo;
}

function mac(repo = macRepo(), options: Options = {}) {
  return { repo, ...vm({ platform: 'darwin', cwd: repo, programs: { git: MAC_GIT }, ...options }) };
}

const count = (text: string, part: string) => text.split(part).length - 1;

test('no running build says so', async () => {
  const t = vm();
  assert.equal(await t.tree(), 0, t.output());
  assert.equal(t.stdout(), 'no build is running. temper tree --list lists recent ones.');
});

test('one running card build is drawn with the limits on the top line', async () => {
  const t = vm({ screen: false });
  settings(t.home, '{"stallMinutes": 30, "cardCostLimitUsd": 40, "contextTokens": 150000}');
  t.card('running', 'TEMPER-7', { current: true });
  assert.equal(await t.tree(), 0, t.output());
  const [first, ...rest] = t.stdout().split('\n');
  assert.equal(first, 'TEMPER-7 · 11 min · 6 agents · stall 30 min · cost $40.00 · context 150,000 tokens');
  assert.ok(
    rest.some((line) => line.startsWith('⏳ Quality review')),
    t.stdout(),
  );
});

test('a settings error leaves the limits out of the top line', async () => {
  const t = vm({ screen: false });
  settings(t.home, '{ nope');
  t.card('running', 'TEMPER-7', { current: true });
  assert.equal(await t.tree(), 0, t.output());
  assert.equal(t.stdout().split('\n')[0], 'TEMPER-7 · 11 min · 6 agents');
});

test('several running builds are listed to pick from', async () => {
  const t = mac();
  const folder = encodeFolder(t.repo);
  for (const name of ['running', 'failed'] as const) {
    const { sessionFile, dir } = installFixture(name, { configDir: t.configDir, folder });
    touchAll(sessionFile, dir, NOW - MIN);
  }
  assert.equal(await t.tree(), 0, t.output());
  const lines = t.stdout().split('\n');
  assert.match(lines[0], /^1 {2}\S+ {2}11:58 {2}running$/);
  assert.equal(lines[1], '2  main  2026-10-19 19:42  running');
  assert.equal(lines[2], 'temper tree <number> opens one.');
  assert.equal(lines.length, 3);
});

test("ticket shows that card's finished build", async () => {
  const t = vm({ screen: true });
  const older = t.card('older', 'TEMPER-3');
  // A finished build's minutes run to its last write.
  touchAll(older.sessionFile, older.dir, Date.parse(FIXTURE_FACTS.older.root.startedAt) + 20 * MIN);
  t.card('running', 'TEMPER-7', { current: true });
  assert.equal(await t.tree('TEMPER-3'), 0, t.output());
  const lines = t.stdout().split('\n');
  assert.equal(lines[0], 'TEMPER-3 · 20 min · 5 agents · stall 15 min · cost off · context 200,000 tokens');
  assert.ok(!t.stdout().includes('⏳'));
  assert.ok(!t.stdout().includes('<clear>'), 'a finished build is drawn once, without clearing');
  assert.ok(
    lines.some((line) => line.startsWith('✗ general-purpose 1')),
    t.stdout(),
  );
});

test('ticket with no build', async () => {
  const t = vm();
  t.card('older', 'TEMPER-3');
  assert.equal(await t.tree('TEMPER-9'), 1);
  assert.equal(t.stderr(), 'no build of TEMPER-9 found');
});

test('--list numbers the recent builds', async () => {
  const empty = vm();
  assert.equal(await empty.tree('--list'), 0);
  assert.equal(empty.stdout(), 'no builds yet');

  const t = vm();
  t.card('older', 'TEMPER-3');
  t.card('running', 'TEMPER-7', { current: true });
  assert.equal(await t.tree('--list'), 0, t.output());
  assert.equal(t.stdout(), ['1  TEMPER-7  11:58  running', '2  TEMPER-3  2026-09-24 15:32  finished'].join('\n'));
});

test('number opens the build from the list', async () => {
  const t = vm();
  t.card('older', 'TEMPER-3');
  t.card('running', 'TEMPER-7', { current: true });
  assert.equal(await t.tree('2'), 0, t.output());
  assert.match(t.stdout().split('\n')[0], /^TEMPER-3 · /);
});

// A finished session that began `minutes` after NOW's day began at 12:00, holding one line.
function plainSession(file: string, minutes: number) {
  mkdirSync(dirname(file), { recursive: true });
  const at = Date.parse('2026-12-16T12:00:00.000Z') + minutes * MIN;
  writeFileSync(file, `${JSON.stringify({ type: 'user', timestamp: new Date(at).toISOString() })}\n`);
  const old = new Date(NOW - 48 * 60 * MIN);
  utimesSync(file, old, old);
}

test('a running build older than the 20th is listed and opens by number', async () => {
  const t = vm();
  t.card('running', 'TEMPER-7', { current: true });
  for (let i = 1; i <= 20; i++) {
    const session = `s${i}`;
    writeFileSync(join(t.state.cards, `T-${i}.json`), JSON.stringify({ sessions: [session] }));
    plainSession(join(t.state.state, 'transcripts', `T-${i}`, `${session}.jsonl`), i);
  }
  assert.equal(await t.tree('--list'), 0, t.output());
  const rows = t.stdout().split('\n');
  assert.equal(rows.length, 21);
  assert.equal(rows[0], '1  T-20  12:20  finished');
  assert.equal(rows[20], '21  TEMPER-7  11:58  running');

  assert.equal(await t.tree('21'), 0, t.output());
  assert.match(t.stdout().split('\n')[21], /^TEMPER-7 · /);
});

test('the picker numbers running builds older than the 20th on from 21', async () => {
  const t = mac();
  const folder = encodeFolder(t.repo);
  for (const name of ['running', 'failed'] as const) {
    const { sessionFile, dir } = installFixture(name, { configDir: t.configDir, folder });
    touchAll(sessionFile, dir, NOW - MIN);
  }
  for (let i = 1; i <= 20; i++) plainSession(join(t.configDir, 'projects', folder, `s${i}.jsonl`), i);
  assert.equal(await t.tree(), 0, t.output());
  const lines = t.stdout().split('\n');
  assert.match(lines[0], /^21 {2}\S+ {2}11:58 {2}running$/);
  assert.equal(lines[1], '22  main  2026-10-19 19:42  running');
  assert.equal(lines[2], 'temper tree <number> opens one.');
  assert.equal(lines.length, 3);
});

test('number out of range', async () => {
  const t = vm();
  t.card('older', 'TEMPER-3');
  assert.equal(await t.tree('2'), 1);
  assert.equal(t.stderr(), 'there is no build 2: temper tree --list lists them');
});

test('bad arguments are usage errors (exit 2)', async () => {
  for (const args of [['nope'], ['0'], ['-1'], ['1.5'], ['--list', '2'], ['TEMPER-1', '2'], ['--all']]) {
    const t = vm();
    assert.equal(await t.tree(...args), 2, args.join(' '));
    assert.ok(t.stderr().includes(USAGE), t.stderr());
  }
});

test('on macOS tree runs while status still refuses', async () => {
  const t = mac(undefined, { screen: false });
  const { sessionFile, dir } = installFixture('running', { configDir: t.configDir, folder: encodeFolder(t.repo) });
  touchAll(sessionFile, dir, NOW - MIN);
  assert.equal(await t.tree(), 0, t.output());
  const lines = t.stdout().split('\n');
  assert.match(lines[0], /^\S+ · 11 min · 6 agents$/);
  assert.ok(
    lines.some((line) => line.startsWith('⏳ Quality review')),
    t.stdout(),
  );
  assert.deepEqual(
    t.calls('git').map((c) => c.args),
    [['rev-parse', '--path-format=absolute', '--git-common-dir']],
  );

  const status = mac();
  assert.equal(await main(['status'], status.vm), 1);
  assert.equal(status.stderr(), PLATFORM_REFUSAL);
});

test("on macOS, from a worktree, it shows the main checkout's builds and its worktrees'", async () => {
  const repo = macRepo();
  const worktree = join(repo, '.claude', 'worktrees', 'x');
  mkdirSync(join(repo, '.git', 'worktrees', 'x'), { recursive: true });
  mkdirSync(worktree, { recursive: true });
  writeFileSync(join(worktree, '.git'), `gitdir: ${join(repo, '.git', 'worktrees', 'x')}\n`);
  const t = mac(repo, { cwd: worktree });
  const own = installFixture('older', { configDir: t.configDir, folder: encodeFolder(repo) });
  const sibling = installFixture('failed', {
    configDir: t.configDir,
    folder: encodeFolder(join(repo, '.claude', 'worktrees', 'y')),
  });
  for (const { sessionFile, dir } of [own, sibling]) touchAll(sessionFile, dir, NOW - 60 * MIN * 48);
  assert.equal(await t.tree('--list'), 0, t.output());
  assert.equal(t.stdout(), ['1  main  2026-10-19 19:42  finished', '2  main  2026-09-24 15:32  finished'].join('\n'));
});

test('on macOS, in a submodule, it keeps to the submodule', async () => {
  const repo = macRepo();
  const t = mac(repo, { programs: { git: macGit('echo /elsewhere/.git/modules/sub') } });
  const { sessionFile, dir } = installFixture('older', { configDir: t.configDir, folder: encodeFolder(repo) });
  touchAll(sessionFile, dir, NOW - 60 * MIN * 48);
  assert.equal(await t.tree('--list'), 0, t.output());
  assert.equal(t.stdout(), '1  main  2026-09-24 15:32  finished');
});

test('on macOS a ticket says to run it on the VM', async () => {
  const t = mac();
  assert.equal(await t.tree('TEMPER-1'), 1);
  assert.equal(t.stderr(), 'card builds run on the watcher VM: run temper tree TEMPER-1 there');
});

test('on macOS outside a git repo', async () => {
  const t = mac(tempDir('temper-not-repo-'));
  assert.equal(await t.tree(), 1);
  assert.equal(t.stderr(), "temper tree: run it from inside a git repo: it shows the builds of the repo you're in");
});

test('on Linux, root is still refused', async () => {
  const t = vm({ uid: 0 });
  assert.equal(await t.tree(), 1);
  assert.match(t.stderr(), /don't run this as root/);
});

test('not a terminal prints once', async () => {
  const t = vm({ screen: false });
  t.card('running', 'TEMPER-7', { current: true });
  assert.equal(await t.tree(), 0, t.output());
  assert.ok(!t.stdout().includes('<clear>'));
  assert.equal(count(t.stdout(), 'TEMPER-7 · '), 1);
  assert.equal(t.vm.now(), NOW, 'it never sleeps');
});

test('a terminal redraws every 2 s until the build finishes', async () => {
  const t = vm({ screen: true });
  t.card('running', 'TEMPER-7', { current: true });
  const sleep = t.vm.sleep;
  const slept: number[] = [];
  t.vm.sleep = async (ms, opts) => {
    slept.push(ms);
    await sleep(ms, opts);
    // The open call gets its result, and the watcher logs the session's end.
    const done = installFixture('nested', { configDir: t.configDir, folder: '-home-u-repo-running' });
    touchAll(done.sessionFile, done.dir, NOW);
    t.finish('TEMPER-7', 'running');
  };
  assert.equal(await t.tree(), 0, t.output());
  assert.deepEqual(slept, [2000]);
  const out = t.stdout();
  assert.equal(count(out, '<clear>'), 2);
  const last = out.slice(out.lastIndexOf('<clear>')).split('\n').slice(1);
  assert.equal(last[0], 'TEMPER-7 · 11 min · 6 agents · stall 15 min · cost off · context 200,000 tokens');
  assert.ok(
    last.some((line) => line.startsWith('✓ Quality review')),
    out,
  );
  assert.ok(!last.some((line) => line.includes('⏳')), out);
});

test('Ctrl-C ends the live tree with exit 0', async () => {
  const t = vm({ screen: true });
  t.card('running', 'TEMPER-7', { current: true });
  const sleep = t.vm.sleep;
  t.vm.sleep = async (ms, opts) => {
    t.cancel();
    await sleep(ms, opts);
  };
  assert.equal(await t.tree(), 0, t.output());
  assert.equal(count(t.stdout(), '<clear>'), 1);
  assert.equal(t.stderr(), '');
});

const ptySkip =
  (spawnSync('python3', ['-c', 'import pty, termios']).status !== 0 && 'no python3 with pty') ||
  (process.platform === 'linux' && process.getuid?.() === 0 && 'temper refuses root') ||
  (!['linux', 'darwin'].includes(process.platform) && `no temper tree on ${process.platform}`);

// A running build where the real command finds it: a card build on the VM, a build of a git repo on a Mac.
function realBuild(home: string, configDir: string): string {
  if (process.platform === 'darwin') {
    const repo = makeRepo(join(home, 'repo'));
    const { sessionFile, dir } = installFixture('running', { configDir, folder: encodeFolder(realpathSync(repo)) });
    touchAll(sessionFile, dir, Date.now());
    return repo;
  }
  installFixture('running', { configDir });
  const state = statePaths(home);
  mkdirSync(state.cards, { recursive: true });
  writeFileSync(join(state.cards, 'TEMPER-7.json'), JSON.stringify({ sessions: [FIXTURE_FACTS.running.session] }));
  writeFileSync(state.status, JSON.stringify({ current: { ticket: 'TEMPER-7', phase: 'build', startedAt: 'x' } }));
  return home;
}

test('Ctrl-C in a real terminal ends the live tree with exit 0', { skip: ptySkip }, async (ctx) => {
  const home = tempDir('temper-tree-pty-');
  const configDir = join(home, '.claude');
  const cwd = realBuild(home, configDir);
  const env = { ...hermeticEnv(home), HOME: home, CLAUDE_CONFIG_DIR: configDir };
  const child = spawn('python3', [join(ROOT, 'test', 'helpers', 'in-terminal.py')], {
    cwd,
    env,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  stopAfter(ctx, child);
  const argv = [process.execPath, join(ROOT, 'bin', 'temper'), 'tree'];
  child.stdin.end(JSON.stringify({ argv, steps: [{ wait: ' agents', after: 0.5, send: '\x03' }] }));
  let printed = '';
  for await (const chunk of child.stdout) printed += chunk;
  const { shown, code, restored } = JSON.parse(printed) as { shown: string; code: number; restored: boolean };
  assert.match(shown, /· 6 agents/);
  assert.equal(code, 0, shown);
  assert.doesNotMatch(shown, /Cancelled\./);
  assert.equal(restored, true, 'the terminal is as it was');
});

// The first meta of a session, which Claude Code may be caught rewriting.
function firstMeta(dir: string) {
  const sub = join(dir, 'subagents');
  return join(
    sub,
    readdirSync(sub).find((name) => name.endsWith('.meta.json'))!,
  );
}

test('a live view survives a meta caught mid-rewrite', async () => {
  const t = vm({ screen: true });
  const { sessionFile, dir } = t.card('running', 'TEMPER-7', { current: true });
  const meta = firstMeta(dir);
  const text = readFileSync(meta, 'utf8');
  const sleep = t.vm.sleep;
  let sleeps = 0;
  t.vm.sleep = async (ms, opts) => {
    await sleep(ms, opts);
    sleeps += 1;
    if (sleeps === 1) {
      writeFileSync(meta, '');
      return;
    }
    writeFileSync(meta, text);
    touchAll(sessionFile, dir, NOW);
    t.finish('TEMPER-7', 'running');
  };
  assert.equal(await t.tree(), 0, t.output());
  assert.equal(sleeps, 2);
  assert.equal(t.stderr(), '');
  const out = t.stdout();
  assert.equal(count(out, '<clear>'), 2, 'the failed read leaves the last frame up');
  const last = out.slice(out.lastIndexOf('<clear>')).split('\n').slice(1);
  assert.equal(last[0], 'TEMPER-7 · 11 min · 6 agents · stall 15 min · cost off · context 200,000 tokens');
  assert.ok(!last.some((line) => line.includes('⏳')), out);
});

test('a live view stops after three failed reads in a row', async () => {
  const t = vm({ screen: true });
  const { dir } = t.card('running', 'TEMPER-7', { current: true });
  const meta = firstMeta(dir);
  const sleep = t.vm.sleep;
  let sleeps = 0;
  t.vm.sleep = async (ms, opts) => {
    await sleep(ms, opts);
    sleeps += 1;
    writeFileSync(meta, '');
  };
  assert.equal(await t.tree(), 1, t.output());
  assert.equal(sleeps, 3);
  assert.equal(count(t.stdout(), '<clear>'), 1);
  assert.equal(t.stderr(), `can't read Claude Code's files: ${meta} isn't JSON (written by Claude Code 2.1.348)`);
});

test('an unreadable tree is a clear error', async () => {
  const t = vm({ screen: false });
  const { sessionFile } = t.card('running', 'TEMPER-7', { current: true });
  breakLineMidFile(sessionFile, 2);
  assert.equal(await t.tree(), 1);
  assert.ok(t.stderr().includes(sessionFile), t.stderr());
  assert.match(t.stderr(), /^can't read Claude Code's files: /);
});

test('temper --help lists tree', async () => {
  const t = vm();
  assert.equal(await main(['--help'], t.vm), 0);
  assert.match(t.stdout(), /^ {2}tree {9}Show a build's agents as a live tree\.$/m);
  assert.match(t.stdout(), /^ {2}logs .*\n {2}tree /m);
});

test('temper tree --help explains the forms, the redraw and the marks', async () => {
  const t = vm({ platform: 'darwin' });
  assert.equal(await main(['tree', '--help'], t.vm), 0);
  for (const part of [
    'temper tree --list',
    'temper tree <ticket>',
    'temper tree <number>',
    '2 s',
    'Ctrl-C',
    'Mac',
    '✓',
    '⏳',
    '✗',
    '?',
  ]) {
    assert.ok(t.stdout().includes(part), part);
  }
});
