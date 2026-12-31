import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  commitsOfOthers,
  hasDoneCardStep,
  startedTasks,
  type CardEvent,
  type LandingFailure,
  type MemoryFull,
  type RoundSoFar,
  type Worker,
  type Progress,
} from '../lib/team/core/decisions/history.ts';
import { commentsToRead } from '../lib/team/core/decisions/comment-round.ts';
import { whatNow } from '../lib/team/core/decisions/loops.ts';
import { nextStep, type Step } from '../lib/team/core/decisions/next-step.ts';
import { rolesThatWait, talkIn, withoutOpenLook } from '../lib/team/core/decisions/questions.ts';
import type { RoleStep } from '../lib/team/core/decisions/role-step.ts';
import { turnAfter } from '../lib/team/core/decisions/turn-after.ts';
import { mayAsk } from '../lib/team/core/may-ask.ts';
import { findingIdsOf } from '../lib/team/core/note.ts';
import type { PlanTask } from '../lib/team/core/plan.ts';
import { commentAnswersIn } from '../lib/team/core/roles/comment-answers.ts';
import type { CommentAnswer, Fields, Model, Party } from '../lib/team/core/types.ts';
import {
  accepted,
  ANSWER,
  answersComments,
  answersTo,
  asksFor,
  blockingFinding,
  CI_FAILED,
  commented,
  CONFLICT,
  DOCS_ONLY,
  follow,
  found,
  GATE_FAILED,
  LEFT,
  minorFinding,
  nameOf,
  NEEDS_README,
  NOTHING_TO_FIX,
  type Outcome,
  planned,
  STILL_R1,
  testedAs,
  twoTasks,
  type Walk,
  planWith,
} from './helpers/follow-card.ts';
import { assertGoesOnTheSame } from './helpers/going-on.ts';

type AskedEvent = Extract<CardEvent, { kind: 'asked' }>;

const QUESTION = 'Should the token have its own file?';
const REPLY = 'Yes, give it its own file.';

const during = (name: string, { order, events }: Walk): CardEvent[] => {
  assert.ok(order.includes(name), `${name} is not in ${order.join(', ')}`);
  return events.slice(0, order.indexOf(name));
};

function soFarOf(step: RoleStep): RoundSoFar {
  const { model, reason } = step;
  const name = nameOf(step);
  return {
    startCommit: `before ${name}`,
    sessions: [`${name} s1`],
    failedTries: [{ sessionId: 's0', how: 'refused', why: 'no key', answersBefore: 0 }],
    model,
    reason,
  };
}

// The start commit and the sessions stay, as they may hold the proof.
function withNewTries(soFar: RoundSoFar): RoundSoFar {
  return { ...soFar, failedTries: [] };
}

function asks(asker: RoleStep, to: Party, question = QUESTION): AskedEvent {
  const { role, task, round } = asker;
  const handoff = { kind: 'question', role, task, round, sessionId: 's1', summary: 'Asked.' } as const;
  return { kind: 'asked', handoff: { ...handoff, to, questions: [question] }, soFar: soFarOf(asker), endCommit: 'c1' };
}

const NOTES = '.scratch/export-csv/research/safety.md';

function answers(expert: RoleStep, answer = REPLY): CardEvent {
  const fields: Fields = expert.role === 'researcher' ? { recommendation: answer, research: NOTES } : { answer };
  return { kind: 'answered', ...accepted(expert, { fields }) };
}

const MAIN_MERGED: CardEvent = { kind: 'base-merged' };

function stepAfter(events: readonly CardEvent[], tasks = twoTasks): Step {
  const progress = { plan: planWith(tasks), events };
  const step = nextStep(progress);
  assertGoesOnTheSame(progress);
  return step;
}

function roleAfter(events: readonly CardEvent[], tasks = twoTasks): RoleStep {
  const step = stepAfter(events, tasks);
  assert.ok(step.kind === 'run', step.kind);
  return step;
}

function userQuestionAfter(events: readonly CardEvent[]) {
  const step = stepAfter(events);
  assert.ok(step.kind === 'ask-question', nameOf(step));
  return step.question;
}

function askedAndAnswered(events: readonly CardEvent[], to: Party, answer = REPLY): CardEvent[] {
  const asked = [...events, asks(roleAfter(events), to)];
  return [...asked, answers(roleAfter(asked), answer)];
}

const BEFORE_TASK_2 = during('engineer 2 r1', follow(twoTasks));
const ENGINEER = roleAfter(BEFORE_TASK_2);
const ABOUT_ENGINEER = { role: 'engineer', task: 2, round: 1 } as const;
const ENGINEER_ASKED = [...BEFORE_TASK_2, asks(ENGINEER, 'architect')];
const TO_ENGINEER = { reason: 'answered', to: 'engineer', about: ABOUT_ENGINEER } as const;

test("the Engineer's question goes to the Architect, with who asks and about which work", () => {
  const step = roleAfter(ENGINEER_ASKED);
  assert.deepEqual([step.role, step.task, step.round, step.model], ['architect', 'card', 2, 'Opus']);
  assert.deepEqual(step.note, {
    reason: 'question',
    from: 'engineer',
    to: 'architect',
    about: ABOUT_ENGINEER,
    questions: [QUESTION],
  });
  assert.deepEqual([step.answers, step.soFar], [[], null]);
});

test('the Engineer goes on with its own step after the answer, from where it was', () => {
  const step = roleAfter([...ENGINEER_ASKED, answers(roleAfter(ENGINEER_ASKED))]);
  assert.deepEqual(step, {
    ...ENGINEER,
    answers: [{ ...TO_ENGINEER, from: 'architect', questions: [QUESTION], answer: REPLY, notes: null }],
    soFar: soFarOf(ENGINEER),
  });
});

test('a role that asks twice in one round gets both answers, oldest first', () => {
  const once = askedAndAnswered(BEFORE_TASK_2, 'architect', 'First.');
  const twice = askedAndAnswered(once, 'tech-lead', 'Second.');
  assert.deepEqual(
    answersTo(roleAfter(twice)).map(({ from, answer }) => [from, answer]),
    [
      ['architect', 'First.'],
      ['tech-lead', 'Second.'],
    ],
  );
});

test("the answers are gone once the role's round is over", () => {
  const answered = askedAndAnswered(BEFORE_TASK_2, 'architect');
  const step = roleAfter([...answered, { kind: 'round', ...accepted(roleAfter(answered)) }]);
  assert.equal(nameOf(step), 'reviewer 2 r1');
  assert.deepEqual([step.answers, step.soFar], [[], null]);
});

const FAILED_REVIEW = follow(twoTasks, {
  rounds: {
    'reviewer 1 r1': found(blockingFinding('R1'), minorFinding('R2')),
    'check card r1': found(blockingFinding('K1'), minorFinding('K2')),
  },
});

for (const [name, to, findings] of [
  ['engineer 1 r2', 'architect', ['R1']],
  ['reviewer 1 r2', 'tech-lead', ['R1', 'R2']],
  ['check card r2', 'researcher', ['K1', 'K2']],
] satisfies [string, Party, string[]][]) {
  test(`${name} gets the same note after its question as before it`, () => {
    const events = during(name, FAILED_REVIEW);
    const before = roleAfter(events);
    let answered = askedAndAnswered(events, to);
    if (before.role === 'check') {
      assert.equal(stepAfter(answered).kind, 'clear-scratch', 'the question and the answer are notes in the branch');
      answered = [...answered, { kind: 'scratch-cleared' }];
    }
    const after = roleAfter(answered);
    assert.deepEqual(findingIdsOf(after.note), findings);
    assert.equal(after.answers.length, 1);
    assert.deepEqual(after, { ...before, answers: after.answers, soFar: soFarOf(before) });
  });
}

