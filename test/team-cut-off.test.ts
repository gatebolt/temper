import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cutOff, stepsSoFar } from '../lib/team/core/decisions/cut-off.ts';
import type { CardEvent } from '../lib/team/core/decisions/history.ts';
import { stepForUser } from '../lib/team/core/decisions/next-step.ts';
import { needsYouText, wayOnIn } from '../lib/team/core/ticket/needs-you.ts';

const BRANCH = 'feat/TEMPER-7-export';
const finished = (role: 'architect' | 'tech-lead', round = 1): CardEvent => ({
  kind: 'round',
  handoff: {
    kind: 'done',
    role,
    task: 'card',
    round,
    sessionId: 's1',
    summary: '',
    fields: {},
    proof: [],
    findings: [],
    previous: [],
  },
  startCommit: 'a',
  endCommit: 'b',
});
const STOPPED: CardEvent = { kind: 'stopped', soFar: null };

test('a card cut off while a role was at work says who, what is safe, what is not finished and where that is', () => {
  const needs = cutOff({
    atWork: 'the Tech lead',
    done: ['the Architect (the whole card, round 1)'],
    notDone: 'the Tech lead (the whole card, round 1)',
    branch: BRANCH,
    why: null,
  });
  assert.equal(needs.wayOn, 'ready');
  assert.equal(
    needs.happened,
    [
      'temper stopped while the Tech lead was at work.',
      'Done and safe: the Architect (the whole card, round 1).',
      `Not finished: the Tech lead (the whole card, round 1). What temper could save of it is on the branch ${BRANCH}.`,
    ].join('\n'),
  );
  assert.deepEqual(needs.choices[0], {
    want: 'Go on with the card',
    steps: ['Move the card to Ready'],
    then: 'temper goes on where it stopped.',
  });
  assert.doesNotMatch(JSON.stringify(needs.choices), /In Progress/);
  assert.equal(wayOnIn(needsYouText(needs, { card: 'KAN-1: Export', builtSoFar: 'the design.' })), 'other');
});

test('nothing is said of a branch run/…, which only the machine of temper has', () => {
  const branch = 'run/TEMPER-7-qa';
  const { happened } = cutOff({ atWork: 'QA', done: [], notDone: 'QA', branch, why: null });
  assert.equal(happened, 'temper stopped while QA was at work.\nDone and safe: nothing yet.\nNot finished: QA.');
});

test('a card cut off between two steps with nothing done yet says so', () => {
  const needs = cutOff({
    atWork: null,
    done: [],
    notDone: 'the Architect (the whole card, round 1)',
    branch: BRANCH,
    why: null,
  });
  assert.equal(
    needs.happened,
    'temper stopped between two steps.\nDone and safe: nothing yet.\nNot finished: the Architect (the whole card, round 1).',
  );
});

test('the error that stopped temper stands under the first line, and is to be put right first', () => {
  const { happened, choices } = cutOff({ atWork: null, done: [], notDone: null, branch: BRANCH, why: 'no claude' });
  assert.match(happened, /^temper stopped between two steps:\n```text\nno claude\n```\nDone and safe: /);
  assert.match(happened, /Not finished: temper cannot tell, so the Architect looks first\.$/);
  assert.deepEqual(choices[0].steps, [
    'Put the cause right, if there is something to put right',
    'Move the card to Ready',
  ]);
});

test('stepsSoFar: the rounds that ended, and the step that comes next', () => {
  assert.deepEqual(stepsSoFar({ plan: null, events: [] }), {
    done: [],
    notDone: 'the Architect (the whole card, round 1)',
  });
  assert.deepEqual(stepsSoFar({ plan: null, events: [finished('architect'), STOPPED] }), {
    done: ['the Architect (the whole card, round 1)'],
    notDone: 'the Tech lead (the whole card, round 1)',
  });
  const unclear: CardEvent = { kind: 'place-unclear', what: 'its report is gone' };
  assert.equal(stepsSoFar({ plan: null, events: [finished('architect'), STOPPED, unclear] }).notDone, null);
});

test('a card whose next step cannot be worked out can still be stopped', () => {
  const noPlan = { plan: null, events: [finished('architect'), finished('tech-lead')] };
  assert.equal(stepForUser(noPlan), null);
  assert.equal(stepsSoFar(noPlan).notDone, 'temper cannot work out what comes next');
});
