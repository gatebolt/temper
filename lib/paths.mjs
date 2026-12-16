// Where the watcher keeps its state and its clones, under the user's home.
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

// owner/repo as GitHub allows it: a project's GitHub: line is the user's text, so `..` or a slash too many is
// refused before it becomes a path.
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function cloneDir(home, repo) {
  const parts = String(repo).split('/');
  if (!REPO.test(repo) || parts.some((p) => p === '.' || p === '..')) throw new Error(`${repo} is not owner/repo`);
  return path.join(shareDir(home), 'repos', ...parts);
}
