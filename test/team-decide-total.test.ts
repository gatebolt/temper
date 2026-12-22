import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockedText } from '../lib/team/core/decisions/display.ts';
import { isDocsOnly } from '../lib/team/core/decisions/pipeline.ts';
import type { Session } from '../lib/team/core/decisions/types.ts';
import { kinds, textOf } from './helpers/team-decision.ts';
import type { EndingKind, SessionEnding } from './helpers/team-endings.ts';
import {
  after,
  endingsAt,
  everyReaction,
  GETS_QUIET,
  isAnswered,
  isMovedToReady,
  isOver,
  LANDING_TROUBLE,
  MOST_PROBLEMS_SHOWN,
  pathOf,
  problemsIn,
  reactionTo,
  sweep,
  usuallyNext,
  type Happening,
  type Stop,
} from './helpers/team-sweep.ts';
import { startedIn } from './helpers/team-walk.ts';

const STOPS = sweep();
const REACTIONS = everyReaction(STOPS);
const TAKEN_UP = ['claimed', 'moved-to-ready', 'answered'];
const BLOCKS = REACTIONS.filter(({ decision }) => kinds(decision).includes('block'));
const MOVED_ON = ['start', 'ready-to-land', 'split', 'done'];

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
    const allowed = [...(isAtWork ? [`role:${running.role}`] : []), ...(isAtWork && stopping === null ? [] : [''])];
    return !allowed.includes(shown) && `the label is "${shown}", and at work is ${running?.role}`;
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

type Move = (stop: Stop) => Happening;

// A session that was stopped has to end first, and the base has to be merged before QA.
function whereItLeads(blocked: Stop, move: Move): Stop {
  let stop = after(reactionTo(blocked, move(blocked)));
  while (!stop.counters.onHold && !hasMovedOn(stop)) {
    const next = usuallyNext(stop);
    if (next === null || next.event.kind === 'claimed') break;
    stop = after(reactionTo(stop, next));
  }
  return stop;
}

function hasMovedOn({ actions }: Stop): boolean {
  return actions.some(({ kind }) => MOVED_ON.includes(kind));
}

function asksForTheChoice({ facts, actions }: Stop): boolean {
  return facts.type === 'spike' && /^from: researcher$[^]*^options:$/m.test(textOf({ actions }, 'block'));
}

test('a Blocked card moved to Ready goes on, and only a Spike with its options asks again', () => {
  const problems = problemsIn(BLOCKS, (reaction) => {
    const blocked = after(reaction);
    const led = whereItLeads(blocked, isMovedToReady);
    return !hasMovedOn(led) && !asksForTheChoice(led) && `Ready leads to ${JSON.stringify(led.actions)}`;
  });
  assert.deepEqual(problems, []);
});

test('an answer takes every Blocked card on, after one new question at most', () => {
  const problems = problemsIn(BLOCKS, (reaction) => {
    const led = whereItLeads(after(reaction), isAnswered);
    if (hasMovedOn(led)) return null;
    const { counters, facts } = reaction.before;
    const mayAskOnceMore = counters.onHold || isDocsOnly(facts) || asksForTheChoice(led);
    if (mayAskOnceMore && hasMovedOn(whereItLeads(led, isAnswered))) return null;
    return `the answer leads to ${JSON.stringify(led.actions)}`;
  });
  assert.deepEqual(problems, []);
});

type Choose = (endings: readonly SessionEnding[], session: Session) => readonly SessionEnding[];

const ofKind =
  (...wanted: readonly EndingKind[]): Choose =>
  (endings) =>
    endings.filter(({ kind }) => wanted.includes(kind));

const WORLDS: Record<string, Choose> = {
  'every session fails': ofKind('fails'),
  'every session asks': ofKind('asks'),
  'every session gets stuck and every report is bad': ofKind('gets stuck', 'reports'),
  'every result is sent back': ofKind('sends back', 'reports'),
  'every role but an expert asks an expert': (endings, { note }) =>
    note?.reason === 'question' ? [] : endings.filter(({ kind, name }) => kind === 'asks' && name !== 'asks the user'),
  'everything works but the landing': () => [],
  'anything goes wrong': ofKind('fails', 'asks', 'gets stuck', 'sends back', 'reports'),
};
const SEED = 20261222;
const MOST_EVENTS = 60;
const MOST_STARTS = 40;

function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function goesWrong(stop: Stop, choose: Choose, random: () => number): Happening | null {
  const { running, looking, stopping } = stop.counters;
  const pick = <T>(options: readonly T[]): T => options[Math.floor(random() * options.length)];
  if (stop.actions.some(({ kind }) => kind === 'ready-to-land')) return pick(LANDING_TROUBLE);
  const session = looking ?? running;
  if (session === null || (looking === null && stopping !== null)) return usuallyNext(stop);
  if (looking === null && random() < 0.1) return GETS_QUIET;
  const endings = endingsAt(stop, session);
  const wrong = choose(endings, session);
  return wrong.length === 0 ? endings[0] : pick(wrong);
}

// What is wrong with a card that everything goes wrong for, or null once it is Blocked.
function problemWithoutEnd(first: Stop, choose: Choose, random: () => number): string | null {
  let stop = first.counters.onHold ? after(reactionTo(first, isMovedToReady(first))) : first;
  let starts = 0;
  for (let events = 0; events < MOST_EVENTS && !stop.counters.onHold; events++) {
    const next = goesWrong(stop, choose, random);
    if (next === null) return `${pathOf(stop)}: is over without a block`;
    stop = after(reactionTo(stop, next));
    starts += kinds(stop).filter((kind) => kind === 'start').length;
    if (starts > MOST_STARTS) return `${pathOf(stop)}: ${starts} starts without a block`;
  }
  return stop.counters.onHold ? null : `${pathOf(stop)}: ${MOST_EVENTS} events without a block`;
}

for (const [world, choose] of Object.entries(WORLDS)) {
  test(`when ${world}, every card is Blocked in the end`, () => {
    const problems = STOPS.filter((stop) => !isOver(stop)).flatMap((stop, at) => {
      const seed = SEED + at;
      const problem = problemWithoutEnd(stop, choose, randomFrom(seed));
      return problem === null ? [] : [`seed ${seed}: ${problem}`];
    });
    assert.deepEqual(problems.slice(0, MOST_PROBLEMS_SHOWN), []);
  });
}
