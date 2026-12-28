import assert from 'node:assert/strict';
import { test } from 'node:test';
import { doingInWords } from '../lib/team/phase-in-words.ts';

const roundOf = (role, task) => ({ step: { role, task }, failedTries: [] });
const ENGINEER = roundOf('engineer', 2);
const ENDED = { round: ENGINEER, log: null, full: null, filled: null, savedAt: null, isWorkSaved: false, estimates: null };

for (const [phase, words] of [
  [{ kind: 'running', round: ENGINEER, full: null }, 'the Engineer is on task 2'],
  [{ kind: 'running', round: roundOf('architect', 'card'), full: null }, 'the Architect is at work'],
  [{ kind: 'running', round: roundOf('qa', 'card'), full: null }, 'QA is at work'],
  [{ kind: 'waiting-for-claude', round: ENGINEER }, 'the Engineer waits for Claude'],
  [{ kind: 'trying-again', round: ENGINEER }, 'the Engineer gets a second try'],
  [{ kind: 'ordered', round: ENGINEER }, 'temper is starting the Engineer'],
  [{ kind: 'announced', round: ENGINEER }, 'temper is starting the Engineer'],
  [{ kind: 'not-started', round: ENGINEER }, 'temper is starting the Engineer'],
  [{ kind: 'ended', role: ENDED }, 'temper is saving what the Engineer did'],
  [{ kind: 'saving', role: ENDED }, 'temper is saving what the Engineer did'],
  [{ kind: 'installing' }, 'temper is installing the packages'],
  [{ kind: 'asking-main' }, 'temper is running the gates on main'],
  [{ kind: 'making-card' }, 'temper is making a new card'],
  [{ kind: 'between' }, 'temper is between two steps'],
  [{ kind: 'handing-over' }, 'temper is handing it over to landing'],
  [{ kind: 'closing' }, 'temper is stopping work on it'],
  [{ kind: 'finished' }, 'temper is stopping work on it'],
  [{ kind: 'claiming' }, 'temper is getting it ready'],
  [{ kind: 'checked-out' }, 'temper is getting it ready'],
]) {
  test(`${phase.kind}: ${words}`, () => assert.equal(doingInWords(phase), words));
}
