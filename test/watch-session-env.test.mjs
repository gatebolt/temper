import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, linkSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isStateName } from '../lib/paths.ts';
import { readVersion } from '../lib/version.ts';
import { DONE, FAILS, GOOD_WORK, report, SKILLS, teamScript } from './helpers/build-rig.mjs';
import {
  BOT_PASSWORD, ROOT, TOKEN, buildNextCard, fake, git, keepKeys, pluginOf, sessionIdOf, setup, story, uploadedText, whileARoleWorks,
} from './helpers/watch-setup.mjs';

test('a role gets its settings, wrappers and env, and never the Kaneo token', async () => {
  const t = await setup({ cards: [story()] });
  await whileARoleWorks(t, {}, (call) => {
    const cards = join(t.state, 'cards');
    const wrappers = join(t.home, '.local', 'share', 'temper-watch', 'bin');
    assert.equal(call.env.PATH, `${wrappers}:${t.env.PATH}`);
    for (const name of ['temper-board', 'temper-gates']) {
      assert.equal(readFileSync(join(wrappers, name), 'utf8'),
        `#!/bin/sh\nexec "${process.execPath}" "${join(ROOT, 'bin', name)}" "$@"\n`);
    }
    assert.equal(existsSync(join(wrappers, 'gh')), false, 'no gh shim: the watcher\'s cards use GitHub\'s gh');
    assert.ok(!wrappers.startsWith(t.state), 'Safety Net denies the state dir to roles');
    const settingsPath = join(cards, `${sessionIdOf(call)}.settings.json`);
    assert.deepEqual(call.argv, ['-p', call.argv[1], '--session-id', call.env.TEMPER_SESSION_ID,
      '--settings', settingsPath,
      '--setting-sources', 'user', '--strict-mcp-config', '--permission-mode', 'bypassPermissions',
      '--output-format', 'stream-json', '--verbose', '--plugin-dir', ROOT, '--model', 'opus']);
    assert.equal(call.env.CLAUDE_ENV_FILE, join(cards, `${sessionIdOf(call)}.settings.env.sh`));
    assert.equal(call.env.TEMPER_CARD, 'KAN-1');
    assert.equal(call.env.TEMPER_KANEO_PROJECT, t.tasks.s.projectId);
    assert.equal(call.env.TEMPER_KANEO_TOKEN, undefined);
    assert.equal(call.env.TEMPER_KANEO_URL, undefined);
    assert.ok(!JSON.stringify(call).includes(TOKEN), 'the token reached the role');
    const envFile = readFileSync(call.env.CLAUDE_ENV_FILE, 'utf8');
    assert.match(envFile, /^export COMPOSE_PROJECT_NAME="temper-kan-1-card"$/m);
    assert.ok(!envFile.includes(TOKEN));
    assert.ok(!JSON.stringify(call).includes(BOT_PASSWORD), 'the bot password reached the role');
    const settings = readFileSync(settingsPath, 'utf8');
    assert.ok(!settings.includes(TOKEN));
    assert.ok(!settings.includes(BOT_PASSWORD));
    const parsed = JSON.parse(settings);
    assert.ok(parsed.permissions.deny.includes(`Read(/${t.botFile})`), 'a role may not read the bot file');
    assert.ok(parsed.hooks.PreToolUse[0].hooks[0].command.includes(`CC_SAFETY_NET_HOME="${join(t.state, 'safety-net')}"`));
    assert.equal(parsed.hooks.PreToolUse.length, 3, 'only Safety Net, the guard and the worktree snapshot');
    const context = JSON.parse(readFileSync(join(cards, `${sessionIdOf(call)}.settings.context.json`), 'utf8'));
    assert.deepEqual(context, { clone: realpathSync(t.clone()), projectId: t.tasks.s.projectId, kaneoUrl: fake.url,
      stateDir: t.state, safetyNetDir: join(t.state, 'safety-net'),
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
});

test('a shared script is replaced whole, never emptied first', async () => {
  const t = await setup({ cards: [story({ key: 'a' }), story({ key: 'b' })] });
  await buildNextCard(t.opts);
  const share = join(t.home, '.local', 'share', 'temper-watch');
  const scripts = [join(share, 'bin', 'temper-board'), join(share, 'hooks', 'commit-msg')].map((file) => {
    const held = `${file}.held`;
    linkSync(file, held);
    return { file, held, first: readFileSync(file, 'utf8') };
  });
  // Another plugin folder, so the second role writes other text than the first.
  const { pluginDir } = pluginOf(t, readVersion(ROOT));
  await buildNextCard({ ...t.opts, pluginDir });
  assert.equal(t.calls().length, 2);
  for (const { file, held, first } of scripts) {
    assert.equal(readFileSync(held, 'utf8'), first);
    assert.ok(readFileSync(file, 'utf8').includes(pluginDir), file);
    assert.notEqual(statSync(file).ino, statSync(held).ino, file);
  }
});

test('the shared git config is replaced whole, never emptied first', async () => {
  const t = await setup({ cards: [story({ key: 'a' }), story({ key: 'b' })] });
  const signAs = (name) => writeFileSync(join(t.home, '.gitconfig'), `[user]\n\tname = ${name}\n`);
  signAs('First Name');
  await buildNextCard(t.opts);
  const file = join(t.state, 'card.gitconfig');
  const held = `${file}.held`;
  linkSync(file, held);
  signAs('Second Name');
  await buildNextCard(t.opts);
  assert.equal(readFileSync(held, 'utf8'), '[user]\n\tname = "First Name"\n');
  assert.equal(readFileSync(file, 'utf8'), '[user]\n\tname = "Second Name"\n');
  assert.notEqual(statSync(file).ino, statSync(held).ino);
});

test('with no plugin dir given, a role gets the package that runs the watcher', async () => {
  const t = await setup({ cards: [story()] });
  const { pluginDir, ...opts } = t.opts;
  await buildNextCard(opts);
  const { argv } = t.calls()[0];
  assert.equal(argv[argv.indexOf('--plugin-dir') + 1], pluginDir);
  assert.equal(pluginDir, ROOT);
});

test('a role gets no GitHub token and a git config with only the user\'s identity', async () => {
  const t = await setup({ cards: [story()] });
  writeFileSync(join(t.home, '.gitconfig'),
    '[user]\n\tname = Real \\"Name\\"\n\temail = real@example.com\n[credential]\n\thelper = !gh auth git-credential\n');
  const env = { ...t.env, GH_TOKEN: 'gh-secret', GITHUB_TOKEN: 'gh-secret', GH_ENTERPRISE_TOKEN: 'gh-secret',
    GH_HOST: 'github.com' };
  await whileARoleWorks(t, { opts: { ...t.opts, env } }, (call) => {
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
});

const GITHUB_TOKEN = 'ghp_FROM-ENV-444';
const textsIn = (folder) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name)).map((file) => [file, readFileSync(file, 'utf8')]);

test('no bot key, bot password or GitHub token appears in events.log, the settings files, the ticket, its files or any request body',
  async () => {
  const t = await setup({ cards: [story()] });
  const made = keepKeys();
  const settingsWhileAtWork = join(t.base, 'settings-while-at-work');
  const work = {
    'architect card': [...SKILLS, ...GOOD_WORK['architect card'].slice(0, -1),
      report(0, ['Designed the CSV export', `Echoed ${BOT_PASSWORD}, ${TOKEN} and ${GITHUB_TOKEN} by mistake`]), DONE],
    'tech-lead card': [{ sh: `cp -R "$(dirname "$CLAUDE_ENV_FILE")" '${settingsWhileAtWork}'` },
      { sh: 'cat "$TEMPER_KANEO_KEY_FILE"; cat "$TEMPER_KANEO_KEY_FILE" >&2' }, FAILS],
  };
  writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));
  await buildNextCard({ ...t.opts, env: { ...t.env, GITHUB_TOKEN } });
  assert.match(t.comment('s', 'REPORTS'), /summary: Echoed \*\*\*, \*\*\* and \*\*\* by mistake/);
  assert.match(t.needsYou('s')[0], /key=\*\*\*/);
  assert.match(t.events(), /the Tech lead: stopped before it was done/);
  assert.ok(textsIn(settingsWhileAtWork).some(([file]) => file.endsWith('.settings.json')));

  // The kept transcripts stay on the VM as they are.
  const inState = textsIn(t.state).filter(([file]) => !file.startsWith(join(t.state, 'transcripts')));
  assert.ok(inState.some(([file]) => file.endsWith('events.log')) && inState.some(([file]) => file.endsWith('status.json')));
  const sent = fake.requests.filter((r) => r.path !== '/api/auth/sign-in/email')
    .map((r) => [`${r.method} ${r.path}`, JSON.stringify(r.body ?? '')]);
  const uploads = fake.state.uploads.map((upload) => [upload.filename, uploadedText(upload)]);
  const pullRequests = ['the pull requests', JSON.stringify(t.ghState().prs)];
  assert.ok(uploads.some(([, text]) => text.includes('key=[redacted]')), 'the role read its key into its transcript');
  // The user's key is still redacted, though nothing the watcher starts is given it.
  const secrets = [BOT_PASSWORD, TOKEN, GITHUB_TOKEN, ...made.map(({ key }) => key)];
  assert.equal(made.length, 3, 'one key for the watcher and one for each role');
  for (const secret of secrets) {
    for (const [where, text] of [...textsIn(settingsWhileAtWork), ...inState, ...sent, ...uploads, pullRequests]) {
      assert.ok(!text.includes(secret), `${secret} in ${where}`);
    }
  }
});
