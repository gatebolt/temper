import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { clearPause, writePause } from '../../lib/vm/pause.ts';
import { finishedProject, inRemote, PROJECT, projectAtItsEnd } from './finished-project.mjs';

const CHORE = 'Bring main into the project';
const GATE_FILE = 'gate.sh';
// Red once both files are there: `link.txt` is the project's, and `main.txt` comes from main.
const RED_TOGETHER = 'if [ -f main.txt ] && [ -f link.txt ]; then echo "error: not together" >&2; exit 1; fi';
const RED_WITH_MAIN = 'if [ -f main.txt ]; then echo "error: main is wrong" >&2; exit 1; fi';
const gateWith = (rule) => ({
  gates: `sh ${GATE_FILE}`,
  files: { [GATE_FILE]: `echo ran >> "$GATES_RAN"\n${rule}\n` },
});
export const GREEN = gateWith('exit 0');
export const APART_ONLY = gateWith(RED_TOGETHER);
export const RED_ON_MAIN = gateWith(RED_WITH_MAIN);

async function withLog(started) {
  const t = await started;
  const log = join(t.base, 'gates-ran');
  t.env.GATES_RAN = log;
  t.gatesRan = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0);
  return t;
}
export const runningProject = (options) => withLog(projectAtItsEnd({ ...GREEN, ...options }));
export const overProject = (options) => withLog(finishedProject({ ...GREEN, ...options }));

// No card is claimed while the user has paused temper. Pull requests and projects are followed.
export const claimNothing = (t) => writePause(t.home, 'user');
export const claimAgain = (t) => clearPause(t.home);

const commitOf = (t, branch) => t.onRemote(`refs/heads/${branch}`);
export function hasAllOfMain(t, branch = PROJECT) {
  return inRemote(t, 'merge-base', commitOf(t, 'main'), commitOf(t, branch)) === commitOf(t, 'main');
}
export const parentsOf = (t, branch = PROJECT) => inRemote(t, 'log', '-1', '--format=%P', branch).split(' ');
export const fileOn = (t, branch, file) => inRemote(t, 'show', `${branch}:${file}`);
export const subjectsOn = (t) => inRemote(t, 'log', '--first-parent', '--format=%s', `main..${PROJECT}`).split('\n');

export const choresOf = async (t) => (await t.kan.board.listCards()).filter(({ title }) => title === CHORE);
