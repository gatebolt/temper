import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { alive } from './helpers/alive.mjs';
import { makeRepo } from './helpers/git-fixture.mjs';
import { waitFor } from './helpers/wait-for.mjs';
import { runWatcher } from '../lib/watch.ts';
import { temperProcess } from './helpers/temper-process.ts';
import { count, git, setup, sleep, start } from './helpers/watch-setup.mjs';

test('a leftover card session is stopped when the watcher starts; one not carrying its run id is left', async () => {
  const t = await setup();
  const pidFile = join(t.state, 'cards', 'KAN-1.pid');
  mkdirSync(dirname(pidFile), { recursive: true });
  // Node, not /bin/sh: macOS hides a system binary's environment from ps -E.
  const group = "require('child_process').spawn('sleep', ['30'], { stdio: 'ignore' }); setInterval(() => {}, 1000)";
  const leftover = spawn(process.execPath, ['-e', group],
    { detached: true, stdio: 'ignore', env: { ...t.env, TEMPER_RUN_ID: 'abc123' } });
  const stranger = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'],
    { detached: true, stdio: 'ignore', env: { ...t.env, TEMPER_RUN_ID: 'other' } });
  try {
    await sleep(200);
    writeFileSync(pidFile, `${leftover.pid} abc123\n`);
    writeFileSync(join(t.state, 'cards', 'KAN-2.pid'), `${stranger.pid} abc123\n`);
    const stopped = new AbortController();
    stopped.abort();
    await runWatcher({ ...t.opts, signal: stopped.signal });
    await waitFor(() => !alive(leftover.pid), 'the leftover to die', { tries: 200 });
    assert.match(t.events(), /^watch: stopped a leftover card session$/m);
    assert.equal(alive(stranger.pid), true);
    assert.match(t.events(), new RegExp(`^watch: note — cards/KAN-2\\.pid names process ${stranger.pid}, `
      + "which can't be shown to be a card session; left it running$", 'm'));
    assert.equal(existsSync(pidFile), false);
  } finally {
    for (const pid of [leftover.pid, stranger.pid]) { try { process.kill(-pid, 'SIGKILL'); } catch { /* gone */ } }
  }
});

// What a watcher that was killed while it worked leaves, and what only looks like it.
function scratchIn(t) {
  const share = join(t.home, '.local', 'share', 'temper-watch');
  const put = (...parts) => {
    const dir = join(...parts);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'file'), 'x');
    return dir;
  };
  const left = [
    put(t.state, 'land', 'KAN-1-aB3_x9'), put(t.state, 'upkeep', 'pr-7-Zz09ab'),
    put(share, 'repos', 'o', 'lib.new-Ab12_z'),
  ];
  return { share, put, left };
}

test('the scratch clones of a killed watcher are deleted at the next start, and no clone in use', async () => {
  const t = await setup();
  const { share, put, left } = scratchIn(t);
  // Every repo with a clone has a mirror, this oddly named one too.
  put(share, 'mirrors', 'o', 'tool.new-abcdef.git');
  const kept = [
    put(share, 'repos', 'o', 'app'), put(share, 'repos', 'o', 'tool.new-abcdef'), put(share, 'repos', 'o', 'app.new-abc'),
    put(share, 'repos', 'o', 'app', 'x.new-abcdef'), put(t.state, 'cards'),
    // Copied by hand: the watcher makes a clone only while there is none.
    put(share, 'repos', 'o', 'app.new-backup'),
  ];
  await start(t);
  assert.deepEqual(left.map(existsSync), [false, false, false]);
  assert.deepEqual(kept.map((dir) => existsSync(join(dir, 'file'))), kept.map(() => true));
  assert.match(t.events(), /^watch: deleted 3 scratch clones that a killed watcher left$/m);
  await start(t);
  assert.equal(count(t.events(), 'scratch clone'), 1);
});

test('no link is followed to a scratch clone', async () => {
  const t = await setup();
  const { share, put, left } = scratchIn(t);
  const outside = put(t.base, 'outside');
  const others = [
    put(outside, 'land', 'KAN-2-abcdef'), put(outside, 'owner', 'app.new-abcdef'), put(outside, 'clone'),
  ];
  symlinkSync(join(outside, 'clone'), join(left[0], 'inside'));
  symlinkSync(join(outside, 'clone'), join(t.state, 'land', 'KAN-3-abcdef'));
  symlinkSync(join(outside, 'owner'), join(share, 'repos', 'linked'));
  renameSync(join(t.state, 'upkeep'), join(outside, 'upkeep'));
  symlinkSync(join(outside, 'upkeep'), join(t.state, 'upkeep'));
  await start(t);
  assert.equal(existsSync(left[0]), false);
  for (const dir of [...others, join(outside, 'upkeep', 'pr-7-Zz09ab')]) assert.ok(existsSync(join(dir, 'file')), dir);
});

test('a second watcher touches nothing of the one that runs', async (ctx) => {
  const t = await setup();
  const { left } = scratchIn(t);
  const other = await temperProcess(ctx, 'run');
  writeFileSync(join(t.state, 'watch.pid'), `${other.pid}\n`);
  await assert.rejects(start(t), /a watcher is already running/);
  assert.deepEqual(left.map(existsSync), [true, true, true]);
});