const ARCHITECT_ASKED = [...ENGINEER_ASKED, asks(roleAfter(ENGINEER_ASKED), 'researcher', 'Is it safe?')];

test('answers come back to the Architect first, and then to the Engineer', () => {
  const researcher = roleAfter(ARCHITECT_ASKED);
  assert.deepEqual([nameOf(researcher), researcher.model], ['researcher card r1', 'Sonnet']);
  const researched = [...ARCHITECT_ASKED, answers(researcher, 'It is safe.')];
  const architect = roleAfter(researched);
  assert.deepEqual(architect.note, roleAfter(ENGINEER_ASKED).note);
  assert.deepEqual(architect.answers, [
    {
      reason: 'answered',
      from: 'researcher',
      to: 'architect',
      about: { role: 'architect', task: 'card', round: 2 },
      questions: ['Is it safe?'],
      answer: 'It is safe.',
      notes: NOTES,
    },
  ]);
  assert.deepEqual(architect.soFar, soFarOf(architect));
  const engineer = roleAfter([...researched, answers(architect)]);
  assert.equal(nameOf(engineer), 'engineer 2 r1');
  assert.deepEqual(
    answersTo(engineer).map(({ from, answer }) => [from, answer]),
    [['architect', REPLY]],
  );
});

const TWO_HOPS = '2 roles are already waiting for an answer';

test('the Researcher at 2 hops can ask no other expert', () => {
  const question = userQuestionAfter([...ARCHITECT_ASKED, asks(roleAfter(ARCHITECT_ASKED), 'tech-lead')]);
  assert.deepEqual([question.askedOf, question.whyUser], ['user', TWO_HOPS]);
});

test('an Architect at 2 hops that asks the Researcher is sent to the user', () => {
  const techLeadAsked = [...BEFORE_TASK_2, asks(ENGINEER, 'tech-lead')];
  const architectAsked = [...techLeadAsked, asks(roleAfter(techLeadAsked), 'architect')];
  const question = userQuestionAfter([...architectAsked, asks(roleAfter(architectAsked), 'researcher')]);
  assert.deepEqual([question.handoff.role, question.askedOf, question.whyUser], ['architect', 'user', TWO_HOPS]);
});

test('an expert that waits for an answer is not asked: the user is', () => {
  const events = during('tech-lead card r1', follow(twoTasks));
  const techLeadAsked = [...events, asks(roleAfter(events), 'architect')];
  const question = userQuestionAfter([...techLeadAsked, asks(roleAfter(techLeadAsked), 'tech-lead')]);
  assert.deepEqual([question.askedOf, question.whyUser], ['user', 'the Tech lead is itself waiting for an answer']);
});

test('an expert that asks itself is sent to the user', () => {
  const question = userQuestionAfter([asks(roleAfter([]), 'architect')]);
  assert.deepEqual([question.askedOf, question.whyUser], ['user', 'the Architect is itself waiting for an answer']);
});

test('a question for the user has no reason why a colleague did not get it', () => {
  const asked = asks(ENGINEER, 'user');
  assert.deepEqual(userQuestionAfter([...BEFORE_TASK_2, asked]), {
    handoff: asked.handoff,
    askedOf: 'user',
    whyUser: null,
  });
});

function askedThreeTimes(before: readonly CardEvent[]): CardEvent[] {
  return [1, 2, 3].reduce((events: CardEvent[]) => askedAndAnswered(events, 'architect'), [...before]);
}

for (const [name, about] of [
  ['engineer 2 r1', 'task 2'],
  ['tech-writer card r1', 'the whole card'],
] as const) {
  test(`the 4th question about ${about} goes to the user, whose answer sets the count back`, () => {
    const three = askedThreeTimes(during(name, follow(twoTasks)));
    const asker = roleAfter(three);
    assert.equal(nameOf(asker), name);
    const fourth = [...three, asks(asker, 'architect')];
    const question = userQuestionAfter(fourth);
    assert.deepEqual([question.askedOf, question.whyUser], ['user', `3 questions about ${about} were already asked`]);
    const answered: CardEvent[] = [...fourth, { kind: 'user-answered', answer: 'Yes.', comments: ['m1'] }];
    assert.equal(roleAfter([...answered, asks(roleAfter(answered), 'architect')]).role, 'architect');
  });
}

const WRITER_ASKED = [DOCS_ONLY, asks(roleAfter([DOCS_ONLY]), 'user')];
const USER_SAYS: CardEvent = { kind: 'user-answered', answer: REPLY, comments: ['m1'] };

test('once the user takes docs-only off, nobody waits, and the answer goes to the Architect', () => {
  assert.equal(talkIn([...WRITER_ASKED, LEFT]).open, null);
  assert.deepEqual(rolesThatWait([...WRITER_ASKED, LEFT]), []);
  const architect = roleAfter([...WRITER_ASKED, LEFT, USER_SAYS]);
  assert.equal(nameOf(architect), 'architect card r1');
  assert.deepEqual(
    answersTo(architect).map(({ to, questions, answer }) => [to, questions, answer]),
    [['architect', null, REPLY]],
  );
});

test('a Tech writer that stopped leaves its round behind once docs-only is off', () => {
  const stopped: CardEvent = { kind: 'stopped', soFar: soFarOf(roleAfter([DOCS_ONLY])) };
  const architect = roleAfter([DOCS_ONLY, stopped, LEFT, { kind: 'retried' }]);
  assert.deepEqual([nameOf(architect), architect.soFar, architect.answers], ['architect card r1', null, []]);
});

test('questions from before docs-only came off do not count to the three', () => {
  const askedThreeTimes = [1, 2, 3].reduce<CardEvent[]>((events) => askedAndAnswered(events, 'architect'), [DOCS_ONLY]);
  const events = [...askedThreeTimes, LEFT];
  assert.equal(roleAfter([...events, asks(roleAfter(events), 'researcher')]).role, 'researcher');
});

test('questions about one task do not count for another task or for the whole card', () => {
  const three = askedThreeTimes(during('engineer 1 r1', follow(twoTasks)));
  const built: CardEvent[] = [...three, { kind: 'round', ...accepted(roleAfter(three)) }];
  const reviewed: CardEvent[] = [...built, { kind: 'round', ...accepted(roleAfter(built)) }];
  const engineer = roleAfter(reviewed);
  assert.equal(nameOf(engineer), 'engineer 2 r1');
  const asked = [...reviewed, asks(engineer, 'architect')];
  const architect = roleAfter(asked);
  assert.equal(architect.role, 'architect');
  assert.equal(roleAfter([...asked, asks(architect, 'researcher')]).role, 'researcher');
});

test("the user's answer goes to the role that asked", () => {
  const events: CardEvent[] = [
    ...BEFORE_TASK_2,
    asks(ENGINEER, 'user'),
    { kind: 'user-answered', answer: '30 days', comments: ['m1'] },
  ];
  assert.deepEqual(roleAfter(events), {
    ...ENGINEER,
    answers: [{ ...TO_ENGINEER, from: 'user', questions: [QUESTION], answer: '30 days', notes: null }],
    soFar: soFarOf(ENGINEER),
  });
});

