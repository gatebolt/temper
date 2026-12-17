// The git hooks a card session's commits run. git takes them from core.hooksPath set at command scope, which beats
// a repo's own core.hooksPath (husky, lefthook), so each hook here also runs the repo's own hook of the same name:
// from the repo's core.hooksPath if it sets one, else from its hooks folder.
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { shellWord } from './shell-words.ts';

export const HOOK_NAMES = [
  'applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit', 'prepare-commit-msg',
  'commit-msg', 'post-commit', 'pre-rebase', 'post-checkout', 'post-merge', 'pre-push', 'pre-receive', 'update',
  'proc-receive', 'post-receive', 'post-update', 'reference-transaction', 'push-to-checkout', 'pre-auto-gc',
  'post-rewrite', 'sendemail-validate', 'fsmonitor-watchman', 'p4-changelist', 'p4-prepare-changelist',
  'p4-post-changelist', 'p4-pre-submit', 'post-index-change',
];

// The repo's own hooks folder is asked of git with the command-scope config left out; it is never this folder, so
// a repo pointing its hooksPath here can't loop.
function forward(name: string, dir: string) {
  return [
    'own=$(unset GIT_CONFIG_PARAMETERS; GIT_CONFIG_COUNT=0 git rev-parse --git-path hooks) || exit 1',
    `[ "$(cd "$own" 2>/dev/null && pwd -P)" = ${shellWord(dir)} ] && exit 0`,
    `[ -f "$own/${name}" ] && [ -x "$own/${name}" ] || exit 0`,
    `exec "$own/${name}" "$@"`,
  ];
}

// `commitMsg` is the command that rewrites the message: it runs first, then the repo's own commit-msg checks the
// result. Either refusing refuses the commit.
export function writeCardHooks(dir: string, { commitMsg }: { commitMsg: string }) {
  mkdirSync(dir, { recursive: true });
  const real = realpathSync(dir);
  for (const name of HOOK_NAMES) {
    const own = name === 'commit-msg' ? [`${commitMsg} "$@" || exit $?`] : [];
    const file = path.join(dir, name);
    writeFileSync(file, ['#!/bin/sh', `# temper: ${name} for a card session`, ...own, ...forward(name, real), '']
      .join('\n'));
    chmodSync(file, 0o755);
  }
  return dir;
}

// Set in the session's environment, since a session can write no config file; the guard denies changing them.
export const cardHookEnv = (dir: string) => ({
  GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: dir,
});
