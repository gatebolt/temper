// Never holds the Kaneo token.
import path from 'node:path';
import { SECRET_DIRS, SECRET_PATHS } from './guard.mjs';

const BASH_DENIES = [
  'Bash(git push *)', 'Bash(git -C * push *)', 'Bash(git remote add *)', 'Bash(git remote set-url *)',
  'Bash(gh pr *)', 'Bash(gh api *)', 'Bash(gh repo create *)', 'Bash(gh repo delete *)',
  'Bash(temper-repo *)', 'Bash(temper-loop *)', 'Bash(temper-settings *)', 'Bash(temper-preflight *)',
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
  `if (eval 'temper-board() { :; }') 2>/dev/null; then eval 'temper-board() { TEMPER_KANEO_TOKEN="\${__temper_kaneo_token:-}" command temper-board "$@"; }'; fi`,
];

// Run by Claude Code before each Bash command of a card session.
export function envFileText({ composeProject } = {}) {
  return [...(composeProject ? [`export COMPOSE_PROJECT_NAME=${shellWord(composeProject)}`] : []), ...CARD_TOKEN_LINES].join('\n') + '\n';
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
      PreToolUse: [{ matcher: HOOK_MATCHER, hooks: [{ type: 'command', command: `${nodeCommand(guardScript, nodePath)} --context ${shellWord(contextFile)}` }] }],
    },
  };
}
