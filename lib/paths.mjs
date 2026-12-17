import os from 'node:os';
import path from 'node:path';

export function statePaths(home = os.homedir()) {
  const state = path.join(home, '.local', 'state', 'temper-watch');
  return {
    state,
    events: path.join(state, 'events.log'),
    status: path.join(state, 'status.json'),
    prs: path.join(state, 'prs.json'),
    pid: path.join(state, 'watch.pid'),
    cards: path.join(state, 'cards'),
    safetyNet: path.join(state, 'safety-net'),
  };
}

const shareDir = (home) => path.join(home, '.local', 'share', 'temper-watch');

// The card sessions' wrapper scripts: outside the state dir, which Safety Net denies to card sessions.
export const wrapperDir = (home = os.homedir()) => path.join(shareDir(home), 'bin');

// The card sessions' git hooks: beside the wrappers, so also outside the state dir, the clone and the worktrees.
export const hooksDir = (home = os.homedir()) => path.join(shareDir(home), 'hooks');

// owner/repo as GitHub allows it: a project's GitHub: line is the user's text, so `..` or a slash too many is
// refused before it becomes a path.
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function repoParts(repo) {
  const parts = String(repo).split('/');
  if (!REPO.test(repo) || parts.some((p) => p === '.' || p === '..')) throw new Error(`${repo} is not owner/repo`);
  return parts;
}

// The card sessions' clone of a repo: their cwd, and the home of their worktrees.
export const cloneDir = (home, repo) => path.join(shareDir(home), 'repos', ...repoParts(repo));

// The watcher's own bare mirror of each repo, which all its GitHub git runs in: never a card session's cwd, and
// write-protected from card sessions by the guard and Safety Net.
export const mirrorsDir = (home = os.homedir()) => path.join(shareDir(home), 'mirrors');

export function mirrorDir(home, repo) {
  const [owner, name] = repoParts(repo);
  return path.join(mirrorsDir(home), owner, `${name}.git`);
}
