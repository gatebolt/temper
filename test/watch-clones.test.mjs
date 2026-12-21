import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mirrorDir } from '../lib/paths.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { BOT_PASSWORD, ID, count, done, fake, git, setup } from './helpers/watch-setup.mjs';

// --- Clones and files ------------------------------------------------------------------------------------------

test('each repo gets its own clone under ~/.local/share/temper-watch/repos and the user\'s folders are untouched',
  async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }], other: [{ key: 'b', type: 'story' }], script: { '*': done } });
  const before = readdirSync(t.base).sort();
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'ran');
  for (const repo of ['o/app', 'o/other']) {
    assert.equal(git(['-C', t.clone(repo), 'config', '--get', 'remote.origin.url']), t.repos[repo].remote);
  }
  assert.equal(realpathSync(t.calls()[1].cwd), realpathSync(t.clone('o/other')));
  assert.deepEqual(readdirSync(t.base).sort(), [...before, 'claude.jsonl'].sort());
  // ~/.claude is the (fake) claude's own, where it keeps its transcripts.
  assert.deepEqual(readdirSync(t.home).sort(), ['.claude', '.config', '.local']);
  assert.deepEqual(readdirSync(join(t.home, '.claude')), ['projects']);
  assert.deepEqual(readdirSync(join(t.home, '.config', 'temper')).sort(), ['kaneo', 'kaneo-bot']);
  assert.deepEqual(readdirSync(join(t.home, '.local')).sort(), ['share', 'state']);
});