test('a card moved to Ready without an answer tells the role that there is none', () => {
  const events: CardEvent[] = [...BEFORE_TASK_2, asks(ENGINEER, 'user'), { kind: 'retried' }];
  const { answers: given } = roleAfter(events);
  assert.deepEqual(given, [{ ...TO_ENGINEER, from: 'user', questions: [QUESTION], answer: null, notes: null }]);
});

test('a card held while its question waits for the user still waits for the answer', () => {
  const held: CardEvent[] = [...BEFORE_TASK_2, asks(ENGINEER, 'user'), { kind: 'stopped', soFar: null }];
  assert.equal(userQuestionAfter(held).handoff.role, 'engineer');
  const step = roleAfter([...held, { kind: 'user-answered', answer: '30 days', comments: ['m1'] }]);
  assert.deepEqual([answersTo(step)[0].questions, step.soFar], [[QUESTION], soFarOf(ENGINEER)]);
});

for (const [event, answer] of [
  [{ kind: 'user-answered', answer: 'Use pnpm.', comments: ['m1'] }, 'Use pnpm.'],
  [{ kind: 'retried' }, null],
] satisfies [CardEvent, string | null][]) {
  test(`${event.kind} after a stop without a question goes to the role that stopped`, () => {
    const soFar = soFarOf(ENGINEER);
    assert.deepEqual(roleAfter([...BEFORE_TASK_2, { kind: 'stopped', soFar }, event]), {
      ...ENGINEER,
      answers: [{ ...TO_ENGINEER, from: 'user', questions: null, answer, notes: null }],
      soFar: withNewTries(soFar),
    });
  });

  test(`${event.kind} after an expert stopped at work goes to that expert, who still has the question to answer`, () => {
    const expert = roleAfter(ENGINEER_ASKED);
    const soFar = soFarOf(expert);
    const step = roleAfter([...ENGINEER_ASKED, { kind: 'stopped', soFar }, event]);
    assert.deepEqual([step.note, step.round, step.soFar], [expert.note, expert.round, withNewTries(soFar)]);
    assert.deepEqual(step.answers, [
      {
        reason: 'answered',
        from: 'user',
        to: 'architect',
        about: aboutOf(expert),
        questions: null,
        answer,
        notes: null,
      },
    ]);
  });
}

test('a role that goes on after a wait for Claude is told that it was cut off, and keeps its failed try', () => {
  const soFar = soFarOf(ENGINEER);
  assert.deepEqual(roleAfter([...BEFORE_TASK_2, { kind: 'stopped', soFar }, { kind: 'claude-back' }]), {
    ...ENGINEER,
    answers: [{ ...TO_ENGINEER, from: 'user', questions: null, answer: null, notes: null }],
    soFar,
  });
});

test('the word of the user after a stop between two sessions gives that role new tries', () => {
  const soFar = soFarOf(ENGINEER);
  const waited: CardEvent[] = [...BEFORE_TASK_2, { kind: 'stopped', soFar }, { kind: 'claude-back' }];
  const step = roleAfter([...waited, { kind: 'stopped', soFar: null }, { kind: 'retried' }]);
  assert.deepEqual([step.answers.length, step.soFar], [1, withNewTries(soFar)]);
});

test('an answer to a question leaves the role the failed try that it had when it asked', () => {
  const events: CardEvent[] = [...BEFORE_TASK_2, asks(ENGINEER, 'user'), { kind: 'retried' }];
  assert.deepEqual(roleAfter(events).soFar, soFarOf(ENGINEER));
});

test('a card moved to Ready before the next role had begun tells that role nothing', () => {
  for (const before of [BEFORE_TASK_2, ENGINEER_ASKED]) {
    const step = roleAfter([...before, { kind: 'stopped', soFar: null }, { kind: 'retried' }]);
    assert.deepEqual(step.answers, []);
  }
});

test('a round without a session that temper knows is not told that one was cut off', () => {
  const soFar = { ...soFarOf(ENGINEER), sessions: [] };
  const step = roleAfter([...BEFORE_TASK_2, { kind: 'stopped', soFar }, { kind: 'retried' }]);
  assert.deepEqual([step.answers, step.soFar?.startCommit], [[], soFar.startCommit]);
});

test('a role that was cut off after its answer is told both', () => {
  const answered = askedAndAnswered(BEFORE_TASK_2, 'architect');
  const step = roleAfter([...answered, { kind: 'stopped', soFar: soFarOf(ENGINEER) }, { kind: 'retried' }]);
  assert.deepEqual(
    answersTo(step).map(({ from, answer }) => [from, answer]),
    [
      ['architect', REPLY],
      ['user', null],
    ],
  );
});

function aboutOf({ role, task, round }: Worker): Worker {
  return { role, task, round };
}

test('a role that stops before its next session keeps the answers and the round it had, and was not cut off', () => {
  const answered = askedAndAnswered(BEFORE_TASK_2, 'architect');
  const step = roleAfter([...answered, { kind: 'stopped', soFar: null }, { kind: 'retried' }]);
  assert.deepEqual(
    answersTo(step).map(({ from }) => from),
    ['architect'],
  );
  assert.deepEqual(step.soFar, withNewTries(soFarOf(ENGINEER)));
});

test('an answer of the Tech lead after a failed fix is no decision', () => {
  const walk = follow(twoTasks, {
    rounds: { 'reviewer 1 r1': found(blockingFinding('R1')), 'reviewer 1 r2': STILL_R1 },
  });
  const events = during('engineer 1 r2', walk);
  const answered = askedAndAnswered(events, 'tech-lead');
  assert.equal(whatNow(events, 'reviewer', 1), 'fix');
  assert.equal(whatNow(answered, 'reviewer', 1), 'fix');
  const failedAgain = walk.events.slice(events.length, events.length + 2);
  assert.equal(whatNow([...events, ...failedAgain], 'reviewer', 1), 'decide');
  assert.equal(whatNow([...answered, ...failedAgain], 'reviewer', 1), 'decide');
});

test('an answer about the design is not the design', () => {
  const events = during('tech-lead card r1', follow(twoTasks));
  const answered = askedAndAnswered(events, 'architect');
  assert.equal(hasDoneCardStep(answered, 'architect'), hasDoneCardStep(events, 'architect'));
  const withoutDesign = answered.filter(({ kind }) => kind !== 'round');
  assert.equal(hasDoneCardStep(withoutDesign, 'architect'), false);
});

test("an expert's answer takes a round number, so its next round has another", () => {
  const answered = askedAndAnswered(BEFORE_TASK_2, 'architect');
  assert.equal(roleAfter([...answered, asks(roleAfter(answered), 'architect')]).round, 3);
});

test('a task whose Engineer has asked is started', () => {
  const started = (events: CardEvent[]) => startedTasks({ plan: planWith(twoTasks), events }).map(({ n }) => n);
  assert.deepEqual(started(BEFORE_TASK_2), [1]);
  assert.deepEqual(started(ENGINEER_ASKED), [1, 2]);
});

test('what follows an answer is the role that asked, and what follows a question for the user is not known', () => {
  const progress = { plan: planWith(twoTasks), events: ENGINEER_ASKED };
  const after = turnAfter(progress, nextStep(progress));
  assert.equal(after !== null && nameOf(after), 'engineer 2 r1');
  const forUser = { plan: planWith(twoTasks), events: [...BEFORE_TASK_2, asks(ENGINEER, 'user')] };
  assert.equal(turnAfter(forUser, nextStep(forUser)), null);
});

