import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cardHookEnv, writeCardHooks } from '../card-hooks.ts';
import { composeProjectFor } from '../docker-cleanup.ts';
import { botFilePath, keyFilePath } from '../keyfile.ts';
import { hooksDir, mirrorsDir, trashDir, wrapperDir } from '../paths.ts';
import { globalGitConfig, withoutSecrets } from '../safe-git.ts';
import { writeSessionSettings } from '../settings.ts';
import { nodeCommand } from '../shell-words.ts';
import type { CycleOptions, Options } from './types.ts';

type SettingsChoices = Parameters<typeof writeSessionSettings>[0];

export type Spawn = { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv };
type SessionToSpawn = Pick<SettingsChoices, 'clone' | 'projectId' | 'boardAccess' | 'snapshots'> & {
  prompt: string;
  ticket: string;
  sessionId: string;
  cwd: string;
  settingsFile: string;
  // The folder Safety Net is installed in.
  safetyNetDir: string;
  // The session's own key, not the user's.
  keyFile: string;
};

// Wrappers call the watcher's Node by absolute path: a version manager's per-shell dir can disappear.
function writeWrappers(o: Options) {
  const dir = wrapperDir(o.home);
  mkdirSync(dir, { recursive: true });
  for (const name of ['temper-board', 'temper-gates', 'temper-review-plan']) {
    const file = path.join(dir, name);
    writeFileSync(file, `#!/bin/sh\nexec ${nodeCommand(path.join(o.pluginDir, 'bin', name))} "$@"\n`);
    chmodSync(file, 0o755);
  }
  return dir;
}

// git runs these as the session's children, with TEMPER_CARD and TEMPER_SESSION_ID in their env.
const writeHooks = (o: Options) =>
  writeCardHooks(hooksDir(o.home), { commitMsg: nodeCommand(path.join(o.pluginDir, 'bin', 'temper-commit-msg')) });

// The only global git config of a card's or a role's session: the user's identity, and no credential helper that would
// hand it the watcher's GitHub token.
function writeSessionGitConfig(o: Options) {
  const get = (key: string) => globalGitConfig(key, o.env);
  const quote = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const lines = ['name', 'email']
    .map((k) => [k, get(`user.${k}`)])
    .filter(([, v]) => v)
    .map(([k, v]) => `\t${k} = ${quote(v)}\n`);
  const file = path.join(o.paths.state, 'card.gitconfig');
  mkdirSync(o.paths.state, { recursive: true });
  writeFileSync(file, lines.length ? `[user]\n${lines.join('')}` : '');
  return file;
}

// Only the user's settings and the generated ones: a project's .claude/settings.json or .mcp.json, which a landed card
// could have changed, would run its hooks and servers.
const claudeArgs = (prompt: string, sessionId: string, settingsPath: string) => [
  '-p',
  prompt,
  '--session-id',
  sessionId,
  '--settings',
  settingsPath,
  '--setting-sources',
  'user',
  '--strict-mcp-config',
  '--permission-mode',
  'bypassPermissions',
  '--output-format',
  'stream-json',
  '--verbose',
];

const writeSettings = (o: Options, session: SessionToSpawn) =>
  writeSessionSettings({
    out: session.settingsFile,
    clone: session.clone,
    projectId: session.projectId,
    boardAccess: session.boardAccess,
    snapshots: session.snapshots,
    kaneoUrl: o.kaneo.url,
    composeProject: composeProjectFor(session.ticket, 'card'),
    stateDir: o.paths.state,
    mirrorsDir: mirrorsDir(o.home),
    trashDir: trashDir(o.home),
    protectedDirs: [wrapperDir(o.home), hooksDir(o.home)],
    safetyNet: { dir: o.paths.safetyNet, pkgDir: session.safetyNetDir },
    keyFile: keyFilePath(o.home),
    botFile: botFilePath(o.home),
  });

// Writes the files the session needs, and says how to start it.
export function sessionSpawn(o: CycleOptions, session: SessionToSpawn): Spawn {
  const { settingsPath, envFile } = writeSettings(o, session);
  const wrappers = writeWrappers(o);
  // No Kaneo key in the session's environment, where /proc/<pid>/environ would show it: temper-board reads the
  // session's own key file.
  return {
    command: o.claude,
    args: [...claudeArgs(session.prompt, session.sessionId, settingsPath), '--plugin-dir', o.pluginDir],
    cwd: session.cwd,
    env: {
      ...withoutSecrets(o.env),
      PATH: `${wrappers}:${o.env.PATH ?? ''}`,
      TEMPER_KANEO_PROJECT: session.projectId,
      TEMPER_CARD: session.ticket,
      CLAUDE_ENV_FILE: envFile,
      GIT_CONFIG_GLOBAL: writeSessionGitConfig(o),
      GIT_CONFIG_NOSYSTEM: '1',
      ...cardHookEnv(writeHooks(o)),
      TEMPER_KANEO_KEY_FILE: session.keyFile,
      TEMPER_SESSION_ID: session.sessionId,
    },
  };
}
