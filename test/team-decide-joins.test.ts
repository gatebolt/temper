import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isDocsOnly } from '../lib/team/core/decisions/pipeline.ts';
import type { AnswerRestart, EventOf, Session, SessionPlan } from '../lib/team/core/decisions/types.ts';
import { NOTE_PREFIXES, noteFirstLine, noteText } from '../lib/team/core/note.ts';
import { RESTART_PREFIXES } from '../lib/team/core/restart.ts';
import { MODELS, ROLES, type Model } from '../lib/team/core/types.ts';
import { messageOf, shownExample } from './helpers/team-briefs.ts';
import { TASK_3 } from './helpers/team-cards.ts';
import { CLAIMED, kinds } from './helpers/team-decision.ts';
import { ONLY_QUESTION } from './helpers/team-endings.ts';
import { isSameWork, isWork, pathToEnd, pathToStart } from './helpers/team-follow.ts';
import { endingsAt } from './helpers/team-happenings.ts';
import { after, isOver, planOf, reactionTo, type Happening, type Reaction, type Stop } from './helpers/team-stops.ts';
import { everyReaction, problemsIn, sweep, withoutNumbering } from './helpers/team-sweep.ts';
import { handoffOf, startedIn } from './helpers/team-walk.ts';

const CARD_FIX_MODEL: Model = 'Sonnet';
const NO_ROLE_WAITED = "No role was waiting for the user's answer:";
// The watcher sends these again for as long as they are true, so a card that waits forgets them.
const SENT_AGAIN = ['conflict', 'land-failed', 'ci-failed', 'changes-requested'];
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
    const first = [...planOf(before), TASK_3].find(({ n }) => n === task)?.model ?? CARD_FIX_MODEL;
    const steps = role === 'engineer' ? round - 1 : round;
    const expected = MODELS[Math.min(MODELS.indexOf(first) + steps, MODELS.length - 1)];
    return model !== expected && `round ${round} of the ${role} is on ${model}, not ${expected}`;
  });
  assert.deepEqual(problems, []);
});

test('a card that waited for a Blocked dependency starts what it would have started, once claimed again', () => {
  const starts = REACTIONS.filter(({ happening: { event }, decision }) => {
    const session = startedIn(decision);
    return session !== undefined && isWork(session) && !SENT_AGAIN.includes(event.kind);
  });
  assert.ok(starts.length > 0);
  const problems = problemsIn(starts, ({ before, happening, facts, decision }) => {
    const waits = after(reactionTo(before, { ...happening, facts: { ...happening.facts, dependsOnBlocked: true } }));
    const qaFile = facts.qaFile === 'missing' ? 'present' : facts.qaFile;
    const { stops } = pathToStart(
      after(
        reactionTo(waits, { name: 'is claimed again', event: CLAIMED, facts: { dependsOnBlocked: false, qaFile } }),
      ),
    );
    const actual = workOf(stops[stops.length - 1]);
    const expected = workOf(decision);
    return actual !== expected && `at work is ${actual}, not ${expected}`;
  });
  assert.deepEqual(problems, []);
});

// Who is at work and who waits, each with its note and its answers.
function workOf({ counters }: Pick<Stop, 'counters'>): string {
  const { running, waiting, answersForLater, unreadAnswers, owedToUser } = counters;
  return withoutNumbering({ running, waiting, answersForLater, unreadAnswers, owedToUser });
}

test("the user's answer is in the next start once, or the card says that no role waited for it", () => {
  const taken = REACTIONS.filter(({ before, happening: { event }, decision }) => {
    const isTaken = event.kind === 'answered' && decision.counters.lastAnswerAt === event.createdAt;
    return isTaken && !isOver(before) && !kinds(decision).includes('done');
  });
  assert.ok(taken.length > 0);
  const problems = problemsIn(taken, (reaction) => {
    const { event } = reaction.happening;
    const answer = event.kind === 'answered' ? event.answer : null;
    const { stops, started } = pathToStart(after(reaction));
    const said = stops.filter(({ actions }) =>
      actions.some((action) => action.kind === 'comment' && action.text === `${NO_ROLE_WAITED} ${answer}`),
    );
    const told = answersIn(started).filter((restart) => restart.answer === answer);
    return said.length + told.length !== 1 && `it is told ${told.length} times and set aside ${said.length} times`;
  });
  assert.deepEqual(problems, []);
});