test("a scratch clone that can't be deleted is said, and the watcher starts", { skip: process.getuid() === 0 }, async () => {
  const t = await setup();
  const { left } = scratchIn(t);
  chmodSync(left[0], 0o500);
  await start(t);
  assert.deepEqual(left.map(existsSync), [true, false, false]);
  assert.match(t.events(), /^watch: note — could not delete ~\/\.local\/state\/temper-watch\/land\/KAN-1-aB3_x9: EACCES/m);
});

// A clone with the worktree of a role and those of looks, as a killed watcher leaves them.
function looksIn(t, { repo = 'app', looks = 2 } = {}) {
  const clone = makeRepo(join(t.home, '.local', 'share', 'temper-watch', 'repos', 'o', repo));
  const add = (name) => {
    const dir = join(clone, '.claude', 'worktrees', name);
    git(['-C', clone, 'worktree', 'add', '-q', '--detach', dir]);
    return dir;
  };
  const role = add('kan-1-export-csv');
  return { clone, role, add, left: Array.from({ length: looks }, () => add(`look-${randomUUID()}`)) };
}

test('the worktrees of looks that a killed watcher left are deleted at the next start, and no other', async () => {
  const t = await setup();
  const [app, lib] = [looksIn(t), looksIn(t, { repo: 'lib', looks: 1 })];
  const kept = [app.role, lib.role, app.add('look-at-this'), app.add(`look-${randomUUID()}-mine`)];
  // Killed halfway: git still names this one.
  rmSync(app.left[0], { recursive: true });
  await start(t);
  assert.deepEqual([...app.left, ...lib.left].filter(existsSync), []);
  assert.deepEqual(kept.filter((dir) => !existsSync(join(dir, 'README.md'))), []);
  assert.doesNotMatch(git(['-C', app.clone, 'worktree', 'list']), new RegExp(app.left.map((dir) => basename(dir)).join('|')));
  assert.equal(git(['-C', app.role, 'status', '--porcelain']), '');
  assert.match(t.events(), /^watch: deleted 3 worktrees of the Investigator that a killed watcher left$/m);
  await start(t);
  assert.equal(count(t.events(), 'of the Investigator'), 1);
});

test('no link is followed to the worktree of a look', async () => {
  const t = await setup();
  const { clone, left } = looksIn(t, { looks: 1 });
  const outside = join(t.base, 'outside');
  const [linked, inLinkedClone] = [join(outside, 'look'), join(outside, 'worktrees', `look-${randomUUID()}`)];
  for (const dir of [linked, inLinkedClone]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'file'), 'x');
  }
  symlinkSync(linked, join(left[0], 'inside'));
  symlinkSync(linked, join(clone, '.claude', 'worktrees', `look-${randomUUID()}`));
  const other = makeRepo(join(dirname(clone), 'other'));
  mkdirSync(join(other, '.claude'));
  symlinkSync(join(outside, 'worktrees'), join(other, '.claude', 'worktrees'));
  await start(t);
  assert.equal(existsSync(left[0]), false);
  for (const dir of [linked, inLinkedClone]) assert.ok(existsSync(join(dir, 'file')), dir);
  assert.match(t.events(), /^watch: deleted 1 worktree of the Investigator that a killed watcher left$/m);
});

test("the worktree of a look that can't be deleted is said, and the watcher starts", { skip: process.getuid() === 0 }, async (ctx) => {
  const t = await setup();
  const { left } = looksIn(t);
  chmodSync(left[0], 0o500);
  ctx.after(() => chmodSync(left[0], 0o700));
  await start(t);
  assert.deepEqual(left.map(existsSync), [true, false]);
  const name = basename(left[0]);
  assert.match(t.events(), new RegExp(`^watch: note — could not delete ~/\\.local/share/temper-watch/repos/o/app/\\.claude/worktrees/${name}: EACCES`, 'm'));
  assert.match(t.events(), /^watch: deleted 1 worktree of the Investigator that a killed watcher left$/m);
});

test('what a killed temper left of its sessions is deleted, and the log and what another temper left stay', async (ctx) => {
  const t = await setup();
  const [ours, theirs] = [randomUUID(), randomUUID()];
  const cards = join(t.state, 'cards');
  mkdirSync(cards, { recursive: true });
  const folderOf = (id) => {
    const dir = mkdtempSync(join(tmpdir(), `temper-${id}-`));
    ctx.after(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, 'file'), 'x');
    return dir;
  };
  const [ourFolder, theirFolder] = [folderOf(ours), folderOf(theirs)];
  const put = (name) => { writeFileSync(join(cards, name), 'x'); return join(cards, name); };
  const gone = ['json', 'env.sh', 'context.json'].map((ending) => put(`${ours}.settings.${ending}`));
  const kept = ['stderr.log', 'snapshots.jsonl', 'start-message.md'].map((ending) => put(`${ours}.${ending}`));
  kept.push(put('notes.settings.json'));
  const log = join(t.home, '.claude', 'projects', 'x', `${ours}.jsonl`);
  mkdirSync(dirname(log), { recursive: true });
  writeFileSync(log, '{}');
  await start(t);
  assert.deepEqual([ourFolder, ...gone].map(existsSync), [false, false, false, false]);
  assert.deepEqual([theirFolder, log, ...kept].map(existsSync), Array(6).fill(true));
});
