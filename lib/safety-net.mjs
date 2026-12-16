// CC Safety Net (MIT, kenryu42/cc-safety-net), the card sessions' PreToolUse guard for destructive commands and
// secret reads. Installed once at a pinned version into the watcher's state dir and run with node.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { shellWord } from './settings.mjs';

export const SAFETY_NET_VERSION = '2.9.6';
const PACKAGE = 'cc-safety-net';

const writeJson = (file, value) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

const hardStop = (name, command, match, reason) => ({ name, command, match, reason, intent: 'hard_stop' });

// v2 rules match a subcommand path and whole words, so a rule can't refuse every call of a CLI or part of a URL:
// the cloud CLIs and curl to Kaneo stay in temper's own guard.
const RULEBOOK = {
  rulebook_version: 2,
  name: 'temper',
  version: '1.0.0',
  description: 'temper card sessions: the watcher pushes, and each card keeps its own compose project.',
  allowed_commands: ['git', 'docker'],
  rules: [
    hardStop('no-push', 'git', { command_path: ['push'] }, 'Cards never push: the watcher pushes the gated tip.'),
    hardStop('no-send-pack', 'git', { command_path: ['send-pack'] },
      'Cards never push: the watcher pushes the gated tip.'),
    hardStop('no-compose-project', 'docker', { command_path: ['compose'], any_args: ['-p', '--project-name'] },
      'COMPOSE_PROJECT_NAME is set per card; another project name reaches other stacks.'),
  ],
};

// <dir>/policy.json, <dir>/rules/rule.json and the temper rulebook. dir is CC_SAFETY_NET_HOME.
export function writeSafetyNetConfig({ dir, keyFile }) {
  writeJson(path.join(dir, 'policy.json'), {
    version: 1,
    workflow: { worktree_mode: true },
    secret_protection: { deny_paths: [keyFile, dir] },
  });
  writeJson(path.join(dir, 'rules', 'rule.json'),
    { version: 1, rules: ['temper'], overrides: {}, transparent_wrappers: [] });
  writeJson(path.join(dir, 'rules', 'temper', 'rulebook.json'), RULEBOOK);
}

export function safetyNetHook({ dir, nodePath = process.execPath, pkgDir }) {
  const script = path.join(pkgDir, 'node_modules', PACKAGE, 'dist', 'bin', 'cc-safety-net.js');
  const env = `CC_SAFETY_NET_HOME=${shellWord(dir)} CC_SAFETY_NET_LEVEL=strict CC_SAFETY_NET_WORKTREE=1 `
    + 'CC_SAFETY_NET_NO_UPDATE_CHECK=1';
  return {
    type: 'command',
    command: `${env} ${shellWord(nodePath)} ${shellWord(script)} hook --coding-cli`,
    onFailure: 'block',
  };
}

const installedVersion = (pkg) => {
  try {
    return JSON.parse(readFileSync(path.join(pkg, 'node_modules', PACKAGE, 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
};

// Installs the pinned Safety Net into <stateDir>/safety-net/pkg unless it is already there; returns that folder.
export function ensureSafetyNet({ stateDir, npm = 'npm' }) {
  const pkg = path.join(stateDir, 'safety-net', 'pkg');
  if (installedVersion(pkg) === SAFETY_NET_VERSION) return pkg;
  mkdirSync(pkg, { recursive: true });
  try {
    execFileSync(npm, ['install', '--prefix', pkg, '--no-save', '--no-audit', '--no-fund',
      `${PACKAGE}@${SAFETY_NET_VERSION}`], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (err) {
    throw new Error(`installing ${PACKAGE}@${SAFETY_NET_VERSION} failed: ${String(err.stderr ?? err.message).trim()}`);
  }
  const got = installedVersion(pkg);
  if (got !== SAFETY_NET_VERSION) {
    throw new Error(`installing ${PACKAGE}@${SAFETY_NET_VERSION} left version ${got ?? 'none'} in ${pkg}`);
  }
  return pkg;
}
