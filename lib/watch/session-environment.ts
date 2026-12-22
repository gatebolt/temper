import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { writeCardHooks } from '../card-hooks.ts';
import { hooksDir, wrapperDir } from '../paths.ts';
import { globalGitConfig } from '../safe-git.ts';
import { nodeCommand } from '../shell-words.ts';
import type { Options } from './types.ts';

// Wrappers call the watcher's Node by absolute path: a version manager's per-shell dir can disappear.
export function writeWrappers(o: Options) {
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
export const writeHooks = (o: Options) =>
  writeCardHooks(hooksDir(o.home), { commitMsg: nodeCommand(path.join(o.pluginDir, 'bin', 'temper-commit-msg')) });

// The card session's only global git config: the user's identity, and no credential helper that would hand it the
// watcher's GitHub token.
export function writeCardGitConfig(o: Options) {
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
export const claudeArgs = (prompt: string, sessionId: string, settingsPath: string) => [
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