test('whoever asks the user or an expert has the answer once when it starts again', () => {
  const asked = REACTIONS.filter(
    ({ before, happening, decision }) => !isOver(decision) && !isDropped(before) && isAsked(before, happening),
  );
  assert.ok(asked.length > 0);
  const problems = problemsIn(asked, (reaction) => {
    const asker = reaction.before.counters.running;
    const { started } = pathToStart(after(reaction), (session) => asker !== null && isSameWork(session, asker));
    const { length } = answersIn(started).filter(isAboutTheQuestion);
    return length !== 1 && `the ${asker?.role} starts again with ${length} answers to its question`;
  });
  assert.deepEqual(problems, []);
});

function answersIn(session: Session | null): AnswerRestart[] {
  return (session?.restarts ?? []).filter((restart) => restart.reason === 'answer');
}

// The whole team starts from the design once the docs-only label is off, so these roles do not come back.
function isDropped({ facts, counters: { running } }: Stop): boolean {
  const isOfDocsOnlyTeam = running?.role === 'tech-writer' || running?.role === 'check';
  return isOfDocsOnlyTeam && facts.plan === null && !isDocsOnly(facts);
}

// A session that is stopped starts again without its question, and an example expert always answers the same.
function isAsked({ counters: { running, stopping } }: Stop, { event }: Happening): boolean {
  if (event.kind !== 'session-ended' || event.sessionId !== running?.sessionId) return false;
  const { end, result } = event;
  const isQuestion = result !== null && 'kind' in result && result.kind === 'question';
  const isStopped = end.kind === 'stopped' || stopping !== null;
  return isQuestion && !isStopped && !answersIn(running).some(isAboutTheQuestion);
}

function isAboutTheQuestion({ questions }: AnswerRestart): boolean {
  return questions.join() === ONLY_QUESTION;
}

test('a change request stays with its role until its round is finished, and is not started again after it', () => {
  const requests = REACTIONS.filter(({ happening }) => happening.event.kind === 'changes-requested');
  const askedFirst = requests.filter(
    ({ decision }) =>
      kinds(decision).includes('block') && decision.counters.waiting.some(({ session }) => requestsOf(session) !== ''),
  );
  assert.ok(askedFirst.length > 0);
  const problems = problemsIn([...differentStarts(requests), ...askedFirst], (reaction) => {
    const { stops, started } = pathToStart(after(reaction));
    const first = stops[stops.length - 1];
    if (started === null || requestsOf(started) === '') return 'the start has no change request';
    const lost = endingsAt(first, started).find((ending) => {
      if (isDone(ending.event.result)) return false;
      const again = pathToStart(after(reactionTo(first, ending)), (session) => isSameWork(session, started));
      return requestsOf(again.started) !== requestsOf(started);
    });
    if (lost !== undefined) return `it is lost when the session ${lost.name}`;
    const later = pathToEnd(first).slice(1);
    if (later.some((stop) => requestsOf(startedIn(stop) ?? null) !== '')) return 'it is started a second time';
    const sentAgain = reactionTo(later[later.length - 1], reaction.happening).decision;
    return (
      kinds(sentAgain).join() !== 'wait' && `sent again once it is handled, it leads to ${kinds(sentAgain).join()}`
    );
  });
  assert.deepEqual(problems, []);
});

function requestsOf(session: SessionPlan | null): string {
  return (session?.changeRequests ?? []).map(({ id }) => id).join();
}

function isDone(result: EventOf<'session-ended'>['result']): boolean {
  return result !== null && 'kind' in result && result.kind === 'done';
}
