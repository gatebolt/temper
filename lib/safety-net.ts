// CC Safety Net (MIT, kenryu42/cc-safety-net), the card sessions' PreToolUse guard for destructive commands and
// secret reads. Installed once at a pinned version into the watcher's state dir and run with node.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { botFilePath, botTempOf, keyFilePath } from './keyfile.ts';
import { mirrorsDir, statePaths, trashDir } from './paths.ts';
import { shellWord } from './shell-words.ts';

export const SAFETY_NET_VERSION = '2.9.6';
const PACKAGE = 'cc-safety-net';

const writeJson = (file: string, value: unknown) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

const hardStop = (name: string, command: string, match: object, reason: string) => ({ name, command, match, reason, intent: 'hard_stop' });

// v2 rules match a subcommand path and whole words, so a rule can't refuse every call of a CLI or part of a URL.
const RULEBOOK = {
  rulebook_version: 2,
  name: 'temper',
  version: '1.0.0',
  description: 'temper card sessions: the watcher pushes, and each card keeps its own compose project.',
  allowed_commands: ['git', 'docker'],
  // Global options whose value is a separate word, so `git -C . push` still matches the path ['push'].
  options_with_values: {
    git: ['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--exec-path'],
    docker: ['-H', '--host', '-c', '--context', '--config', '-l', '--log-level'],
  },
  rules: [
    hardStop('no-push', 'git', { command_path: ['push'] }, 'Cards never push: the watcher pushes the gated tip.'),
    hardStop('no-send-pack', 'git', { command_path: ['send-pack'] },
      'Cards never push: the watcher pushes the gated tip.'),
    hardStop('no-http-push', 'git', { command_path: ['http-push'] },
      'Cards never push: the watcher pushes the gated tip.'),
    hardStop('no-compose-project', 'docker', { command_path: ['compose'], any_args: ['-p', '--project-name'] },
      'COMPOSE_PROJECT_NAME is set per card; another project name reaches other stacks.'),
  ],
};

// Credential folders Safety Net's built-in rules cover only in part (e.g. ~/.kube/config, not ~/.kube).
export const HOME_SECRET_DIRS = ['.gnupg', '.azure', '.kube', '.config/gh'];

// <dir>/policy.json, <dir>/rules/rule.json and the temper rulebook. dir is CC_SAFETY_NET_HOME. The key file, the bot login file,
// the watcher's state dir (card settings, prs.json, Safety Net's own config), its mirrors (which its GitHub git
// runs in), prune's trash folder (which mirrors are put back from) and the home secret folders are neither read nor
// written by a card.
export function writeSafetyNetConfig({ dir, keyFile, botFile, stateDir, mirrorsDir, trashDir, home = os.homedir() }: {
  dir: string; keyFile: string; botFile?: string; stateDir: string; mirrorsDir: string; trashDir?: string; home?: string;
}) {
  const denied = [keyFile, ...(botFile ? [botFile, botTempOf(botFile)] : []), dir, stateDir, mirrorsDir, ...(trashDir ? [trashDir] : []),
    ...HOME_SECRET_DIRS.map((d) => path.join(home, d))];
  writeJson(path.join(dir, 'policy.json'), {
    version: 1,
    workflow: { worktree_mode: true },
    secret_protection: { deny_paths: denied },
  });
  writeJson(path.join(dir, 'rules', 'rule.json'),
    { version: 1, rules: ['temper'], overrides: {}, transparent_wrappers: [] });
  writeJson(path.join(dir, 'rules', 'temper', 'rulebook.json'), RULEBOOK);
}

export function safetyNetHook({ dir, nodePath = process.execPath, pkgDir }: { dir: string; nodePath?: string; pkgDir: string }) {
  const script = path.join(pkgDir, 'node_modules', PACKAGE, 'dist', 'bin', 'cc-safety-net.js');
  // TIGHTEN_ONLY: a .cc-safety-net/ folder in the card's repo may add rules but never drop ours.
  const env = `CC_SAFETY_NET_HOME=${shellWord(dir)} CC_SAFETY_NET_LEVEL=strict CC_SAFETY_NET_WORKTREE=1 `
    + 'CC_SAFETY_NET_PROJECT_TIGHTEN_ONLY=1 CC_SAFETY_NET_NO_UPDATE_CHECK=1';
  return {
    type: 'command',
    command: `${env} ${shellWord(nodePath)} ${shellWord(script)} hook --coding-cli`,
    onFailure: 'block',
  };
}

const installedVersion = (pkg: string) => {
  try {
    return JSON.parse(readFileSync(path.join(pkg, 'node_modules', PACKAGE, 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
};

// Installs the pinned Safety Net into <stateDir>/safety-net/pkg unless it is already there; returns that folder.
export function ensureSafetyNet({ stateDir, npm = 'npm' }: { stateDir: string; npm?: string }) {
  const pkg = path.join(stateDir, 'safety-net', 'pkg');
  if (installedVersion(pkg) === SAFETY_NET_VERSION) return pkg;
  mkdirSync(pkg, { recursive: true });
  try {
    execFileSync(npm, ['install', '--prefix', pkg, '--no-save', '--no-audit', '--no-fund',
      `${PACKAGE}@${SAFETY_NET_VERSION}`], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (err) {
    throw new Error(`installing ${PACKAGE}@${SAFETY_NET_VERSION} failed: ${String((err as { stderr?: unknown }).stderr ?? (err as Error).message).trim()}`);
  }
  const got = installedVersion(pkg);
  if (got !== SAFETY_NET_VERSION) {
    throw new Error(`installing ${PACKAGE}@${SAFETY_NET_VERSION} left version ${got ?? 'none'} in ${pkg}`);
  }
  return pkg;
}

// Installs it if need be and writes temper's rules for it; returns the folder it is installed in.
export function readySafetyNet({ home, npm }: { home: string; npm?: string }): string {
  const { state, safetyNet } = statePaths(home);
  const pkgDir = ensureSafetyNet({ stateDir: state, npm });
  writeSafetyNetConfig({
    dir: safetyNet, keyFile: keyFilePath(home), botFile: botFilePath(home), stateDir: state, mirrorsDir: mirrorsDir(home),
    trashDir: trashDir(home), home,
  });
  return pkgDir;
}
