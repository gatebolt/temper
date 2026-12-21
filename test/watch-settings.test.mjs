import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isStateName } from '../lib/paths.ts';
import { runCycle, runWatcher } from '../lib/watch.ts';
import { quietMinutesOf, readWatchSettings, teamSettingsOf } from '../lib/watch/settings.ts';
import { tempDir } from './helpers/temp-dir.ts';
import { ROOT, TOKEN, BOT_PASSWORD, git, setup, done, botKeys, fake, team, settle, leads } from './helpers/watch-setup.mjs';
import { waitFor } from './helpers/wait-for.mjs';

test('watch.json: stallMinutes and cardCostLimitUsd are read, null is off, bad values are refused', () => {
  const base = tempDir('temper-watch-settings-');
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  const write = (text) => writeFileSync(join(base, '.config', 'temper', 'watch.json'), text);
  write('{"stallMinutes": 30, "cardCostLimitUsd": 40}');
  const read = readWatchSettings({ home: base });
  assert.equal(read.stallMinutes, 30);
  assert.equal(read.cardCostLimitUsd, 40);
  write('{"stallMinutes": null, "cardCostLimitUsd": null}');
  assert.equal(readWatchSettings({ home: base }).stallMinutes, null);
  assert.equal(readWatchSettings({ home: base }).cardCostLimitUsd, null);
  for (const bad of ['0', '-5', '2.5', '"30"', '1e20']) {
    write(`{"stallMinutes": ${bad}}`);
    assert.throws(() => readWatchSettings({ home: base }), /stallMinutes must be a positive whole number of minutes/, bad);
  }
  for (const bad of ['0', '-1', '"abc"', '1e999']) {
    write(`{"cardCostLimitUsd": ${bad}}`);
    assert.throws(() => readWatchSettings({ home: base }), /cardCostLimitUsd must be a positive number of US dollars/, bad);
  }
});

test('the quiet limit is the stall setting, raised to 15 minutes when lower or off', () => {
  assert.equal(quietMinutesOf(null), 15);
  assert.equal(quietMinutesOf(5), 15);
  assert.equal(quietMinutesOf(30), 30);
  assert.equal(teamSettingsOf({ stallMinutes: 45 }).quietMinutes, 45);
  assert.equal(teamSettingsOf({ stallMinutes: null }).maxLooks, 3);
});

test('a stall setting above 15 minutes is the Flow lead\'s quiet limit', async () => {
  const lead = team()['tech-lead'];
  const t = await setup({ cards: [{ key: 's', type: 'story' }], watch: '{ "stallMinutes": 30 }',
    script: team({ 'tech-lead': [{ advanceClock: 20 * 60_000 }, { sleep: 1500 }, ...lead] }) });
  await settle(t.opts);
  assert.ok(!t.prompts().some((p) => p.startsWith('/temper:role-investigator ')), t.prompts().join('\n'));
  assert.equal(t.ghState().prs.length, 1);
});

test('watch.json: watchdogFrozenMinutes defaults to 15, is read, and a bad value is refused', () => {
  const base = tempDir('temper-watch-settings-');
  assert.equal(readWatchSettings({ home: base }).watchdogFrozenMinutes, 15);
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  const write = (text) => writeFileSync(join(base, '.config', 'temper', 'watch.json'), text);
  write('{"watchdogFrozenMinutes": 5}');
  assert.equal(readWatchSettings({ home: base }).watchdogFrozenMinutes, 5);
  for (const bad of ['0', '-5', '2.5', '"30"', 'null']) {
    write(`{"watchdogFrozenMinutes": ${bad}}`);
    assert.throws(() => readWatchSettings({ home: base }), /watchdogFrozenMinutes must be a positive whole number of minutes/, bad);
  }
});

test('watch.json: the team caps default to 3, are read into the team settings, and a bad value is refused', () => {
  const base = tempDir('temper-watch-settings-');
  const team = (home) => teamSettingsOf(readWatchSettings({ home }));
  assert.deepEqual(team(base), { questionsPerTask: 3, questionsPerCard: 3, quietMinutes: 15, maxLooks: 3 });
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  const write = (text) => writeFileSync(join(base, '.config', 'temper', 'watch.json'), text);
  write('{"questionsPerTask": 2, "questionsPerCard": 5, "maxLooks": 4, "stallMinutes": 20}');
  assert.deepEqual(team(base), { questionsPerTask: 2, questionsPerCard: 5, quietMinutes: 20, maxLooks: 4 });
  for (const key of ['questionsPerTask', 'questionsPerCard', 'maxLooks']) {
    for (const bad of ['0', '-1', '2.5', '"3"', 'null']) {
      write(`{"${key}": ${bad}}`);
      assert.throws(() => readWatchSettings({ home: base }), new RegExp(`${key} must be a positive whole number`), `${key} ${bad}`);
    }
  }
});