for (const [name, changedPlan, modelNow] of [
  ['engineer 2 r1', [planned(1, 'Haiku'), planned(2, 'Haiku')], 'Haiku'],
  ['engineer card r1', [planned(1, 'Haiku'), planned(2, 'Haiku')], 'Sonnet'],
  ['reviewer 1 r1', [planned(1, 'Opus'), planned(2, 'Opus')], 'Opus'],
] satisfies [string, PlanTask[], Model][]) {
  test(`${name} keeps its model and the reason for it when the answer changes the plan`, () => {
    const events = during(name, FAILED_REVIEW);
    const before = roleAfter(events);
    assert.notEqual(before.model, modelNow);
    assert.equal(roleAfter(events, changedPlan).model, modelNow);
    const after = roleAfter(askedAndAnswered(events, 'tech-lead'), changedPlan);
    assert.deepEqual([nameOf(after), after.model, after.reason], [name, before.model, before.reason]);
  });
}

const WITH_TASK_3 = [...twoTasks, planned(3, 'Sonnet')];

test('an Engineer on task 2 goes on with it when the answer adds a task after it', () => {
  assert.equal(nameOf(roleAfter(askedAndAnswered(BEFORE_TASK_2, 'tech-lead'), WITH_TASK_3)), 'engineer 2 r1');
});

test('an answer that adds a task while the whole card is fixed is a mistake in temper', () => {
  const answered = askedAndAnswered(during('engineer card r1', FAILED_REVIEW), 'tech-lead');
  assert.throws(() => stepAfter(answered, WITH_TASK_3), {
    message:
      'The Engineer (the whole card, round 1) got an answer, but the next step is for another: The Engineer (task 3, round 1)',
  });
});

test('an answer for a role that is not next is a mistake in temper', () => {
  const askedTooLate = [...BEFORE_TASK_2, asks({ ...ENGINEER, role: 'reviewer', task: 1 }, 'architect')];
  assert.throws(() => stepAfter([...askedTooLate, answers(roleAfter(askedTooLate))]), {
    message:
      'The Reviewer (task 1, round 1) got an answer, but the next step is for another: The Engineer (task 2, round 1)',
  });
});

for (const [what, events, message] of [
  [
    'an answer to no question',
    [...BEFORE_TASK_2, answers(roleAfter(ENGINEER_ASKED))],
    'the role architect gave an answer, but no question was open for it',
  ],
  [
    'an answer by another role than the one asked',
    [...ENGINEER_ASKED, answers(roleAfter([...BEFORE_TASK_2, asks(ENGINEER, 'tech-lead')]))],
    'the role tech-lead gave an answer, but no question was open for it',
  ],
  [
    'a question by a role that is not the one asked',
    [...ENGINEER_ASKED, asks(ENGINEER, 'tech-lead')],
    'the role engineer asked a question, but temper was waiting for: architect',
  ],
  [
    'a round that ends while a question is open',
    [...ENGINEER_ASKED, { kind: 'round', ...accepted(ENGINEER) }],
    'the role engineer ended its round, but temper was waiting for: architect',
  ],
  [
    'a question for a role that answers none',
    [...BEFORE_TASK_2, asks(ENGINEER, 'qa')],
    'the role engineer asked qa, but only architect, tech-lead, researcher and the user answer questions',
  ],
] satisfies [string, CardEvent[], string][]) {
  test(`${what} is a mistake in temper`, () => {
    assert.throws(() => talkIn(events), { message });
  });
}

const WHAT = 'The Engineer (task 2, round 1): its report is not in the branch';
const UNCLEAR: CardEvent = { kind: 'place-unclear', what: WHAT };
const LOOK_QUESTION = `temper could not tell where this card is. ${WHAT}. What of that step is finished, and what is not?`;
const FOUND = 'lib/csv.ts is written, and its test is missing.';

function lookAfter(events: readonly CardEvent[]): RoleStep {
  const look = roleAfter(events);
  assert.deepEqual([look.role, look.task, look.note?.from], ['architect', 'card', 'watcher']);
  return look;
}

test('an unclear place asks the Architect', () => {
  const soFar = soFarOf(ENGINEER);
  const said: CardEvent[] = [...BEFORE_TASK_2, { kind: 'stopped', soFar }, { kind: 'retried' }];
  const unclear = [...said, UNCLEAR];
  const look = lookAfter(unclear);
  assert.deepEqual(look.note, {
    reason: 'question',
    from: 'watcher',
    to: 'architect',
    about: { role: null, task: 'card', round: 2 },
    questions: [LOOK_QUESTION],
  });
  assert.deepEqual([look.round, look.answers, look.soFar], [2, [], null]);
  const before = roleAfter(said);
  assert.deepEqual(roleAfter([...unclear, answers(look, FOUND)]), {
    ...before,
    answers: [
      ...before.answers,
      { ...TO_ENGINEER, from: 'architect', questions: [LOOK_QUESTION], answer: FOUND, notes: null },
    ],
  });
});

test('an unclear place while an expert is at work on a question asks the Architect, and then that expert goes on', () => {
  const asked = [...BEFORE_TASK_2, asks(ENGINEER, 'tech-lead')];
  const expert = roleAfter(asked);
  const looked = [...asked, UNCLEAR, answers(lookAfter([...asked, UNCLEAR]), FOUND)];
  const goesOn = roleAfter(looked);
  assert.deepEqual([nameOf(goesOn), goesOn.note, answersTo(goesOn)[0].answer], [nameOf(expert), expert.note, FOUND]);
  const engineer = roleAfter([...looked, answers(goesOn)]);
  assert.deepEqual([nameOf(engineer), answersTo(engineer)[0].answer], [nameOf(ENGINEER), REPLY]);
});

test('an unclear place while the Architect was at work and had asked the user gives it both answers in its next round', () => {
  const architect = roleAfter([]);
  const events: CardEvent[] = [
    asks(architect, 'user'),
    { kind: 'user-answered', answer: '30 days', comments: ['m1'] },
    UNCLEAR,
  ];
  const goesOn = roleAfter([...events, answers(lookAfter(events), FOUND)]);
  assert.deepEqual([nameOf(goesOn), goesOn.note, goesOn.soFar], ['architect card r2', null, soFarOf(architect)]);
  assert.deepEqual(
    answersTo(goesOn).map(({ answer, about }) => [answer, about.round]),
    [
      ['30 days', 2],
      [FOUND, 2],
    ],
  );
});

test('an Architect that waits for the Researcher goes on after a look, in its next round', () => {
  const looked = [...ARCHITECT_ASKED, UNCLEAR, answers(lookAfter([...ARCHITECT_ASKED, UNCLEAR]), FOUND)];
  const researcher = roleAfter(looked);
  const architect = roleAfter([...looked, answers(researcher, 'It is safe.')]);
  assert.deepEqual([nameOf(architect), answersTo(architect)[0].answer], ['architect card r3', 'It is safe.']);
});

test('the look counts neither as a question nor as a hop', () => {
  const twice = [1, 2].reduce(
    (events: CardEvent[]) => askedAndAnswered(events, 'architect'),
    during('tech-writer card r1', follow(twoTasks)),
  );
  const looked = [...twice, UNCLEAR, answers(lookAfter([...twice, UNCLEAR]), FOUND)];
  const third = [...looked, asks(roleAfter(looked), 'architect')];
  assert.equal(roleAfter(third).role, 'architect');

  const techLeadAsked = [...BEFORE_TASK_2, asks(ENGINEER, 'tech-lead'), UNCLEAR];
  const lookAsked = [...techLeadAsked, asks(lookAfter(techLeadAsked), 'researcher')];
  assert.equal(roleAfter(lookAsked).role, 'researcher');
});

