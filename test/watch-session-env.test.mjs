import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, linkSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isStateName } from '../lib/paths.ts';
import { runCycle } from '../lib/watch/cycle.ts';
import { readVersion } from '../lib/version.ts';
import { BOT_PASSWORD, ROOT, TOKEN, botKeys, done, fake, git, pluginOf, setup } from './helpers/watch-setup.mjs';
test('the card session gets its settings, wrappers and env, and never the Kaneo token', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'ran');
  const [call] = t.calls();
  const cards = join(t.state, 'cards');
  const wrappers = join(t.home, '.local', 'share', 'temper-watch', 'bin');
  assert.equal(call.env.PATH, `${wrappers}:${t.env.PATH}`);
  for (const name of ['temper-board', 'temper-gates', 'temper-review-plan']) {
    assert.equal(readFileSync(join(wrappers, name), 'utf8'),
      `#!/bin/sh\nexec "${process.execPath}" "${join(ROOT, 'bin', name)}" "$@"\n`);
  }
  assert.equal(existsSync(join(wrappers, 'gh')), false, 'no gh shim: the watcher\'s cards use GitHub\'s gh');
  assert.ok(!wrappers.startsWith(t.state), 'Safety Net denies the state dir to card sessions');
  const settingsPath = join(cards, 'KAN-1.settings.json');
  assert.deepEqual(call.argv, ['-p', '/temper:card KAN-1 base=main', '--session-id', call.env.TEMPER_SESSION_ID,
    '--settings', settingsPath,
    '--setting-sources', 'user', '--strict-mcp-config', '--permission-mode', 'bypassPermissions',
    '--output-format', 'stream-json', '--verbose', '--plugin-dir', ROOT]);
  assert.equal(call.env.CLAUDE_ENV_FILE, join(cards, 'KAN-1.settings.env.sh'));
  assert.equal(call.env.TEMPER_CARD, 'KAN-1');
  assert.equal(call.env.TEMPER_KANEO_PROJECT, t.tasks.s.projectId);
  assert.equal(call.env.TEMPER_KANEO_TOKEN, undefined);
  assert.equal(call.env.TEMPER_KANEO_URL, undefined);
  assert.ok(!JSON.stringify(call).includes(TOKEN), 'the token reached the card session');
  const envFile = readFileSync(call.env.CLAUDE_ENV_FILE, 'utf8');
  assert.match(envFile, /^export COMPOSE_PROJECT_NAME="temper-kan-1-card"$/m);
  assert.ok(!envFile.includes(TOKEN));
  assert.ok(!JSON.stringify(call).includes(BOT_PASSWORD), 'the bot password reached the card session');
  const settings = readFileSync(settingsPath, 'utf8');
  assert.ok(!settings.includes(TOKEN));
  assert.ok(!settings.includes(BOT_PASSWORD));
  const parsed = JSON.parse(settings);
  assert.ok(parsed.permissions.deny.includes(`Read(/${t.botFile})`), 'the card session may not read the bot file');
  assert.ok(parsed.hooks.PreToolUse[0].hooks[0].command.includes(`CC_SAFETY_NET_HOME="${join(t.state, 'safety-net')}"`));
  assert.equal(parsed.hooks.PreToolUse.length, 2, 'only Safety Net and the guard');
  const context = JSON.parse(readFileSync(join(cards, 'KAN-1.settings.context.json'), 'utf8'));
  assert.deepEqual(context, { clone: realpathSync(t.clone()), projectId: t.tasks.s.projectId, kaneoUrl: fake.url,
    boardAccess: 'write', stateDir: t.state, safetyNetDir: join(t.state, 'safety-net'),
    mirrorsDir: join(t.home, '.local', 'share', 'temper-watch', 'mirrors'),
    trashDir: join(t.home, '.local', 'share', 'temper-watch', 'pruned'),
    protectedDirs: [join(t.home, '.local', 'share', 'temper-watch', 'bin'),
      join(t.home, '.local', 'share', 'temper-watch', 'hooks')] });
  const hook = join(t.home, '.local', 'share', 'temper-watch', 'hooks', 'commit-msg');
  assert.ok(statSync(hook).mode & 0o100, 'the commit-msg hook is executable');
  assert.doesNotMatch(readFileSync(join(t.state, 'card.gitconfig'), 'utf8'), /hooksPath/);
  assert.deepEqual([call.env.GIT_CONFIG_COUNT, call.env.GIT_CONFIG_KEY_0, call.env.GIT_CONFIG_VALUE_0],
    ['1', 'core.hooksPath', join(t.home, '.local', 'share', 'temper-watch', 'hooks')]);
  assert.ok(existsSync(join(t.state, 'safety-net', 'rules', 'temper', 'rulebook.json')), 'Safety Net config written');
  assert.deepEqual(readdirSync(t.state).filter((name) => !isStateName(name)), [], 'temper uninstall would not know these');
});