test('watch.json: missing gives limits that changing does not carry to the next read', () => {
  const base = tempDir('temper-watch-settings-');
  readWatchSettings({ home: base }).sandboxLimits.cpus = 99;
  assert.equal(readWatchSettings({ home: base }).sandboxLimits.cpus, 4);
});

test('watch.json: missing gives the defaults, bad values a clear error', async () => {
  const base = tempDir('temper-watch-settings-');
  assert.deepEqual(readWatchSettings({ home: base }), { cardCostLimitUsd: null, stallMinutes: null, watchdogFrozenMinutes: 15, uploadLimitBytes: 10 * 1024 * 1024, sandbox: 'off', watch: null,
    autoUpdate: 'on', sandboxLimits: { memory: '8GiB', cpus: 4, disk: '40GiB', processes: 2000 },
    modelTiers: { basic: 'haiku', standard: 'sonnet', strong: 'opus' }, questionsPerTask: 3, questionsPerCard: 3, maxLooks: 3 });
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "cardCostLimitUsd": 3 }');
  assert.deepEqual(readWatchSettings({ home: base }), { cardCostLimitUsd: 3, stallMinutes: null, watchdogFrozenMinutes: 15, uploadLimitBytes: 10 * 1024 * 1024, sandbox: 'off', watch: null,
    autoUpdate: 'on',
    sandboxLimits: { memory: '8GiB', cpus: 4, disk: '40GiB', processes: 2000 },
    modelTiers: { basic: 'haiku', standard: 'sonnet', strong: 'opus' }, questionsPerTask: 3, questionsPerCard: 3, maxLooks: 3 });
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "watch": ["GateBolt/*"] }');
  assert.deepEqual(readWatchSettings({ home: base }).watch, ['GateBolt/*']);
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "watch": [] }');
  assert.throws(() => readWatchSettings({ home: base }), /watch must list at least one entry/);
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ nope');
  assert.throws(() => readWatchSettings({ home: base }), /~\/\.config\/temper\/watch\.json is not valid JSON/);
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "cardCostLimitUsd": -1 }');
  assert.throws(() => readWatchSettings({ home: base }), /cardCostLimitUsd must be a positive number/);
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "uploadLimitBytes": 0 }');
  assert.throws(() => readWatchSettings({ home: base }), /uploadLimitBytes must be a positive number/);
  for (const type of ['off', 'incus']) {
    writeFileSync(join(base, '.config', 'temper', 'watch.json'), `{ "sandbox": "${type}" }`);
    assert.equal(readWatchSettings({ home: base }).sandbox, type);
  }
  for (const bad of ['true', 'false', '"on"', '"yes"', 'null']) {
    writeFileSync(join(base, '.config', 'temper', 'watch.json'), `{ "sandbox": ${bad} }`);
    assert.throws(() => readWatchSettings({ home: base }),
      { message: '~/.config/temper/watch.json: sandbox must be one of "off", "incus"' }, bad);
  }
  for (const notObject of ['[]', '[1]', 'null', '1', '"x"']) {
    writeFileSync(join(base, '.config', 'temper', 'watch.json'), notObject);
    assert.throws(() => readWatchSettings({ home: base }),
      { message: '~/.config/temper/watch.json must hold a JSON object' }, notObject);
  }
});

test('readWatchSettings reads autoUpdate: on unless set off, and takes only on or off', () => {
  const base = tempDir('temper-watch-autoupdate-');
  const file = join(base, '.config', 'temper', 'watch.json');
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  assert.equal(readWatchSettings({ home: base }).autoUpdate, 'on');
  writeFileSync(file, '{}');
  assert.equal(readWatchSettings({ home: base }).autoUpdate, 'on');
  writeFileSync(file, '{"autoUpdate":"off"}');
  assert.equal(readWatchSettings({ home: base }).autoUpdate, 'off');
  for (const bad of ['"yes"', 'true', '1']) {
    writeFileSync(file, `{ "autoUpdate": ${bad} }`);
    assert.throws(() => readWatchSettings({ home: base }),
      { message: '~/.config/temper/watch.json: autoUpdate must be on or off' }, bad);
  }
});

test('readWatchSettings merges sandboxLimits over the defaults, key by key', () => {
  const base = tempDir('temper-watch-limits-');
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  writeFileSync(join(base, '.config', 'temper', 'watch.json'), '{ "sandboxLimits": { "memory": "4GiB", "processes": 500 } }');
  assert.deepEqual(readWatchSettings({ home: base }).sandboxLimits, { memory: '4GiB', cpus: 4, disk: '40GiB', processes: 500 });
});