const FIX_FAILED_TWICE = follow(twoTasks, {
  rounds: { 'reviewer 1 r1': found(blockingFinding('R1')), 'reviewer 1 r2': STILL_R1, 'reviewer 1 r3': STILL_R1 },
});
const AT_THE_USER = FIX_FAILED_TWICE.events;
const STOPPED: CardEvent = { kind: 'stopped', soFar: null };
const failsAgain = (step: RoleStep): CardEvent[] => {
  const built: CardEvent = { kind: 'round', ...accepted(step) };
  const reviewer = roleAfter([...AT_THE_USER, STOPPED, { kind: 'retried' }, built]);
  return [built, { kind: 'round', ...accepted(reviewer, STILL_R1) }];
};

test("the user's answer after a failed decision reaches the Engineer, in place of that decision", () => {
  assert.equal(stepAfter(AT_THE_USER).kind, 'ask-user');
  const step = roleAfter([
    ...AT_THE_USER,
    STOPPED,
    { kind: 'user-answered', answer: 'Use the csv package.', comments: ['m1'] },
  ]);
  assert.equal(nameOf(step), 'engineer 1 r4');
  assert.deepEqual(findingIdsOf(step.note), ['R1']);
  assert.deepEqual(
    answersTo(step).map(({ from, to, answer }) => [from, to, answer]),
    [['user', 'engineer', 'Use the csv package.']],
  );
  assert.equal(step.decision, null);
});

test('a card retried after a failed decision gets one more fix, and then the user sees all that was tried', () => {
  const retried: CardEvent[] = [...AT_THE_USER, STOPPED, { kind: 'retried' }];
  const step = roleAfter(retried);
  assert.equal(nameOf(step), 'engineer 1 r4');
  assert.equal(step.decision?.answer, ANSWER);
  const asked = stepAfter([...retried, ...failsAgain(step)]);
  assert.ok(asked.kind === 'ask-user', nameOf(asked));
  assert.equal(asked.what, 'The Reviewer has blocked 4 times in a row on task 1, the last time after a decision');
  assert.deepEqual(
    asked.tried.map(({ text }) => text.split('\n')[0]),
    [
      'The Reviewer (task 1, round 1):',
      'The Reviewer (task 1, round 2):',
      'The Tech lead (the whole card, round 2) decided:',
      'The Reviewer (task 1, round 3):',
      'The Reviewer (task 1, round 4):',
    ],
  );
});

test('a file sent up again after a retry shows each time it was sent up after the decision', () => {
  const { events } = follow(twoTasks, {
    rounds: { 'reviewer 1 r1': STILL_R1, 'engineer 1 r2': NEEDS_README, 'engineer 1 r3': NEEDS_README },
  });
  const retried: CardEvent[] = [...events, STOPPED, { kind: 'retried' }];
  const asked = stepAfter([...retried, { kind: 'round', ...accepted(roleAfter(retried), NEEDS_README) }]);
  assert.ok(asked.kind === 'ask-user', nameOf(asked));
  assert.deepEqual(
    asked.tried.map(({ text }) => text.split('\n')[0]),
    [
      'The Reviewer (task 1, round 1):',
      'The Architect (the whole card, round 2) decided:',
      'The Engineer (task 1, round 3):',
      'The Engineer (task 1, round 4):',
    ],
  );
});

test('a file sent up in the one more fix asks the user at once, with all that was tried', () => {
  const retried: CardEvent[] = [...AT_THE_USER, STOPPED, { kind: 'retried' }];
  const asked = stepAfter([...retried, { kind: 'round', ...accepted(roleAfter(retried), NEEDS_README) }]);
  assert.ok(asked.kind === 'ask-user', nameOf(asked));
  assert.equal(asked.what, 'The Engineer (task 1) needs a file outside the design, after a decision');
  assert.deepEqual(
    asked.tried.map(({ text }) => text.split('\n')[0]),
    [
      'The Reviewer (task 1, round 1):',
      'The Reviewer (task 1, round 2):',
      'The Tech lead (the whole card, round 2) decided:',
      'The Reviewer (task 1, round 3):',
      'The Engineer (task 1, round 4):',
    ],
  );
});

test('the failures that a decision was about are still told when the user answered during that decision', () => {
  const [decision, ...afterDecision] = AT_THE_USER.slice(-3);
  const deciding: CardEvent[] = [
    ...AT_THE_USER.slice(0, -3),
    STOPPED,
    { kind: 'user-answered', answer: 'Quote it.', comments: ['m1'] },
  ];
  assert.equal(nameOf(roleAfter(deciding)), 'tech-lead card r2');
  const asked = stepAfter([...deciding, decision, ...afterDecision]);
  assert.deepEqual(asked, stepAfter(AT_THE_USER));
});

test('a role that got stuck runs again in the same round, as often as the user moves the card to Ready', () => {
  const soFar = soFarOf(ENGINEER);
  const once: CardEvent[] = [...BEFORE_TASK_2, { kind: 'stopped', soFar }, { kind: 'retried' }];
  assert.equal(nameOf(roleAfter(once)), nameOf(ENGINEER));
  const later = { ...soFar, sessions: [...soFar.sessions, 's9'] } satisfies RoundSoFar;
  const twice = roleAfter([...once, { kind: 'stopped', soFar: later }, { kind: 'retried' }]);
  assert.deepEqual([nameOf(twice), twice.soFar], [nameOf(ENGINEER), withNewTries(later)]);
});

const BY_USER: CardEvent = { kind: 'others-committed', from: 'c1', to: 'c2' };
const STOPPED_BETWEEN_ROUNDS: CardEvent[] = [{ kind: 'stopped', soFar: null }, { kind: 'retried' }];
const TESTED_AND_CHECKED = ['merge-base', 'qa card r2', 'clear-scratch', 'check card r2', 'land'];

function orderUntilLanding(before: readonly CardEvent[]): string[] {
  const events = [...before];
  const order: string[] = [];
  while (order.at(-1) !== 'land') {
    assert.ok(order.length < 20, order.join(', '));
    const step = stepAfter(events);
    order.push(nameOf(step));
    if (step.kind === 'merge-base') events.push({ kind: 'base-merged' });
    if (step.kind === 'clear-scratch') events.push({ kind: 'scratch-cleared' });
    if (step.kind === 'run') {
      const isExpert = step.note?.reason === 'question';
      events.push(isExpert ? answers(step) : { kind: 'round', ...accepted(step) });
    }
  }
  return order;
}

test('code that others commit after the Check has passed is tested and checked again, with no Reviewer', () => {
  const checked = during('land', follow(twoTasks));
  assert.deepEqual(orderUntilLanding([...checked, ...STOPPED_BETWEEN_ROUNDS, BY_USER]), TESTED_AND_CHECKED);
});

test('code that others commit before QA has run is tested once', () => {
  const written = during('merge-base', follow(twoTasks));
  const order = ['merge-base', 'qa card r1', 'clear-scratch', 'check card r1', 'land'];
  assert.deepEqual(orderUntilLanding([...written, ...STOPPED_BETWEEN_ROUNDS, BY_USER]), order);
});

test('main is merged again before QA when others commit between that merge and QA', () => {
  const merged = during('qa card r1', follow(twoTasks));
  assert.equal(stepAfter([...merged, ...STOPPED_BETWEEN_ROUNDS, BY_USER]).kind, 'merge-base');
});

