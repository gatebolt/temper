import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { goOnAfterWait, troubleWith } from '../lib/team/core/decisions/claude-trouble.ts';
import type { CardEvent, PlacedTry, Progress, RoundSoFar } from '../lib/team/core/decisions/history.ts';
import { needsYouText } from '../lib/team/core/ticket/needs-you.ts';
import type { Unavailable } from '../lib/team/core/why-ended.ts';

const NOW = Date.UTC(2026, 11, 27, 12, 0);
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ERROR = 'API Error: it said no';
const AT = { now: NOW, triesSoFar: 0, errorText: ERROR, branch: 'feat/KAN-1-export-csv' };

const limit = (resetsAt: number | null): Unavailable => ({ kind: 'limit', resetsAt });
const afterMinutes = (minutes: number, waitedFor: 'limit' | 'outage') => ({
  kind: 'wait',
  until: NOW + minutes * MINUTE,
  waitedFor,
});

function needsYouFor(kind: 'login' | 'billing', errorText = ERROR): string {
  const trouble = troubleWith({ kind }, { ...AT, errorText });
  assert.ok(trouble.kind === 'ask-user');
  assert.equal(trouble.needs.wayOn, 'ready');
  return needsYouText(trouble.needs, { card: 'KAN-1: Export', builtSoFar: 'the design.' });
}

describe('how long temper waits for Claude', () => {
  test('until one minute after the reset', () => {
    assert.deepEqual(troubleWith(limit(NOW + 2 * HOUR), AT), afterMinutes(121, 'limit'));
  });

  test('a week, for a weekly limit', () => {
    assert.deepEqual(troubleWith(limit(NOW + 7 * DAY), AT), afterMinutes(7 * 24 * 60 + 1, 'limit'));
  });

  test('longer after each try that Claude did not take', () => {
    for (const [triesSoFar, minutes] of [1, 2, 4, 8, 15, 15, 15].entries()) {
      assert.deepEqual(troubleWith({ kind: 'outage' }, { ...AT, triesSoFar }), afterMinutes(minutes, 'outage'));
    }
  });

  test('as long as in an outage when the reset is unknown, in the past or more than 8 days ahead', () => {
    for (const resetsAt of [null, NOW - SECOND, NOW, NOW + 8 * DAY + SECOND]) {
      assert.deepEqual(troubleWith(limit(resetsAt), { ...AT, triesSoFar: 2 }), afterMinutes(4, 'outage'));
    }
  });

  test('as long as after so many tries, when the reset comes sooner', () => {
    assert.deepEqual(troubleWith(limit(NOW + 10 * SECOND), { ...AT, triesSoFar: 3 }), afterMinutes(8, 'limit'));
  });
});

describe('what only the user can put right', () => {
  test('a login: the error, what to type and where, and then Ready', () => {
    const text = needsYouFor('login');
    assert.match(
      text,
      /What happened:\*\* Claude did not accept the sign-in on this machine:\n```text\nAPI Error: it said no\n```/,
    );
    assert.match(
      text,
      /\n1\. On the watcher's machine, as the watcher's user, run claude and then \/login, or do what the error says\n2\. Move the card to Ready\n\nThen: temper goes on where it stopped\.\n/,
    );
  });

  test('a billing problem: the error, the account, and then Ready', () => {
    const text = needsYouFor('billing');
    assert.match(
      text,
      /What happened:\*\* Claude can't be used because of a billing problem:\n```text\nAPI Error: it said no\n```/,
    );
    assert.match(text, /\n1\. Check the billing of the Claude account\n2\. Move the card to Ready\n/);
  });

  test('without an error, nothing is quoted', () => {
    assert.match(needsYouFor('login', ''), /Claude did not accept the sign-in on this machine\.\n\*\*Built so far/);
    assert.match(needsYouFor('billing', ''), /Claude can't be used because of a billing problem\.\n\*\*Built so far/);
  });
});

describe('going on after the wait', () => {
  const MERGED: CardEvent = { kind: 'base-merged' };
  const BACK: CardEvent = { kind: 'claude-back' };
  const CRASHED: PlacedTry = { sessionId: 's1', how: 'crashed', why: 'no memory', answersBefore: 0 };
  const FIRST: RoundSoFar = { startCommit: 'a', sessions: ['s1'], failedTries: [], model: 'Opus', reason: 'r' };
  const BEFORE: Progress = { plan: null, events: [MERGED] };
  const stop = (soFar: RoundSoFar | null): CardEvent => ({ kind: 'stopped', soFar });
  const waitedOnce = goOnAfterWait(BEFORE, FIRST);

  test('is a stop with the round so far, and that Claude is back', () => {
    assert.deepEqual(waitedOnce, { plan: null, events: [MERGED, stop(FIRST), BACK] });
  });

  test('twice in a row leaves one pair, with both sessions', () => {
    const second = { ...FIRST, sessions: ['s1', 's2'] };
    assert.deepEqual(goOnAfterWait(waitedOnce, second).events, [MERGED, stop(second), BACK]);
  });

  test('adds a second pair when a try failed in between', () => {
    const second = { ...FIRST, sessions: ['s1', 's2'], failedTries: [CRASHED] };
    assert.deepEqual(goOnAfterWait(waitedOnce, second).events, [MERGED, stop(FIRST), BACK, stop(second), BACK]);
  });

  test('adds a second pair for another round', () => {
    const other = { ...FIRST, startCommit: 'b' };
    assert.deepEqual(goOnAfterWait(waitedOnce, other).events, [MERGED, stop(FIRST), BACK, stop(other), BACK]);
  });
});
