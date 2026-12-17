import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeBin } from './helpers/fake-bin.mjs';
import { SAFETY_NET_VERSION, ensureSafetyNet, safetyNetHook, writeSafetyNetConfig } from '../lib/safety-net.ts';
import { tempDir } from './helpers/temp-dir.ts';

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

test('Safety Net denies the bot login file, and the one it is written to first', async () => {
  const base = tempDir('temper-safety-net-');
  const botFile = join(base, 'home', '.config', 'temper', 'kaneo-bot');
  writeSafetyNetConfig({ dir: join(base, 'sn'), keyFile: join(base, 'k'), botFile, stateDir: join(base, 'state'),
    mirrorsDir: join(base, 'm'), home: join(base, 'home') });
  const denied = readJson(join(base, 'sn', 'policy.json')).secret_protection.deny_paths;
  for (const file of [botFile, `${botFile}.tmp`]) assert.ok(denied.includes(file), file);
});

test('writes policy, rule.json and the temper rulebook', async () => {
  const base = tempDir('temper-safety-net-');
  const dir = join(base, 'state', 'safety-net');
  const keyFile = join(base, 'home', '.config', 'temper', 'kaneo');
  const home = join(base, 'home');
  const mirrorsDir = join(home, '.local', 'share', 'temper-watch', 'mirrors');
  const trashDir = join(home, '.local', 'share', 'temper-watch', 'pruned');
  writeSafetyNetConfig({ dir, keyFile, stateDir: join(base, 'state'), mirrorsDir, trashDir, home });

  const policy = readJson(join(dir, 'policy.json'));
  assert.equal(policy.version, 1);
  assert.deepEqual(policy.secret_protection.deny_paths, [keyFile, dir, join(base, 'state'), mirrorsDir, trashDir,
    ...['.gnupg', '.azure', '.kube', '.config/gh'].map((d) => join(home, d))]);
  assert.equal(policy.workflow.worktree_mode, true);

  assert.deepEqual(readJson(join(dir, 'rules', 'rule.json')),
    { version: 1, rules: ['temper'], overrides: {}, transparent_wrappers: [] });

  const book = readJson(join(dir, 'rules', 'temper', 'rulebook.json'));
  assert.equal(book.rulebook_version, 2);
  assert.equal(book.name, 'temper');
  const rule = (command, path) => book.rules.find((r) => r.command === command
    && JSON.stringify(r.match.command_path) === JSON.stringify(path));
  assert.ok(rule('git', ['push']), 'git push');
  assert.ok(rule('git', ['send-pack']), 'git send-pack');
  assert.ok(rule('git', ['http-push']), 'git http-push');
  // Without these, `git -C . push` reads `.` as the subcommand and slips past ['push'].
  for (const flag of ['-C', '-c', '--git-dir', '--work-tree']) {
    assert.ok(book.options_with_values.git.includes(flag), `git ${flag}`);
  }
  for (const flag of ['-H', '--context']) assert.ok(book.options_with_values.docker.includes(flag), `docker ${flag}`);
  assert.deepEqual(rule('docker', ['compose']).match.any_args, ['-p', '--project-name']);
  for (const r of book.rules) {
    assert.equal(r.intent, 'hard_stop', r.name);
    assert.ok(book.allowed_commands.includes(r.command), `${r.command} is listed in allowed_commands`);
  }
});

test('the hook blocks on failure and pins the version', async () => {
  const base = tempDir('temper-safety-net-');
  const dir = join(base, 'safety-net');
  const pkgDir = join(dir, 'pkg');
  const hook = safetyNetHook({ dir, nodePath: '/opt/node/bin/node', pkgDir });
  assert.equal(SAFETY_NET_VERSION, '2.9.6');
  assert.equal(hook.type, 'command');
  assert.equal(hook.onFailure, 'block');
  assert.ok(hook.command.includes(`CC_SAFETY_NET_HOME="${dir}"`), hook.command);
  assert.ok(hook.command.includes('CC_SAFETY_NET_LEVEL=strict'), hook.command);
  assert.ok(hook.command.includes('CC_SAFETY_NET_WORKTREE=1'), hook.command);
  assert.ok(hook.command.includes('CC_SAFETY_NET_NO_UPDATE_CHECK=1'), hook.command);
  assert.ok(hook.command.includes('CC_SAFETY_NET_PROJECT_TIGHTEN_ONLY=1'), hook.command);
  assert.ok(hook.command.endsWith(`"/opt/node/bin/node" "${join(pkgDir, 'node_modules', 'cc-safety-net', 'dist', 'bin',
    'cc-safety-net.js')}" hook --coding-cli`), hook.command);
});

test('ensureSafetyNet installs once', async () => {
  const base = tempDir('temper-safety-net-');
  const bin = join(base, 'bin');
  const calls = join(bin, 'npm.calls');
  // Writes the package.json an install of the pinned version leaves behind.
  const npm = fakeBin(bin, 'npm', `#!/bin/sh
echo "$@" >> "${calls}"
prefix="$3"
mkdir -p "$prefix/node_modules/cc-safety-net"
printf '{ "version": "2.9.6" }\\n' > "$prefix/node_modules/cc-safety-net/package.json"
`);
  const stateDir = join(base, 'state');
  const pkg = join(stateDir, 'safety-net', 'pkg');
  assert.equal(ensureSafetyNet({ stateDir, npm }), pkg);
  assert.equal(readFileSync(calls, 'utf8'),
    `install --prefix ${pkg} --no-save --no-audit --no-fund cc-safety-net@2.9.6\n`);
  assert.equal(ensureSafetyNet({ stateDir, npm }), pkg);
  assert.equal(readFileSync(calls, 'utf8').trim().split('\n').length, 1, 'the second call runs no npm');
  assert.ok(existsSync(join(pkg, 'node_modules', 'cc-safety-net', 'package.json')));
});
