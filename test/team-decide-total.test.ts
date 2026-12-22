import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockedText } from '../lib/team/core/decisions/display.ts';
import type { Session } from '../lib/team/core/decisions/types.ts';
import { kinds, textOf } from './helpers/team-decision.ts';
import { everyReaction, MOST_PROBLEMS_SHOWN, problemsIn, sweep, withoutNumbering } from './helpers/team-sweep.ts';
import { after, isOver, pathOf, reactionTo, type Stop } from './helpers/team-stops.ts';
import { startedIn } from './helpers/team-walk.ts';
import { problemWithAnswer, problemWithReady } from './helpers/team-ways-out.ts';
import { endIn, randomFrom, WORLDS } from './helpers/team-worlds.ts';

const STOPS = sweep();
const REACTIONS = everyReaction(STOPS);
const TAKEN_UP = ['claimed', 'moved-to-ready', 'answered'];
const BLOCKS = REACTIONS.filter(({ decision }) => kinds(decision).includes('block'));
const SEED = 20261222;
// Walks that start close together soon meet, so each world starts from its own quarter of the stops.
const WORLDS_TO_START_EVERYWHERE = 4;

function isLook(session: Session | undefined): boolean {
  return session?.note?.reason === 'quiet-session';
}

test('every event at every step gets an action, and starts one session at most', () => {
  const problems = problemsIn(REACTIONS, ({ decision }) => {
    const found = kinds(decision);
    if (found.length === 0) return 'no action';
    return found.filter((kind) => kind === 'start').length > 1 && 'two sessions start';
  });
  assert.deepEqual(problems, []);
});

test('the counters are plain data, so a file between two events loses nothing', () => {
  const problems = problemsIn(REACTIONS, ({ decision: { counters } }) => {
    const text = JSON.stringify(counters);
    try {
      assert.deepEqual(JSON.parse(text), counters);
      return null;
    } catch {
      return `not the same after JSON: ${text}`;
    }
  });
  assert.deepEqual(problems, []);
});

test('nothing starts on a card that is on hold, closed or split', () => {
  const problems = problemsIn(REACTIONS, ({ before, happening, decision }) => {
    if (startedIn(decision) === undefined) return null;
    if (isOver(before) || isOver(decision)) return 'a session starts on a card that is over';
    if (decision.counters.onHold) return 'a session starts on a card on hold';
    return before.counters.onHold && !TAKEN_UP.includes(happening.event.kind) && 'the event takes the card off hold';
  });
  assert.deepEqual(problems, []);
});

test('nothing but a look starts on a card that depends on a Blocked card', () => {
  const problems = problemsIn(everyReaction(STOPS, { dependsOnBlocked: true }), ({ decision }) => {
    const started = startedIn(decision);
    return started !== undefined && !isLook(started) && `the ${started.role} starts`;
  });
  assert.deepEqual(problems, []);
});

test('no session and no look starts beside another of its kind', () => {
  const problems = problemsIn(REACTIONS, ({ before, happening: { event }, decision }) => {
    const started = startedIn(decision);
    if (started === undefined) return null;
    const { running, looking } = before.counters;
    const ended = event.kind === 'session-ended' ? event.sessionId : null;
    const atWork = isLook(started) ? looking : running;
    if (isLook(started) && decision.counters.running === null) return 'a look starts at nothing';
    return atWork !== null && atWork.sessionId !== ended && `the ${started.role} starts beside the ${atWork.role}`;
  });
  assert.deepEqual(problems, []);
});

test('the role label names whoever is at work, the Investigator too, and is gone once nobody is', () => {
  const problems = problemsIn(REACTIONS, (reaction) => {
    const { facts, counters } = after(reaction);
    const shown = facts.labels.filter((label) => label.startsWith('role:')).join();
    const { running, stopping, onHold, closed } = counters;
    const isAtWork = running !== null && !onHold && !closed;
    // A session being stopped for the user has lost its label already, and one that is stuck still has it.
    const mayBeGone = !isAtWork || (stopping !== null && !stopping.isStuck);
    const isRight = (isAtWork && shown === `role:${running.role}`) || (mayBeGone && shown === '');
    return !isRight && `the label is "${shown}", and at work is ${running?.role}`;
  });
  assert.deepEqual(problems, []);
});

test('an event that does not exist blocks the card with no rule, or is owed to a user who has it on hold', () => {
  const unknown = REACTIONS.filter(
    ({ before, happening }) => !isOver(before) && happening.name === 'meets an unknown event',
  );
  assert.ok(unknown.length > 0);
  const problems = problemsIn(unknown, ({ before, decision }) => {
    const owed = decision.counters.owedToUser.map(blockedText).join('\n');
    const told = before.counters.onHold ? owed : textOf(decision, 'block');
    return !told.includes('no rule for exploded') && 'the user is not told';
  });
  assert.deepEqual(problems, []);
});

test('the end of a session that is told twice changes nothing the second time', () => {
  const ends = REACTIONS.filter(({ happening }) => happening.event.kind === 'session-ended');
  const problems = problemsIn(ends, (reaction) => {
    const { decision } = reactionTo(after(reaction), reaction.happening);
    if (kinds(decision).join() !== 'wait') return `the second end leads to ${kinds(decision).join()}`;
    const isSame = JSON.stringify(decision.counters) === JSON.stringify(reaction.decision.counters);
    return !isSame && 'the second end changes the counters';
  });
  assert.deepEqual(problems, []);
});

test('a Blocked card moved to Ready goes on, and only a Spike with its options asks again', () => {
  assert.deepEqual(
    problemsIn(BLOCKS, (reaction) => problemWithReady(after(reaction))),
    [],
  );
});

test('an answer takes every Blocked card on, after one new question at most', () => {
  assert.deepEqual(
    problemsIn(BLOCKS, (reaction) => problemWithAnswer(after(reaction), reaction.before.counters.onHold)),
    [],
  );
});

for (const [nth, [name, world]] of Object.entries(WORLDS).entries()) {
  test(`when ${name}, every card comes to an end, and each block there has two ways out`, () => {
    const blocks = new Map<string, Stop>();
    const starts = STOPS.filter((stop, at) => !isOver(stop) && (at + nth) % WORLDS_TO_START_EVERYWHERE === 0);
    const problems = starts.flatMap((first, at) => {
      const { stop, problem } = endIn(world, first, randomFrom(SEED + at));
      const { card, facts, actions, counters } = stop;
      if (counters.onHold) blocks.set(withoutNumbering([card, facts, actions, counters]), stop);
      return problem === null ? [] : [`seed ${SEED + at}: ${problem}`];
    });
    for (const stop of blocks.values())
      for (const problem of [problemWithReady(stop), problemWithAnswer(stop, false)])
        if (problem !== null) problems.push(`${pathOf(stop)}: ${problem}`);
    assert.ok(blocks.size > 0, 'no card is Blocked');
    assert.deepEqual(problems.slice(0, MOST_PROBLEMS_SHOWN), []);
  });
}
