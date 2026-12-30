import os from 'node:os';
import path from 'node:path';

export function statePaths(home = os.homedir()) {
  const state = path.join(home, '.local', 'state', 'temper-watch');
  return {
    state,
    events: path.join(state, 'events.log'),
    sessions: path.join(state, 'sessions.jsonl'),
    stopSteps: path.join(state, 'stop-steps.jsonl'),
    status: path.join(state, 'status.json'),
    pause: path.join(state, 'pause.json'),
    prs: path.join(state, 'prs.json'),
    toClean: path.join(state, 'to-clean.json'),
    pid: path.join(state, 'watch.pid'),
    cards: path.join(state, 'cards'),
    safetyNet: path.join(state, 'safety-net'),
    land: path.join(state, 'land'),
    upkeep: path.join(state, 'upkeep'),
    autoUpdate: path.join(state, 'auto-update.json'),
  };
}

const STATE_FILES =
  /^((events|card)\.(log|gitconfig)|(sessions|stop-steps)\.jsonl|(status|pause|prs|to-clean|command|install-unfinished|auto-update)\.json|(watch|command)\.pid|temper-incomplete)(\.takeover|\.corrupt)?(\.\d+)?(\.tmp)?$/;
const STATE_FOLDERS = /^(boards|cards|keys|land|safety-net|transcripts|upkeep)$/;
export const isStateName = (name: string) => STATE_FILES.test(name) || STATE_FOLDERS.test(name);

export const shareDir = (home: string) => path.join(home, '.local', 'share', 'temper-watch');

// The card sessions' wrapper scripts: outside the state dir, which Safety Net denies to card sessions.
export const wrapperDir = (home: string = os.homedir()) => path.join(shareDir(home), 'bin');

// The card sessions' git hooks: beside the wrappers, so also outside the state dir, the clone and the worktrees.
export const hooksDir = (home = os.homedir()) => path.join(shareDir(home), 'hooks');

// owner/repo as GitHub allows it: a project's GitHub: line is the user's text, so `..` or a slash too many is
// refused before it becomes a path.
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export const isRepo = (repo: string) => REPO.test(repo) && !repo.split('/').some((p) => p === '.' || p === '..');

function repoParts(repo: string) {
  if (!isRepo(repo)) throw new Error(`${repo} is not owner/repo`);
  return repo.split('/');
}

export const reposDir = (home: string) => path.join(shareDir(home), 'repos');

// The card sessions' clone of a repo: their cwd, and the home of their worktrees.
export const cloneDir = (home: string, repo: string) => path.join(reposDir(home), ...repoParts(repo));

// The watcher's own bare mirror of each repo, which all its GitHub git runs in: never a card session's cwd, and
// write-protected from card sessions by the guard and Safety Net.
export const mirrorsDir = (home = os.homedir()) => path.join(shareDir(home), 'mirrors');

// Where temper prune moves what it is about to delete, and puts it back from. Protected like the mirrors: a card session
// could plant one here.
export const trashDir = (home: string) => path.join(shareDir(home), 'pruned');

// What a card session may not write, for the guard.
export const guardedFolders = (home: string) => ({
  stateDir: statePaths(home).state,
  mirrorsDir: mirrorsDir(home),
  trashDir: trashDir(home),
  protectedDirs: [wrapperDir(home), hooksDir(home)],
});

export function mirrorDir(home: string, repo: string) {
  const [owner, name] = repoParts(repo);
  return path.join(mirrorsDir(home), owner, `${name}.git`);
}