test('a shared script is replaced whole, never emptied first', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }], script: { '*': done } });
  assert.equal(await runCycle(t.opts), 'ran');
  const share = join(t.home, '.local', 'share', 'temper-watch');
  const scripts = [join(share, 'bin', 'temper-board'), join(share, 'hooks', 'commit-msg')].map((file) => {
    const held = `${file}.held`;
    linkSync(file, held);
    return { file, held, first: readFileSync(file, 'utf8') };
  });
  // Another plugin folder, so the second session writes other text than the first.
  const { pluginDir } = pluginOf(t, readVersion(ROOT));
  assert.equal(await runCycle({ ...t.opts, pluginDir }), 'ran');
  assert.equal(t.calls().length, 2);
  for (const { file, held, first } of scripts) {
    assert.equal(readFileSync(held, 'utf8'), first);
    assert.ok(readFileSync(file, 'utf8').includes(pluginDir), file);
    assert.notEqual(statSync(file).ino, statSync(held).ino, file);
  }
});

test('the shared git config is replaced whole, never emptied first', async () => {
  const t = await setup({ cards: [{ key: 'a', type: 'story' }, { key: 'b', type: 'story' }], script: { '*': done } });
  const signAs = (name) => writeFileSync(join(t.home, '.gitconfig'), `[user]\n\tname = ${name}\n`);
  signAs('First Name');
  assert.equal(await runCycle(t.opts), 'ran');
  const file = join(t.state, 'card.gitconfig');
  const held = `${file}.held`;
  linkSync(file, held);
  signAs('Second Name');
  assert.equal(await runCycle(t.opts), 'ran');
  assert.equal(readFileSync(held, 'utf8'), '[user]\n\tname = "First Name"\n');
  assert.equal(readFileSync(file, 'utf8'), '[user]\n\tname = "Second Name"\n');
  assert.notEqual(statSync(file).ino, statSync(held).ino);
});

test('with no plugin dir given, the card session gets the package that runs the watcher', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  const { pluginDir, ...opts } = t.opts;
  assert.equal(await runCycle(opts), 'ran');
  const { argv } = t.calls()[0];
  assert.equal(argv[argv.indexOf('--plugin-dir') + 1], pluginDir);
  assert.equal(pluginDir, ROOT);
});

test('the card session gets no GitHub token and a git config with only the user\'s identity', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: { '*': done } });
  writeFileSync(join(t.home, '.gitconfig'),
    '[user]\n\tname = Real \\"Name\\"\n\temail = real@example.com\n[credential]\n\thelper = !gh auth git-credential\n');
  const env = { ...t.env, GH_TOKEN: 'gh-secret', GITHUB_TOKEN: 'gh-secret', GH_ENTERPRISE_TOKEN: 'gh-secret',
    GH_HOST: 'github.com' };
  assert.equal(await runCycle({ ...t.opts, env }), 'ran');
  const [call] = t.calls();
  for (const name of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GH_HOST']) {
    assert.equal(call.env[name], undefined, name);
  }
  assert.equal(call.env.GIT_CONFIG_NOSYSTEM, '1');
  const config = call.env.GIT_CONFIG_GLOBAL;
  assert.ok(config.startsWith(t.state), config);
  const text = readFileSync(config, 'utf8');
  assert.doesNotMatch(text, /credential/i);
  const get = (key) => git(['-C', t.base, 'config', '--file', config, '--get', key]);
  assert.equal(get('user.name'), 'Real "Name"');
  assert.equal(get('user.email'), 'real@example.com');
});

test('no bot key or the bot password appears in events.log, the settings files or the fake board\'s request bodies',
  async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: `build: task 1/1 — echoed ${BOT_PASSWORD} and ${TOKEN} by mistake` }, { exit: 2 }] },
  });
  assert.equal(await runCycle(t.opts), 'ran');
  assert.match(t.events(), /echoed \*\*\* and \*\*\* by mistake/);
  // The user's key is still redacted, though nothing the watcher starts is given it.
  const secrets = [BOT_PASSWORD, TOKEN, ...botKeys()];
  assert.ok(secrets.length > 1, 'the watcher used a key');
  for (const secret of secrets) {
    assert.ok(!t.events().includes(secret));
    for (const f of readdirSync(join(t.state, 'cards'))) {
      assert.ok(!readFileSync(join(t.state, 'cards', f), 'utf8').includes(secret), f);
    }
    assert.ok(!readFileSync(join(t.state, 'status.json'), 'utf8').includes(secret));
    for (const r of fake.requests.filter((x) => x.path !== '/api/auth/sign-in/email')) {
      assert.ok(!JSON.stringify(r.body ?? '').includes(secret), `${r.method} ${r.path}`);
    }
  }
});
