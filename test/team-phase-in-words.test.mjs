import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detailsOf, doingInWords, phaseInWords, whatFailed } from '../lib/team/phase-in-words.ts';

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
  [{ kind: 'making-sub-tickets' }, 'temper is making the sub-tickets'],
  [{ kind: 'between' }, 'temper is between two steps'],
  [{ kind: 'handing-over' }, 'temper is handing it over to landing'],
  [{ kind: 'ending-run' }, 'temper is finishing the run'],
  [{ kind: 'closing' }, 'temper is stopping work on it'],
  [{ kind: 'finished' }, 'temper is stopping work on it'],
  [{ kind: 'claiming' }, 'temper is getting it ready'],
  [{ kind: 'checked-out' }, 'temper is getting it ready'],
]) {
  test(`${phase.kind}: ${words}`, () => assert.equal(doingInWords(phase), words));
}

for (const [phase, words] of [
  [{ kind: 'running', round: ENGINEER }, 'the Engineer (task 2)'],
  [{ kind: 'trying-again', round: ENGINEER }, 'between two tries of the Engineer (task 2)'],
  [{ kind: 'waiting-for-claude', round: ENGINEER }, 'the Engineer (task 2), waiting for Claude'],
  [{ kind: 'ending-run' }, 'finishing the run'],
]) {
  test(`who was last at work, ${phase.kind}: ${words}`, () => assert.equal(phaseInWords(phase), words));
}

test('making the sub-tickets that fails names those that are there', () => {
  const phase = { kind: 'making-sub-tickets', made: [], then: { kind: 'between', lastAtWork: 'the Tech lead' } };
  assert.deepEqual([phaseInWords(phase), whatFailed(phase)], ['making the sub-tickets', 'temper could not make the sub-tickets']);
  assert.deepEqual(detailsOf(phase), ['made so far: none']);
  assert.deepEqual(detailsOf({ ...phase, made: ['KAN-41', 'KAN-42'] }), ['made so far: KAN-41, KAN-42']);
});
