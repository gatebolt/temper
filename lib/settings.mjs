// Never holds the Kaneo token.
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eventLogPath } from './events.mjs';
import { SECRET_DIRS, SECRET_PATHS } from './guard.mjs';

const GUARD_BIN = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..', 'bin', 'temper-guard');

const BASH_DENIES = [
  'Bash(git push *)', 'Bash(git -C * push *)', 'Bash(git remote add *)', 'Bash(git remote set-url *)',
  'Bash(gh pr *)', 'Bash(gh api *)', 'Bash(gh repo create *)', 'Bash(gh repo delete *)',
  'Bash(temper-repo *)', 'Bash(temper-loop *)', 'Bash(temper-preflight *)',
];

export const HOOK_MATCHER = 'Bash|Read|Write|Edit|MultiEdit|NotebookEdit';

export const shellWord = (s) => `"${String(s).replace(/[\\"$`]/g, '\\$&')}"`;

// How temper starts one of its own scripts: the Node it is running on, by absolute path, never a `node`
// or `#!/usr/bin/env node` looked up on PATH, which a version manager (fnm, nvm, volta) may not provide.
export const nodeCommand = (script, nodePath = process.execPath) => `${shellWord(nodePath)} ${shellWord(script)}`;

// Token lives in an unexported shell variable passed only to temper-board by a function; POSIX sh refuses the
// name, so temper-board gets none there.
const CARD_TOKEN_LINES = [
  'if [ -n "${TEMPER_KANEO_TOKEN:-}" ]; then __temper_kaneo_token=$TEMPER_KANEO_TOKEN; fi',
  'unset TEMPER_KANEO_TOKEN',
  // Tried in a subshell first: a POSIX sh refusing the name inside eval exits the whole shell.
  `if (eval 'temper-board() { :; }') 2>/dev/null; then eval 'temper-board() { `
    + `TEMPER_KANEO_TOKEN="\${__temper_kaneo_token:-}" command temper-board "$@"; }'; fi`,
];

// Run by Claude Code before each Bash command of a card session.
export function envFileText({ composeProject } = {}) {
  const compose = composeProject ? [`export COMPOSE_PROJECT_NAME=${shellWord(composeProject)}`] : [];
  return [...compose, ...CARD_TOKEN_LINES].join('\n') + '\n';
}

export function buildSettings({ loopFolder, guardScript, contextFile, nodePath = process.execPath }) {
  const readRules = [
    ...SECRET_PATHS.map((s) => `Read(~/${s}${SECRET_DIRS.includes(s) ? '/**' : ''})`),
    `Read(/${path.join(loopFolder, '.env')})`,
  ];
  return {
    // NODE_USE_ENV_PROXY so temper-board reaches Kaneo through a proxy.
    env: { NODE_USE_ENV_PROXY: '1' },
    permissions: { deny: [...BASH_DENIES, ...readRules] },
    hooks: {
      PreToolUse: [{
        matcher: HOOK_MATCHER,
        hooks: [{
          type: 'command',
          command: `${nodeCommand(guardScript, nodePath)} --context ${shellWord(contextFile)}`,
        }],
      }],
    },
  };
}

// A session's settings file at `out`, with its .context.json and .env.sh beside it. Also makes the cards'
// worktrees folder and the event log's folder.
export function writeSessionSettings({
  out, loopFolder: givenLoop, originPath: givenOrigin, projectId, kaneoUrl, composeProject, home = os.homedir(),
}) {
  if (!URL.canParse(kaneoUrl)) throw new Error('the Kaneo URL is not a URL');
  const loopFolder = realpathSync(givenLoop);
  const originPath = realpathSync(givenOrigin);
  // The cards' worktrees folder, made only when missing: once there, it is the cards' own to write.
  const worktrees = path.join(loopFolder, '.claude', 'worktrees');
  try { lstatSync(worktrees); } catch { mkdirSync(worktrees, { recursive: true }); }
  const settingsPath = path.resolve(out);
  const dir = path.dirname(settingsPath);
  const stem = path.basename(settingsPath, '.json');
  mkdirSync(dir, { recursive: true });
  const contextFile = path.join(dir, `${stem}.context.json`);
  writeFileSync(contextFile, `${JSON.stringify({ loopFolder, originPath, projectId, kaneoUrl }, null, 2)}\n`);
  mkdirSync(path.dirname(eventLogPath(projectId, home)), { recursive: true });
  const settings = buildSettings({ loopFolder, guardScript: GUARD_BIN, contextFile });
  writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
  const envFile = path.join(dir, `${stem}.env.sh`);
  writeFileSync(envFile, envFileText({ composeProject }));
  return { settingsPath, envFile, contextFile };
}