test('a dirty clone waits for that board only, said once', async () => {
  const t = await setup({
    cards: [{ key: 'a', type: 'story' }], other: [{ key: 'b', type: 'story' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'ran');
  writeFileSync(join(t.clone(), 'notes.txt'), 'mine\n');
  await t.move('a', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(await runCycle(t.opts), 'idle');
  assert.deepEqual(t.prompts(), ['/temper:card KAN-1 base=main', '/temper:card APP-1 base=main']);
  assert.equal(count(t.events(), 'watch: waiting — KAN (o/app): clone has uncommitted changes\n'), 1);
  rmSync(join(t.clone(), 'notes.txt'));
  assert.equal(await runCycle(t.opts), 'ran');
});

test('a clone off main, or with a command in its git config, waits; the command never runs', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story', column: 'Backlog' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'idle');
  const marker = join(t.base, 'fsmonitor-ran');
  const hook = join(t.base, 'fsmonitor.sh');
  writeFileSync(hook, `#!/bin/sh\necho ran >> ${marker}\n`);
  chmodSync(hook, 0o755);
  git(['-C', t.clone(), 'config', 'core.fsmonitor', hook]);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(existsSync(marker), false);
  assert.match(t.events(), /^watch: waiting — KAN \(o\/app\): clone git config has core\.fsmonitor; remove it$/m);
  git(['-C', t.clone(), 'config', '--unset', 'core.fsmonitor']);
  git(['-C', t.clone(), 'checkout', '-q', '-b', 'side']);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.match(t.events(), /^watch: waiting — KAN \(o\/app\): clone is not on main$/m);
  assert.equal(t.calls().length, 0);
});

test('a mirror with config the watcher didn\'t write waits with what to do, and is rebuilt once removed', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story', column: 'Backlog' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'idle');
  const mirror = mirrorDir(t.home, 'o/app');
  git(['--git-dir', mirror, 'config', 'http.proxy', 'http://127.0.0.1:9']);
  assert.equal(await runCycle(t.opts), 'idle');
  const note = `watch: waiting — KAN (o/app): mirror ${mirror} has config the watcher didn't write (http.proxy); `
    + 'remove the mirror and the watcher rebuilds it\n';
  assert.equal(count(t.events(), note), 1, t.events());
  rmSync(mirror, { recursive: true, force: true });
  await t.move('a', 'Ready');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.throws(() => git(['--git-dir', mirror, 'config', '--get', 'http.proxy']), 'a new mirror, without the proxy');
});

test('status.json names each board whose clone or mirror can not be opened, with why and how to put it right', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story', column: 'Backlog' }], script: { '*': done } });
  const skipped = async () => {
    assert.equal(await runCycle(t.opts), 'idle');
    return t.status().skipped;
  };
  const kan = (reason, fix) => [{ name: 'KAN (o/app)', reason, passes: false, fix }];
  assert.deepEqual(await skipped(), []);
  const notes = join(t.clone(), 'notes.txt');
  writeFileSync(notes, 'mine\n');
  assert.deepEqual(await skipped(), kan('clone has uncommitted changes',
    `git -C "${t.clone()}" status shows them: move them elsewhere, or undo them`));
  rmSync(notes);
  git(['-C', t.clone(), 'checkout', '-q', '-b', 'side']);
  assert.deepEqual(await skipped(), kan('clone is not on main', `git -C "${t.clone()}" switch main`));
  git(['-C', t.clone(), 'checkout', '-q', 'main']);
  git(['-C', t.clone(), 'config', 'core.fsmonitor', '/nonexistent/hook']);
  assert.deepEqual(await skipped(), kan('clone git config has core.fsmonitor; remove it', null));
  git(['-C', t.clone(), 'config', '--unset', 'core.fsmonitor']);
  const mirror = mirrorDir(t.home, 'o/app');
  git(['--git-dir', mirror, 'config', 'http.proxy', 'http://127.0.0.1:9']);
  assert.deepEqual(await skipped(), kan(`mirror ${mirror} has config the watcher didn't write (http.proxy); `
    + 'remove the mirror and the watcher rebuilds it', null));
  git(['--git-dir', mirror, 'config', '--unset', 'http.proxy']);
  assert.deepEqual(await skipped(), []);
  fake.state.projects[0].description = 'GitHub: ../../etc';
  assert.deepEqual(await skipped(), [{ name: 'KAN (../../etc)', reason: '../../etc is not owner/repo', passes: false,
    fix: "correct the GitHub: line in the project's description in Kaneo" }]);
});

test('a repo that can not be fetched is in status.json as one that is tried again, without a secret', async () => {
  const t = await setup();
  const host = { ...t.hosts['o/app'], fetch: () => { throw new Error(`no route for ${BOT_PASSWORD}`); } };
  const hostFor = (repo) => (repo === 'o/app' ? host : t.hosts[repo]);
  assert.equal(await runCycle({ ...t.opts, hostFor }), 'idle');
  assert.deepEqual(t.status().skipped,
    [{ name: 'KAN (o/app)', reason: 'could not fetch: no route for ***', passes: true, fix: null }]);
});

test('a clone whose main has commits of its own is in status.json with how to put it right', async () => {
  const t = await setup();
  assert.equal(await runCycle(t.opts), 'idle');
  const { seed } = t.repos['o/app'];
  for (const dir of [seed, t.clone()]) git([...ID, '-C', dir, 'commit', '-q', '--allow-empty', '-m', `in ${dir}`]);
  git(['-C', seed, 'push', '-q', 'origin', 'main']);
  assert.equal(await runCycle(t.opts), 'idle');
  const [{ reason, passes, fix }] = t.status().skipped;
  assert.match(reason, /^clone's main does not fast-forward to origin\/main: /);
  assert.deepEqual([passes, fix], [false, `git -C "${t.clone()}" log origin/main..main shows what only it has: save that `
    + `elsewhere, then git -C "${t.clone()}" reset --hard origin/main`]);
});

test('the clone fast-forwards its main to GitHub\'s each cycle', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'ran');
  const seed = t.repos['o/app'].seed;
  writeFileSync(join(seed, 'new.txt'), 'new\n');
  git([...ID, '-C', seed, 'add', '-A']);
  git([...ID, '-C', seed, 'commit', '-q', '-m', 'new']);
  git(['-C', seed, 'push', '-q', 'origin', 'main']);
  assert.equal(await runCycle(t.opts), 'idle');
  assert.equal(git(['-C', t.clone(), 'rev-parse', 'main']), git(['-C', seed, 'rev-parse', 'main']));
});

test('a GitHub: line that is not owner/repo is noted, and other boards still build', async () => {
  const t = await setup({ other: [{ key: 'b', type: 'story' }], script: { '*': done } });
  fake.state.projects[0].description = 'GitHub: ../../etc';
  assert.equal(await runCycle(t.opts), 'ran');
  assert.deepEqual(t.prompts(), ['/temper:card APP-1 base=main']);
  assert.match(t.events(), /^watch: waiting — KAN \(\.\.\/\.\.\/etc\): \.\.\/\.\.\/etc is not owner\/repo$/m);
});