// Main is merged before a stopped card goes on with its Check.
for (const [judge, merges, afterwards] of [
  ['qa card r1', [], ['merge-base', 'qa card r2', 'clear-scratch', 'check card r1', 'land']],
  ['check card r1', [MAIN_MERGED], TESTED_AND_CHECKED],
] as const) {
  test(`${judge}, stopped while others commit code, ends its own round, and then QA and the Check look at that code`, () => {
    const before = during(judge, follow(twoTasks));
    const soFar = soFarOf(roleAfter(before));
    const goesOn: CardEvent[] = [
      ...before,
      { kind: 'stopped', soFar },
      { kind: 'user-answered', answer: REPLY, comments: ['m1'] },
      BY_USER,
    ];
    const step = roleAfter([...goesOn, ...merges]);
    assert.deepEqual([nameOf(step), answersTo(step)[0].answer, step.soFar], [judge, REPLY, withNewTries(soFar)]);
    assert.deepEqual(orderUntilLanding(goesOn), [...merges.map(() => 'merge-base'), judge, ...afterwards]);
  });

  test(`${judge} that asked the user gets the answer first, though others committed code meanwhile`, () => {
    const before = during(judge, follow(twoTasks));
    const asked = [...before, asks(roleAfter(before), 'user'), STOPPED];
    const goesOn: CardEvent[] = [...asked, { kind: 'user-answered', answer: REPLY, comments: ['m1'] }, BY_USER];
    const order = orderUntilLanding(goesOn);
    assert.deepEqual(order.slice(-1 - afterwards.length), [judge, ...afterwards]);
    const asker = roleAfter(judge.startsWith('check') ? [...goesOn, ...merges, { kind: 'scratch-cleared' }] : goesOn);
    assert.deepEqual([nameOf(asker), answersTo(asker)[0].answer], [judge, REPLY]);
  });
}

test('an expert that stopped while it answered the Check goes on, then the Check, and then the code of others is looked at', () => {
  const before = during('check card r1', follow(twoTasks));
  const asked = [...before, asks(roleAfter(before), 'architect')];
  const stop: CardEvent = { kind: 'stopped', soFar: soFarOf(roleAfter(asked)) };
  assert.deepEqual(orderUntilLanding([...asked, stop, { kind: 'retried' }, BY_USER]), [
    'architect card r2',
    'merge-base',
    'clear-scratch',
    'check card r1',
    ...TESTED_AND_CHECKED,
  ]);
});

test('commits of others belong to every round that was open then, and to no other', () => {
  const soFar = soFarOf(ENGINEER);
  const expert = roleAfter(ENGINEER_ASKED);
  const expertSoFar = soFarOf(expert);
  const events: CardEvent[] = [
    { kind: 'others-committed', from: 'a', to: 'b' },
    ...ENGINEER_ASKED,
    { kind: 'stopped', soFar: expertSoFar },
    { kind: 'retried' },
    BY_USER,
  ];
  for (const { startCommit } of [soFar, expertSoFar]) assert.deepEqual(commitsOfOthers(events, startCommit), [BY_USER]);
  assert.deepEqual(commitsOfOthers(events, 'the start of a round that never paused'), []);
});

function memoryFull(step: RoleStep, next: MemoryFull['next'] = 'fresh'): MemoryFull {
  const { role, task, round } = step;
  const soFar = step.soFar ?? soFarOf(step);
  return { kind: 'memory-full', worker: { role, task, round }, soFar, tip: 'full', tokens: 210_000, next };
}

const TASK_2_SPLIT = [planned(1, 'Haiku'), planned(2, 'Haiku'), planned(3, 'Opus')];
const splits = (techLead: RoleStep, into = 2): CardEvent => ({
  kind: 'answered',
  ...accepted(techLead, { fields: { answer: REPLY, plan: 'plan.md', tasks: '3', 'split-into': String(into) } }),
});
const ENGINEER_FULL = [...BEFORE_TASK_2, memoryFull(ENGINEER, 'split')];

test('a full Engineer on a task has the Tech lead split it, told the task, the size and the commits', () => {
  const step = roleAfter(ENGINEER_FULL);
  assert.deepEqual([nameOf(step), step.model, step.answers, step.soFar], ['tech-lead card r2', 'Opus', [], null]);
  assert.deepEqual(step.note, {
    reason: 'memory-full',
    from: 'watcher',
    to: 'tech-lead',
    about: ABOUT_ENGINEER,
    task: 2,
    tokens: 210_000,
    commits: 'before engineer 2 r1..full',
  });
});

test('a full Engineer that committed nothing gives the Tech lead no commits', () => {
  const full = { ...memoryFull(ENGINEER, 'split'), tip: soFarOf(ENGINEER).startCommit };
  const { note } = roleAfter([...BEFORE_TASK_2, full]);
  assert.ok(note?.reason === 'memory-full');
  assert.equal(note.commits, null);
});

test('after the split the Engineer goes on in the same round, from its start, with its model and its failed try', () => {
  const step = roleAfter([...ENGINEER_FULL, splits(roleAfter(ENGINEER_FULL))], TASK_2_SPLIT);
  assert.deepEqual(step, {
    ...ENGINEER,
    isFromSplit: true,
    answers: [{ ...TO_ENGINEER, from: 'tech-lead', questions: null, answer: REPLY, notes: null }],
    soFar: soFarOf(ENGINEER),
  });
});

test('what follows the split is the Engineer', () => {
  const progress = { plan: planWith(twoTasks), events: ENGINEER_FULL };
  const after = turnAfter(progress, nextStep(progress));
  assert.equal(after !== null && nameOf(after), 'engineer 2 r1');
});

test('a task whose Engineer is full is started', () => {
  assert.deepEqual(
    startedTasks({ plan: planWith(twoTasks), events: ENGINEER_FULL }).map(({ n }) => n),
    [1, 2],
  );
});

test('a Tech lead that splits a task may ask the Architect and the user, and then splits it', () => {
  const asksArchitect = [...ENGINEER_FULL, asks(roleAfter(ENGINEER_FULL), 'architect')];
  const asksUser = [...asksArchitect, answers(roleAfter(asksArchitect))];
  const waits = [...asksUser, asks(roleAfter(asksUser), 'user')];
  assert.equal(userQuestionAfter(waits).handoff.role, 'tech-lead');
  const told: CardEvent[] = [...waits, { kind: 'user-answered', answer: 'Split it.', comments: ['m1'] }];
  const techLead = roleAfter(told);
  assert.deepEqual([nameOf(techLead), techLead.note?.reason], ['tech-lead card r2', 'memory-full']);
  assert.deepEqual(
    answersTo(techLead).map(({ answer }) => answer),
    [REPLY, 'Split it.'],
  );
  assert.equal(nameOf(roleAfter([...told, splits(techLead)], TASK_2_SPLIT)), 'engineer 2 r1');
});

test('the Engineer that waits for a split counts as a role that waits', () => {
  assert.deepEqual(rolesThatWait(ENGINEER_FULL), ['engineer']);
  const architectAsks = [...ENGINEER_FULL, asks(roleAfter(ENGINEER_FULL), 'architect')];
  const question = userQuestionAfter([...architectAsks, asks(roleAfter(architectAsks), 'researcher')]);
  assert.deepEqual([question.askedOf, question.whyUser], ['user', TWO_HOPS]);
});