test('readWatchSettings refuses a bad sandboxLimits value, naming its key', () => {
  const base = tempDir('temper-watch-limits-');
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  for (const [given, key] of [
    ['{"sandboxLimits": {"memory": "lots"}}', 'memory'], ['{"sandboxLimits": {"disk": 40}}', 'disk'],
    ['{"sandboxLimits": {"cpus": 0}}', 'cpus'], ['{"sandboxLimits": {"cpus": 1.5}}', 'cpus'],
    ['{"sandboxLimits": {"processes": "2000"}}', 'processes'], ['{"sandboxLimits": []}', null],
    ['{"sandboxLimits": {"gpus": 1}}', 'gpus'],
  ]) {
    writeFileSync(join(base, '.config', 'temper', 'watch.json'), given);
    const message = key === null ? '~/.config/temper/watch.json: sandboxLimits must be an object'
      : key === 'gpus' ? '~/.config/temper/watch.json: sandboxLimits.gpus isn\'t a limit' : null;
    assert.throws(() => readWatchSettings({ home: base }), (err) => message !== null
      ? err.message === message
      : err.message.startsWith(`~/.config/temper/watch.json: sandboxLimits.${key} must be`), given);
  }
});

test('a role session gets its settings, wrappers and env, and never the Kaneo token', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: team() });
  assert.equal(await runCycle(t.opts), 'ran');
  await waitFor(() => t.calls().length, 'the tech lead');
  const [call] = t.calls();
  const cards = join(t.state, 'cards');
  const wrappers = join(t.home, '.local', 'share', 'temper-watch', 'bin');
  assert.equal(call.env.PATH, `${wrappers}:${t.env.PATH}`);
  assert.equal(readFileSync(join(wrappers, 'temper-board'), 'utf8'),
    `#!/bin/sh\nexec "${process.execPath}" "${join(ROOT, 'bin', 'temper-board')}" "$@"\n`);
  for (const name of ['temper-gates', 'temper-review-plan']) {
    assert.equal(existsSync(join(wrappers, name)), false, `no role uses ${name}`);
  }
  assert.equal(existsSync(join(wrappers, 'gh')), false, 'no gh shim: the watcher\'s cards use GitHub\'s gh');
  assert.ok(!wrappers.startsWith(t.state), 'Safety Net denies the state dir to card sessions');
  const settingsPath = join(cards, 'KAN-1.settings.json');
  const id = call.env.TEMPER_SESSION_ID;
  assert.deepEqual(call.argv, ['-p', `/temper:role-tech-lead KAN-1 task=card round=1 session=${id} base=main`,
    '--model', 'opus', '--session-id', id, '--settings', settingsPath,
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
  const context = JSON.parse(readFileSync(join(cards, 'KAN-1.settings.context.json'), 'utf8'));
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
  await settle(t.opts);
});

test('a role session gets no GitHub token and a git config with only the user\'s identity', async () => {
  const t = await setup({ cards: [{ key: 's', type: 'story' }], script: team() });
  writeFileSync(join(t.home, '.gitconfig'),
    '[user]\n\tname = Real \\"Name\\"\n\temail = real@example.com\n[credential]\n\thelper = !gh auth git-credential\n');
  const env = { ...t.env, GH_TOKEN: 'gh-secret', GITHUB_TOKEN: 'gh-secret', GH_ENTERPRISE_TOKEN: 'gh-secret',
    GH_HOST: 'github.com' };
  const opts = { ...t.opts, env };
  assert.equal(await runCycle(opts), 'ran');
  await waitFor(() => t.calls().length, 'the tech lead');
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
  await settle(opts);
});

