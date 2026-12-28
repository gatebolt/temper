import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { savedInWords, stoppedInWords } from '../lib/team/stop-in-words.ts';

const NO_LOOK = { running: null };
const sessionThat = (end) => ({ poll: () => ({ state: 'ended', ...end }) });
const STOPPED = sessionThat({ stoppedByWatcher: true });
const ENDED_BEFORE = sessionThat({ stoppedByWatcher: false });
const running = (session) => ({ kind: 'running', round: { step: { role: 'engineer', task: 2 } }, session });

describe('what was stopped', () => {
  for (const [what, phase, look, lines] of [
    ['a role', running(STOPPED), NO_LOOK, ['Stopping the Engineer... stopped.']],
    ['a role that had ended', running(ENDED_BEFORE), NO_LOOK, ['Stopping the Engineer... it had ended already.']],
    ['a role and the look at it', running(STOPPED), { running: { session: STOPPED } },
      ['Stopping the Engineer... stopped.', 'Stopping the Investigator that looked at it... stopped.']],
    ['a look that had ended', running(STOPPED), { running: { session: ENDED_BEFORE } },
      ['Stopping the Engineer... stopped.', 'Stopping the Investigator that looked at it... it had ended already.']],
    ['an install', { kind: 'installing' }, NO_LOOK, ['Stopping the install... stopped.']],
    ['the gates on main', { kind: 'asking-main' }, NO_LOOK, ['Stopping the gates on main... stopped.']],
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
  const saved = (atStop, push, hadRole = true) => savedInWords(atStop, push, { hadRole, folder: FOLDER });

  for (const [what, atStop, push, end] of [
    ['it could not be saved, whatever GitHub has', { ...CLEAN, whyNotSaved: NOT_SAVED }, OUT_OF_REACH, NOT_SAVED],
    ['GitHub is down', SAVED, OUT_OF_REACH, "saved on this machine only, because GitHub can't be reached."],
    ['GitHub refuses the push', SAVED, REFUSED, 'saved on this machine only: branch is protected.'],
    ['files are not committed', { ...SAVED, notCommitted: ['lib/a.ts'] }, PUSHED,
      `not all of it is in a commit. The rest is in ${FOLDER}.`],
    ['the files cannot be read', { ...CLEAN, notCommitted: { unread: 'no index' } }, PUSHED,
      `not all of it is in a commit. The rest is in ${FOLDER}.`],
    ['all of it is on GitHub', SAVED, PUSHED, 'saved on the branch and on GitHub.'],
    ['only the draft is missing', SAVED, NO_DRAFT_YET, 'saved on the branch and on GitHub.'],
    ['nothing was unfinished', CLEAN, PUSHED, 'there was none.'],
  ]) {
    test(what, () => assert.equal(saved(atStop, push), `Saving its unfinished work... ${end}`));
  }

  for (const [what, push, line] of [
    ['with all of it on GitHub', PUSHED, null],
    ['with GitHub down', OUT_OF_REACH, "Its newest commits are on this machine only, because GitHub can't be reached."],
    ['with a push that is refused', REFUSED, 'Its newest commits are on this machine only: branch is protected.'],
  ]) {
    test(`no role was at work, ${what}`, () => assert.equal(saved(CLEAN, push, false), line));
  }
});