test('a split uses up none of the questions about its task', () => {
  const twice = askedAndAnswered(askedAndAnswered(BEFORE_TASK_2, 'architect'), 'architect');
  const full = [...twice, memoryFull(roleAfter(twice), 'split')];
  const goesOn = [...full, splits(roleAfter(full))];
  assert.equal(roleAfter([...goesOn, asks(roleAfter(goesOn), 'architect')]).role, 'architect');
});

test('a fresh session of a full role goes on in its round, told of all that happened there', () => {
  const answered = askedAndAnswered(during('reviewer 1 r2', FAILED_REVIEW), 'tech-lead');
  const reviewer = roleAfter(answered);
  const { answers: told, ...step } = roleAfter([...answered, memoryFull(reviewer)]);
  const { answers: before, ...asBefore } = reviewer;
  assert.deepEqual(step, asBefore);
  assert.equal(step.soFar?.failedTries.length, 1);
  assert.deepEqual(told.slice(0, -1), before);
  assert.deepEqual(told.at(-1), {
    reason: 'memory-full',
    to: 'reviewer',
    about: { role: 'reviewer', task: 1, round: 2 },
    tokens: 210_000,
    commits: 'before reviewer 1 r2..full',
  });
});

test('an expert that is full still has its question to answer', () => {
  const expert = roleAfter(ENGINEER_ASKED);
  const full = [...ENGINEER_ASKED, memoryFull(expert)];
  const fresh = roleAfter(full);
  assert.deepEqual([nameOf(fresh), fresh.note], [nameOf(expert), expert.note]);
  const engineer = roleAfter([...full, answers(fresh)]);
  assert.deepEqual([nameOf(engineer), engineer.answers.length], [nameOf(ENGINEER), 1]);
});

test('a Tech lead that is full while it splits a task goes on with the split', () => {
  const techLead = roleAfter(ENGINEER_FULL);
  const fresh = roleAfter([...ENGINEER_FULL, memoryFull(techLead)]);
  assert.deepEqual([nameOf(fresh), fresh.note, fresh.answers.length], [nameOf(techLead), techLead.note, 1]);
});

test('a full Check goes on as the Check, in the same round', () => {
  const events = during('check card r1', follow(twoTasks));
  assert.equal(nameOf(roleAfter([...events, memoryFull(roleAfter(events))])), 'check card r1');
});

for (const [what, events] of [
  ['the Tech lead starts on the split', ENGINEER_FULL],
  ['the fresh session starts', [...ENGINEER_ASKED, memoryFull(roleAfter(ENGINEER_ASKED))]],
] satisfies [string, CardEvent[]][]) {
  test(`a card that stops before ${what} has the same next step`, () => {
    const before = roleAfter(events);
    assert.deepEqual(roleAfter([...events, { kind: 'stopped', soFar: null }]), before);
    const goesOn = roleAfter([...events, { kind: 'stopped', soFar: null }, { kind: 'claude-back' }]);
    assert.deepEqual(goesOn, before);
  });
}

test('commits that others make after a full memory belong to that round', () => {
  const { startCommit } = soFarOf(ENGINEER);
  assert.deepEqual(commitsOfOthers([...ENGINEER_FULL, BY_USER], startCommit), [BY_USER]);
});

test('QA that was full ends its own round before the code of others is looked at', () => {
  const before = during('qa card r1', follow(twoTasks));
  const events = [...before, memoryFull(roleAfter(before)), ...STOPPED_BETWEEN_ROUNDS, BY_USER];
  assert.deepEqual(orderUntilLanding(events).slice(0, 3), ['qa card r1', 'merge-base', 'qa card r2']);
});

test('a full memory between two failed fixes leaves what comes now as it was', () => {
  const walk = follow(twoTasks, {
    rounds: { 'reviewer 1 r1': found(blockingFinding('R1')), 'reviewer 1 r2': STILL_R1 },
  });
  const events = during('engineer 1 r2', walk);
  const [fix, review] = walk.events.slice(events.length);
  const full = [...events, memoryFull(roleAfter(events), 'split')];
  const goesOn = [...full, splits(roleAfter(full))];
  assert.equal(whatNow(goesOn, 'reviewer', 1), 'fix');
  assert.equal(whatNow([...events, fix, review], 'reviewer', 1), 'decide');
  assert.equal(whatNow([...goesOn, fix, review], 'reviewer', 1), 'decide');
});

test('a lost place while the Tech lead splits a task asks the Architect, and then the Tech lead goes on', () => {
  const lost = [...ENGINEER_FULL, UNCLEAR];
  const looked = [...lost, answers(lookAfter(lost), FOUND)];
  assert.deepEqual([withoutOpenLook(lost), withoutOpenLook(ENGINEER_FULL)], [ENGINEER_FULL, ENGINEER_FULL]);
  const techLead = roleAfter(looked);
  assert.deepEqual([nameOf(techLead), techLead.note?.reason], ['tech-lead card r2', 'memory-full']);
});

for (const [what, events, message] of [
  [
    'a full memory of a role that is not the one asked',
    [...ENGINEER_ASKED, memoryFull(ENGINEER)],
    'the role engineer filled its memory, but temper was waiting for: architect',
  ],
  [
    'a split for a role on the whole card',
    [...BEFORE_TASK_2, memoryFull({ ...ENGINEER, task: 'card' }, 'split')],
    'The Engineer (the whole card, round 1) is on no task of the plan, so there is none to split',
  ],
] satisfies [string, CardEvent[], string][]) {
  test(`${what} is a mistake in temper`, () => {
    assert.throws(() => talkIn(events), { message });
  });
}

const HISTORIES = 20_000;
// Writing and reading a whole card at each step is slow.
const HISTORIES_FROM_THE_CARD = 100;
const MOST_STEPS_ALONE = 400;
// Later ones would hide a loop, as each word of the user starts the count again.
const STOPS_AND_QUESTIONS_UNTIL = 120;
const ANSWER_KINDS: CommentAnswer['kind'][] = ['change', 'no change', 'unclear'];
const LANDING_FAILURES: LandingFailure[] = [GATE_FAILED, CI_FAILED, CONFLICT];

function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

type Chance = { happens: (share: number) => boolean; oneOf: <T>(choices: readonly T[]) => T };

function chanceFrom(seed: number): Chance {
  const random = randomFrom(seed);
  return {
    happens: (share) => random() < share,
    oneOf: (choices) => choices[Math.floor(random() * choices.length)],
  };
}

function randomOutcome({ role, note }: RoleStep, { happens, oneOf }: Chance): Outcome {
  if (note?.reason === 'decision-needed') return { fields: { answer: ANSWER } };
  if (role === 'tech-lead' && note?.reason === 'changes-requested') {
    return answersComments(...note.comments.map(() => oneOf(ANSWER_KINDS)));
  }
  if (role === 'engineer') {
    if (note?.reason === 'changes-requested') return {};
    if (note?.reason === 'ci-failed' && happens(0.3)) return NOTHING_TO_FIX;
    return note !== null && happens(0.2) ? NEEDS_README : {};
  }
  if (!happens(0.3)) return {};
  if (role === 'qa') return oneOf([testedAs('fail', 'pass'), testedAs('pass', 'fail'), testedAs('fail', 'fail')]);
  if (role === 'check') return asksFor(oneOf(['architect', 'tech-lead']), 'K1');
  if (role === 'tech-writer') return found(blockingFinding('W1'));
  if (role === 'reviewer') return oneOf([found(blockingFinding('R1')), STILL_R1]);
  return {};
}