test('no bot key or the bot password appears in events.log, the settings files or the fake board\'s request bodies',
  async () => {
  const t = await setup({
    cards: [{ key: 's', type: 'story' }],
    script: { '*': [{ emit: `build: task 1/1 — echoed ${BOT_PASSWORD} and ${TOKEN} by mistake` }, { exit: 2 }] },
  });
  await settle(t.opts);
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

const watchFile = (t, body) => writeFileSync(join(t.home, '.config', 'temper', 'watch.json'), JSON.stringify(body));

const badEntry = (problem) => `watch: bad entry — ${problem}\n`;

test('a watch list keeps the watcher off other boards', async () => {
  const t = await setup({ appIn: 'ws2', cards: [{ key: 'k', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: team(), watch: JSON.stringify({ watch: ['Other/app'] }) });
  t.giveBot('ws2');
  const from = fake.requests.length;
  await settle(t.opts);
  const mine = fake.requests.slice(from);
  assert.deepEqual(leads(t), ['/temper:role-tech-lead APP-1 task=card round=1']);
  assert.equal(await t.column('k'), 'Ready');
  const homeId = fake.state.projects.find((p) => p.slug === 'kan').id;
  assert.ok(mine.some((r) => r.body?.organizationId === 'ws2'), 'ws2 was checked');
  assert.ok(!mine.some((r) => r.body?.organizationId === 'ws1'), 'a rights check for ws1');
  for (const r of mine) {
    assert.ok(!r.path.includes(homeId), `${r.method} ${r.path}`);
    assert.ok(!r.path.includes('workspaceId=ws1') || r.path.startsWith('/api/project'), `${r.method} ${r.path}`);
  }
});

test('no watch key builds every board as today', async () => {
  const t = await setup({ appIn: 'ws2', cards: [{ key: 'k', type: 'story' }], other: [{ key: 'o', type: 'story' }],
    script: team() });
  t.giveBot('ws2');
  await settle(t.opts);
  assert.deepEqual(leads(t).sort(), ['/temper:role-tech-lead APP-1 task=card round=1',
    '/temper:role-tech-lead KAN-1 task=card round=1']);
});

test('a bad entry stops the watcher at start-up', async () => {
  const t = await setup({ cards: [{ key: 'k', type: 'story' }], script: { '*': done },
    watch: JSON.stringify({ watch: ['Home/NOPE', 'Nowhere/*'] }) });
  await assert.rejects(runWatcher(t.opts), { name: 'WatchRefused' });
  assert.ok(t.events().includes(badEntry('Home/NOPE: no board NOPE in Home')), t.events());
  assert.ok(t.events().includes(badEntry("Nowhere/*: the bot hasn't joined a workspace named Nowhere")), t.events());
  assert.match(t.events(), /^watch: refused — the watch list in ~\/\.config\/temper\/watch\.json has 2 bad entries; fix it with temper boards$/m);
  assert.deepEqual(t.calls(), []);
  assert.equal(await t.column('k'), 'Ready');
});

test('an entry that stops matching mid-run stops the watcher, and no other card starts', async () => {
  const t = await setup({ cards: [{ key: 'k', type: 'story' }, { key: 'l', type: 'story' }], script: team(),
    watch: JSON.stringify({ watch: ['Home/kan'] }) });
  assert.equal(await runCycle(t.opts), 'ran');
  await waitFor(() => t.calls().length, 'the tech lead');
  const moved = await t.column('k');
  assert.notEqual(moved, 'Ready');
  fake.state.projects.find((p) => p.slug === 'kan').slug = 'renamed';
  await assert.rejects(runCycle(t.opts), { name: 'WatchRefused' });
  assert.ok(t.events().includes(badEntry('Home/kan: no board kan in Home')), t.events());
  assert.equal(await t.column('k'), moved);
  assert.equal(await t.column('l'), 'Ready');
  assert.equal(t.prompts().length, 1);
});

test('a watch list made malformed mid-run stops the watcher', async () => {
  const t = await setup({ cards: [{ key: 'k', type: 'story' }, { key: 'l', type: 'story' }], script: team(),
    watch: JSON.stringify({ watch: ['Home/kan'] }) });
  assert.equal(await runCycle(t.opts), 'ran');
  await waitFor(() => t.calls().length, 'the tech lead');
  watchFile(t, { watch: [] });
  await assert.rejects(runCycle(t.opts), { name: 'WatchRefused', message: /watch must list at least one entry/ });
  assert.equal(t.prompts().length, 1);
  assert.equal(await t.column('l'), 'Ready');
});

test('watch.json: modelTiers maps each tier to a model, defaults fill the rest, and bad values are refused', () => {
  const base = tempDir('temper-watch-settings-');
  mkdirSync(join(base, '.config', 'temper'), { recursive: true });
  const write = (text) => writeFileSync(join(base, '.config', 'temper', 'watch.json'), text);
  assert.deepEqual(readWatchSettings({ home: base }).modelTiers, { basic: 'haiku', standard: 'sonnet', strong: 'opus' });
  write('{"modelTiers": {"strong": "claude-fable-5-2"}}');
  assert.deepEqual(readWatchSettings({ home: base }).modelTiers, {
    basic: 'haiku', standard: 'sonnet', strong: 'claude-fable-5-2',
  });
  for (const bad of ['""', '3', 'null']) {
    write(`{"modelTiers": {"basic": ${bad}}}`);
    assert.throws(() => readWatchSettings({ home: base }), /modelTiers\.basic must be a model name/, bad);
  }
  write('{"modelTiers": {"huge": "x"}}');
  assert.throws(() => readWatchSettings({ home: base }), /modelTiers\.huge isn't a tier/);
  write('{"modelTiers": "opus"}');
  assert.throws(() => readWatchSettings({ home: base }), /modelTiers must be an object/);
});
