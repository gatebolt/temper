import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Session } from '../lib/team/core/decisions/types.ts';
import { NOTE_PREFIXES, noteFirstLine, noteText } from '../lib/team/core/note.ts';
import { RESTART_PREFIXES } from '../lib/team/core/restart.ts';
import { MODELS, ROLES, type Model } from '../lib/team/core/types.ts';
import { messageOf, shownExample } from './helpers/team-briefs.ts';
import { everyReaction, planOf, problemsIn, sweep, withoutNumbering, type Reaction } from './helpers/team-sweep.ts';
import { handoffOf, startedIn } from './helpers/team-walk.ts';

const CARD_FIX_MODEL: Model = 'Sonnet';
const REACTIONS = everyReaction(sweep());
const STARTS = differentStarts(REACTIONS);
const FIRST_LINES = [...Object.values(NOTE_PREFIXES), ...Object.values(RESTART_PREFIXES)].map(
  (prefix) => new RegExp(`^${prefix.replace('task <n>', '(?:task \\d+|the whole card)').replace(/<[nr]>/g, '\\d+')}$`),
);

function differentStarts(reactions: readonly Reaction[]): Reaction[] {
  const starts = new Map<string, Reaction>();
  for (const reaction of reactions) {
    const session = startedIn(reaction.decision);
    if (session === undefined) continue;
    const { type, plan } = reaction.facts;
    const key = withoutNumbering([type, plan, session]);
    if (!starts.has(key)) starts.set(key, reaction);
  }
  return [...starts.values()];
}

function problemsOfStarts(problemOf: (session: Session, reaction: Reaction) => string | false | null): string[] {
  return problemsIn(STARTS, (reaction) => {
    const session = startedIn(reaction.decision);
    return session === undefined ? null : problemOf(session, reaction);
  });
}

function refusalOf(attempt: () => void): string | null {
  try {
    attempt();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

test('the sweep starts every role, with every note and every restart there is', () => {
  const sessions = STARTS.flatMap(({ decision }) => startedIn(decision) ?? []);
  const notes = sessions.flatMap(({ note }) => note?.reason ?? []);
  const restarts = sessions.flatMap((session) => session.restarts.map(({ reason }) => reason));
  assert.deepEqual([...new Set(sessions.map(({ role }) => role))].sort(), [...ROLES].sort());
  assert.deepEqual([...new Set(notes)].sort(), Object.keys(NOTE_PREFIXES).sort());
  assert.deepEqual([...new Set(restarts)].sort(), Object.keys(RESTART_PREFIXES).sort());
});

test('the note of every start has a first line that is on the list', () => {
  const problems = problemsOfStarts(({ note, restarts }) => {
    if (note === null && restarts.length === 0) return null;
    const firstLine = noteFirstLine(note, restarts);
    return !FIRST_LINES.some((allowed) => allowed.test(firstLine)) && `its note starts with "${firstLine}"`;
  });
  assert.deepEqual(problems, []);
});

test('every start builds a start message from its brief, which names the first line of its note', () => {
  const problems = problemsOfStarts((session, { facts }) =>
    refusalOf(() => {
      const { note, restarts } = session;
      const message = messageOf(session, facts.type);
      const hasNote = noteText(note, restarts) !== '';
      assert.equal(message.includes('Read the note at '), hasNote, 'the message and the note do not agree');
      if (hasNote) assert.ok(message.includes(`Its first line is \`${noteFirstLine(note, restarts)}\``));
    }),
  );
  assert.deepEqual(problems, []);
});

test('every Reviewer has a range that ends at the current commit, and nobody else has one', () => {
  const problems = problemsIn(REACTIONS, ({ decision, facts }) => {
    const { role, reviewRange } = startedIn(decision) ?? { role: null, reviewRange: null };
    if (role !== 'reviewer') return reviewRange !== null && `the ${role} has a range`;
    const [start, end] = reviewRange?.split('..') ?? [];
    return (end !== facts.headCommit || start === end) && `the range is ${reviewRange}`;
  });
  assert.deepEqual(problems, []);
});

test('the example a session is shown reads back as its own handoff, once it names its own work', () => {
  const problems = problemsOfStarts((session, { facts }) =>
    refusalOf(() => {
      const { text, facts: exampleFacts } = shownExample(session, facts.type);
      const handoff = handoffOf(session, text, facts.type, exampleFacts);
      assert.equal(handoff.kind, 'done');
    }),
  );
  assert.deepEqual(problems, []);
});

test('every Engineer has the model of its task, stepped up each round, and every Reviewer the next one up', () => {
  const problems = problemsOfStarts(({ role, task, round, model }, { before }) => {
    if (role !== 'engineer' && role !== 'reviewer') return null;
    const first = planOf(before.card)?.find(({ n }) => n === task)?.model ?? CARD_FIX_MODEL;
    const steps = role === 'engineer' ? round - 1 : round;
    const expected = MODELS[Math.min(MODELS.indexOf(first) + steps, MODELS.length - 1)];
    return model !== expected && `round ${round} of the ${role} is on ${model}, not ${expected}`;
  });
  assert.deepEqual(problems, []);
});