function isOnTask({ role, task }: RoleStep): boolean {
  return role === 'engineer' && task !== 'card';
}

function planAfter(plan: PlanTask[], event: CardEvent, step: Step): PlanTask[] {
  if (event.kind !== 'answered' || step.kind !== 'run' || step.note?.reason !== 'memory-full') return plan;
  const { task } = step.note;
  const later = plan.slice(task).map((one) => ({ ...one, n: one.n + 1 }));
  return [...plan.slice(0, task), planned(task + 1, 'Sonnet'), ...later];
}

function saidByUser({ oneOf }: Chance): CardEvent {
  return oneOf([{ kind: 'retried' }, { kind: 'user-answered', answer: REPLY, comments: ['m1'] }]);
}

function randomEvent(step: Step, chance: Chance, canAsk: boolean): CardEvent | null {
  switch (step.kind) {
    case 'ask-user':
    case 'ask-question':
      return chance.happens(0.3) ? null : saidByUser(chance);
    case 'merge-base':
      return { kind: 'base-merged' };
    case 'clear-scratch':
      return { kind: 'scratch-cleared' };
    case 'land':
      return chance.happens(0.6)
        ? { kind: 'ready-to-merge' }
        : { kind: 'landing-failed', failure: chance.oneOf(LANDING_FAILURES) };
    case 'run':
      if (canAsk && chance.happens(0.25))
        return asks(step, chance.oneOf(mayAsk(step.role, { note: step.note, docsOnly: false, cardType: 'story' })));
      if (canAsk && chance.happens(0.1)) return memoryFull(step, isOnTask(step) ? 'split' : 'fresh');
      if (step.note?.reason === 'question') return answers(step);
      if (step.note?.reason === 'memory-full') return splits(step);
      if (step.role === 'check' && chance.happens(0.2)) {
        return { kind: 'gate-in-doubt', ...accepted(step, asksFor('architect', 'K1')) };
      }
      return { kind: 'round', ...accepted(step, randomOutcome(step, chance)) };
    case 'drop-piece':
    case 'wait-for-sub-ticket':
    case 'end-run':
      throw new Error(`no card of these histories is split or an Initiative, but temper came to ${step.kind}`);
  }
}

// The role that stopped goes on with the same job, whatever the user says.
function stopAndGoOn(step: RoleStep, events: CardEvent[], plan: Progress['plan'], chance: Chance): void {
  const soFar = chance.happens(0.5) ? soFarOf(step) : null;
  events.push({ kind: 'stopped', soFar }, saidByUser(chance));
  const isInRound = (soFar ?? step.soFar) !== null;
  if (isInRound && chance.happens(0.5)) events.push(BY_USER);
  if (step.role === 'check') {
    assert.equal(nextStep({ plan, events }).kind, 'merge-base');
    events.push(MAIN_MERGED);
  }
  const next = nextStep({ plan, events });
  assert.ok(next.kind === 'run', next.kind);
  assert.deepEqual([nameOf(next), next.note], [nameOf(step), step.note]);
}

type CardHistory = { events: CardEvent[]; comments: string[]; shown: Set<string>; built: Set<string> };

function maybeComment({ events, comments }: CardHistory, chance: Chance): void {
  if (!chance.happens(0.3)) return;
  const text = `comment ${comments.length + 1}`;
  comments.push(text);
  events.push(commented({ id: `comment-${comments.length}`, author: 'ana', text, place: null }));
}

// Comments can come while GitHub's checks run, after they passed or failed, and again before anybody read the first.
function land(history: CardHistory, step: Step, chance: Chance, isEarly: boolean): 'over' | 'goes on' {
  const { events } = history;
  if (isEarly) maybeComment(history, chance);
  const outcome = randomEvent(step, chance, isEarly);
  assert.ok(outcome !== null);
  events.push(outcome);
  if (isEarly) maybeComment(history, chance);
  if (isEarly) maybeComment(history, chance);
  if (events.at(-1)?.kind !== 'ready-to-merge') return 'goes on';
  if (commentsToRead(events) === null) return 'over';
  events.push(STOPPED, { kind: 'retried' });
  return 'goes on';
}

function noteWhatIsShown({ shown, built }: CardHistory, { role, note }: RoleStep): void {
  if (note?.reason !== 'changes-requested') return;
  for (const { text } of note.comments) (role === 'tech-lead' ? shown : built).add(text);
}

function changesAskedForIn(event: CardEvent, step: Step): string[] {
  if (event.kind !== 'round' || step.kind !== 'run' || step.note?.reason !== 'changes-requested') return [];
  const changed = commentAnswersIn(event.handoff).filter(({ kind }) => kind === 'change');
  return step.note.comments.filter(({ n }) => changed.some((answer) => answer.n === n)).map(({ text }) => text);
}

const isBetweenRounds = (step: Step) =>
  step.kind === 'run' ? step.soFar === null : step.kind !== 'ask-user' && step.kind !== 'ask-question';
const isByUser = ({ kind }: CardEvent) => kind === 'retried' || kind === 'user-answered';

function playHistory(seed: number): Step['kind'] {
  const chance = chanceFrom(seed);
  const history: CardHistory = { events: [], comments: [], shown: new Set(), built: new Set() };
  const { events, comments, shown, built } = history;
  const toBuild = new Set<string>();
  let newestPlan = twoTasks;
  while (events.length - events.findLastIndex(isByUser) <= MOST_STEPS_ALONE) {
    const isPlanned = events.some((event) => event.kind === 'round' && event.handoff.role === 'tech-lead');
    const plan = isPlanned ? planWith(newestPlan) : null;
    const step = nextStep({ plan, events });
    if (seed <= HISTORIES_FROM_THE_CARD) assertGoesOnTheSame({ plan, events });
    const isEarly = events.length < STOPS_AND_QUESTIONS_UNTIL;
    if (step.kind === 'run') noteWhatIsShown(history, step);
    if (isEarly && step.kind === 'run' && chance.happens(0.05)) stopAndGoOn(step, events, plan, chance);
    if (isEarly && isBetweenRounds(step) && chance.happens(0.05)) {
      events.push(STOPPED, saidByUser(chance), BY_USER);
      continue;
    }
    if (step.kind === 'land') {
      if (land(history, step, chance, isEarly) === 'goes on') continue;
      assert.deepEqual([...shown], comments, 'the Tech lead has seen every comment');
      assert.deepEqual([...built], [...toBuild], 'the Engineer has got every change, and nothing else');
      return step.kind;
    }
    const event = randomEvent(step, chance, isEarly);
    if (event === null) return step.kind;
    events.push(event);
    newestPlan = planAfter(newestPlan, event, step);
    for (const text of changesAskedForIn(event, step)) toBuild.add(text);
    if (step.kind === 'ask-user') assert.equal(nextStep({ plan, events }).kind, 'run', 'the user has said what to do');
  }
  throw new Error(`no end after ${MOST_STEPS_ALONE} steps without the user`);
}

test(`${HISTORIES} random histories with questions, full memories, stops, retries, gates in doubt, comments and commits of others each end at landing or at the user`, () => {
  const endings = new Set<Step['kind']>();
  for (let seed = 1; seed <= HISTORIES; seed++) {
    try {
      endings.add(playHistory(seed));
    } catch (cause) {
      throw new Error(`the history of seed ${seed} went wrong`, { cause });
    }
  }
  assert.deepEqual([...endings].sort(), ['ask-question', 'ask-user', 'land']);
});
