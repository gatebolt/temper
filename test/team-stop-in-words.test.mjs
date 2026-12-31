import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { savedInWords, stoppedInWords } from '../lib/team/stop-in-words.ts';

const NO_LOOK = { running: null };
const sessionThat = (end) => ({ poll: () => ({ state: 'ended', ...end }) });
const STOPPED = sessionThat({ stoppedByWatcher: true });
const ENDED_BEFORE = sessionThat({ stoppedByWatcher: false });
const running = (session) => ({ kind: 'running', round: { step: { role: 'engineer', task: 2 } }, session, full: null });

describe('what was stopped', () => {
  for (const [what, phase, look, lines] of [
    ['a role', running(STOPPED), NO_LOOK, ['Stopping the Engineer... stopped.']],
    ['a role that had ended', running(ENDED_BEFORE), NO_LOOK, ['Stopping the Engineer... it had ended already.']],
    ['a role and the look at it', running(STOPPED), { running: { session: STOPPED } },
      ['Stopping the Engineer... stopped.', 'Stopping the Investigator that looked at it... stopped.']],
    ['a look that had ended', running(STOPPED), { running: { session: ENDED_BEFORE } },
      ['Stopping the Engineer... stopped.', 'Stopping the Investigator that looked at it... it had ended already.']],
    ['an install', { kind: 'installing' }, NO_LOOK, ['Stopping the install... stopped.']],
    ['the gates on main', { kind: 'asking-base' }, NO_LOOK, ['Stopping the gates on main... stopped.']],
    ['nothing', { kind: 'between' }, NO_LOOK, []],
  ]) {
    test(what, () => assert.deepEqual(stoppedInWords(phase, look), lines));
  }
});

describe('what was saved', () => {
  const FOLDER = '/clone/.claude/worktrees/kan-1';
  const PUSHED = { isPushed: true, waiting: null, refused: null };
  const OUT_OF_REACH = { isPushed: false, waiting: 'could not resolve host', refused: null };
  const REFUSED = { isPushed: false, waiting: null, refused: 'branch is protected\nmore of it' };
  const NO_DRAFT_YET = { isPushed: true, waiting: 'HTTP 502', refused: null };
  const CLEAN = { whyNotSaved: null, notCommitted: [], isTipMoved: false };
  const SAVED = { ...CLEAN, isTipMoved: true };
  const NOT_SAVED = 'temper could not save what the Engineer left unfinished: index.lock is there.';
  const saved = (atStop, push, { hadRole = true, isWorkSaved = false, isLocal = false } = {}) =>
    savedInWords(atStop, push, { hadRole, isWorkSaved, isLocal, folder: FOLDER });

  const NOT_ALL = `Saving its unfinished work... not all of it is in a commit. The rest is in ${FOLDER}.`;
  const NONE = 'Saving its unfinished work... there was none.';
  const ONLY_HERE_AS_DOWN = "Its newest commits are on this machine only, because GitHub can't be reached.";
  const ONLY_HERE_AS_REFUSED = 'Its newest commits are on this machine only: branch is protected.';
  const FILE_LEFT = { ...CLEAN, notCommitted: ['lib/a.ts'] };

  for (const [what, atStop, push, lines] of [
    ['it could not be saved, whatever GitHub has', { ...CLEAN, whyNotSaved: NOT_SAVED }, OUT_OF_REACH,
      [`Saving its unfinished work... ${NOT_SAVED}`]],
    ['files are not committed', FILE_LEFT, PUSHED, [NOT_ALL]],
    ['files are not committed, though a part of it is', { ...FILE_LEFT, isTipMoved: true }, PUSHED, [NOT_ALL]],
    ['files are not committed, and GitHub is down', FILE_LEFT, OUT_OF_REACH, [NOT_ALL, ONLY_HERE_AS_DOWN]],
    ['files are not committed, and GitHub refuses the push', FILE_LEFT, REFUSED, [NOT_ALL, ONLY_HERE_AS_REFUSED]],
    ['the files cannot be read', { ...CLEAN, notCommitted: { unread: 'no index' } }, PUSHED, [NOT_ALL]],
    ['all of it is on GitHub', SAVED, PUSHED, ['Saving its unfinished work... saved on the branch and on GitHub.']],
    ['only the draft is missing', SAVED, NO_DRAFT_YET, ['Saving its unfinished work... saved on the branch and on GitHub.']],
    ['it is saved, and GitHub is down', SAVED, OUT_OF_REACH,
      ["Saving its unfinished work... saved on this machine only, because GitHub can't be reached."]],
    ['it is saved, and GitHub refuses the push', SAVED, REFUSED,
      ['Saving its unfinished work... saved on this machine only: branch is protected.']],
    ['nothing was unfinished', CLEAN, PUSHED, [NONE]],
    ['nothing was unfinished, and GitHub is down', CLEAN, OUT_OF_REACH, [NONE, ONLY_HERE_AS_DOWN]],
    ['nothing was unfinished, and GitHub refuses the push', CLEAN, REFUSED, [NONE, ONLY_HERE_AS_REFUSED]],
  ]) {
    test(what, () => assert.deepEqual(saved(atStop, push), lines));
  }

  for (const [what, push, lines] of [
    ['with all of it on GitHub', PUSHED, []],
    ['with GitHub down', OUT_OF_REACH, [ONLY_HERE_AS_DOWN]],
    ['with a push that is refused', REFUSED, [ONLY_HERE_AS_REFUSED]],
  ]) {
    test(`no role was at work, ${what}`, () => assert.deepEqual(saved(CLEAN, push, { hadRole: false }), lines));
  }

  const SAVED_ALREADY = 'Saving its unfinished work... it was saved already';
  for (const [what, atStop, push, lines] of [
    ['with all of it on GitHub', CLEAN, PUSHED, [`${SAVED_ALREADY}, on the branch and on GitHub.`]],
    ['with GitHub down', CLEAN, OUT_OF_REACH, [`${SAVED_ALREADY}.`, ONLY_HERE_AS_DOWN]],
    ['and files came that are not committed', FILE_LEFT, PUSHED, [NOT_ALL]],
    ['and more was saved now', SAVED, PUSHED, ['Saving its unfinished work... saved on the branch and on GitHub.']],
  ]) {
    test(`it was saved before the stop, ${what}`, () =>
      assert.deepEqual(saved(atStop, push, { isWorkSaved: true }), lines));
  }

  for (const [what, atStop, isWorkSaved, lines] of [
    ['it is saved', SAVED, false, ['Saving its unfinished work... saved on this machine.']],
    ['it was saved before the stop', CLEAN, true, [`${SAVED_ALREADY}, on this machine.`]],
  ]) {
    test(`a branch that never goes to GitHub: ${what}`, () =>
      assert.deepEqual(saved(atStop, PUSHED, { isWorkSaved, isLocal: true }), lines));
  }
});
