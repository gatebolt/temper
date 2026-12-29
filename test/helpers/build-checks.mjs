import assert from 'node:assert/strict';
import { BRANCH, buildRig, FAILS, teamScript } from './build-rig.mjs';
import { git } from './card-repo.mjs';
import { gate } from './role-rig.mjs';

export const WHY = 'The watcher was told to stop.';

export async function claimed(options) {
  const t = await buildRig(options);
  assert.notEqual(await t.claim(), null);
  return t;
}

// The Architect waits for `letItFail`, so that a test can first change what its end meets.
export async function architectAboutToFail() {
  const t = await claimed();
  const { closed, open: letItFail } = gate(t);
  t.script(teamScript('KAN-1', { work: { 'architect card': [closed, FAILS] } }));
  await t.untilRunning('architect card');
  return { t, letItFail };
}

export const sessionIds = (t) => t.ran().map(({ argv }) => argv[argv.indexOf('--session-id') + 1]);
export const containersWereLookedFor = (dockerCalls) =>
  dockerCalls.some((call) => call.startsWith('ps ') && call.includes('com.docker.compose.project=temper-kan-1-card'));
export const count = (text, part) => text.split(part).length - 1;

export function rewriteOnGithub(t) {
  t.pushFiles({ 'other.txt': 'x' }, 'other');
  git(t.host.remote, 'update-ref', `refs/heads/${BRANCH}`, 'refs/heads/other');
}

// The board is read, and then the build works: nothing is pushed in between.
export async function tickAlone(t) {
  t.ctx.cards = await t.ctx.board.listCards();
  return t.build.tick(t.ctx);
}

export async function assertStopped(t, reason) {
  await t.finish();
  assert.equal(await t.column(), 'Blocked');
  assert.equal(t.needsYou().length, 1);
  assert.match(t.needsYou()[0], reason);
  assert.match(t.needsYou()[0], new RegExp(`\\n\\*\\*[A-D][^\\n]*: Finish it yourself\\*\\*\\n[^*]*the branch ${BRANCH} in your own clone`));
  assert.match(t.comment('STATUS'), /\*\*Now:\*\* temper has stopped, and the card waits for you\. \*\*Next:\*\* nothing\./);
  assert.deepEqual(await t.labels(), ['type:story']);
  assert.equal(t.build.isRunning(), false);
}

// Every edit of a comment that `isRefused` picks by its text throws `err`, until the function given back is called.
export function refuseEdits(t, err, isRefused = () => true) {
  const { board } = t.ctx;
  const { editComment } = board;
  board.editComment = async (id, text) => {
    if (isRefused(text)) throw err;
    return editComment(id, text);
  };
  return () => {
    board.editComment = editComment;
  };
}
