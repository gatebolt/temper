import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCS_ONLY } from '../lib/team/core/decisions/pipeline.ts';
import type { Counters } from '../lib/team/core/decisions/types.ts';
import { COUNTERS, done, PLANNED, R1, TASK_3, fixed } from './helpers/team-cards.ts';
import {
  answered,
  assertBlocks,
  CLAIMED,
  kinds,
  MOVED_TO_READY,
  PARKED,
  sessionOf,
  textOf,
} from './helpers/team-decision.ts';
import {
  answers,
  asks,
  change,
  crash,
  finds,
  finish,
  openScene,
  play,
  readBy,
  workerIn,
  writes,
  type Scene,
} from './helpers/team-scene.ts';
import { ENGINEER_WAITING } from './helpers/team-walk.ts';

const OWN_FILE = 'Should the token have its own file?';
const YES = 'yes, give it its own file';
const engineerAtWork = (counters: Partial<Counters> = {}): Scene =>
  openScene({ handoffs: PLANNED }, { ...COUNTERS, ...counters });
const architectAsked = (): Scene => finish(engineerAtWork(), asks('architect', OWN_FILE));
const researcherAsked = (): Scene => finish(architectAsked(), asks('researcher', 'Is it safe?'));

function commentsOf({ last }: Scene): string[] {
  return last.actions.flatMap((action) => (action.kind === 'comment' ? [action.text] : []));
}

function waitingRoles({ last }: Scene): string[] {
  return last.counters.waiting.map(({ session }) => session.role);
}

test('a question starts the person it names, with the note as agreed', () => {
  const asked = architectAsked();
  assert.equal(workerIn(asked), 'architect card r2');
  assert.deepEqual(readBy(asked), [
    'Question:',
    'from: engineer',
    'to: architect',
    'about: task 1, round 1',
    `question: ${OWN_FILE}`,
  ]);
  assert.deepEqual(waitingRoles(asked), ['engineer']);
});

test('an answer starts the role that asked, with the note as agreed', () => {
  const answered = finish(architectAsked(), answers(YES));
  assert.equal(workerIn(answered), 'engineer 1 r1');
  assert.deepEqual(readBy(answered), [
    'Answer:',
    'from: architect',
    'to: engineer',
    'about: task 1, round 1',
    `question: ${OWN_FILE}`,
    `answer: ${YES}`,
  ]);
  assert.deepEqual([waitingRoles(answered), answered.last.counters.unreadAnswers], [[], []]);
});

test('the card shows who asked whom and who answered whom', () => {
  const asked = architectAsked();
  assert.ok(commentsOf(asked).includes(`Engineer asked the Architect: ${OWN_FILE}`));
  assert.ok(commentsOf(finish(asked, answers(YES))).includes(`Architect answered the Engineer: ${YES}`));
});

test('two questions in one handoff are listed in the comment, and count as one', () => {
  const asked = finish(engineerAtWork(), asks('architect', 'One?', 'Two?'));
  assert.ok(commentsOf(asked).includes('Engineer asked the Architect:\n- One?\n- Two?'));
  assert.deepEqual(asked.last.counters.questions, { card: 0, tasks: { 1: 1 } });
});

test('an expert asks one more expert, and the answers come back down in order', () => {
  const asked = researcherAsked();
  assert.equal(workerIn(asked), 'researcher card r1');
  assert.deepEqual(readBy(asked).slice(1, 4), ['from: architect', 'to: researcher', 'about: task 1, round 1']);
  assert.deepEqual(waitingRoles(asked), ['engineer', 'architect']);
  const back = finish(asked, writes());
  assert.deepEqual(readBy(back), [
    'Answer:',
    'from: researcher',
    'to: architect',
    'about: task 1, round 1',
    'question: Is it safe?',
    'answer: pg-boss',
    '',
    'Question:',
    'from: engineer',
    'to: architect',
    'about: task 1, round 1',
    `question: ${OWN_FILE}`,
  ]);
  assert.equal(workerIn(finish(back, answers(YES))), 'engineer 1 r1');
});

test('a question to the user blocks the card with the question and how to answer', () => {
  const asked = finish(engineerAtWork(), asks('user', '15 or 30 days?'));
  assert.equal(
    textOf(asked.last, 'block'),
    [
      'from: engineer',
      'to: user',
      'about: task 1, round 1',
      'question: 15 or 30 days?',
      'What you can do:',
      '  A: comment "Answer: ..." with your answer (recommended)',
      '  B: move the card to Backlog to leave it for later',
    ].join('\n'),
  );
  assert.deepEqual(asked.last.counters.questions, COUNTERS.questions);
  assert.deepEqual(readBy(play(asked, answered('30 days'))), [
    'Answer:',
    'from: user',
    'to: engineer',
    'about: task 1, round 1',
    'question: 15 or 30 days?',
    'answer: 30 days',
  ]);
});

test('a card moved to Ready with its question unanswered tells the asker so', () => {
  const asked = finish(engineerAtWork(), asks('user', '15 or 30 days?'), { savedCommit: 'saved1' });
  assert.deepEqual(readBy(play(asked, MOVED_TO_READY)).slice(-3), [
    'attempt: 1 of 2',
    'why: it got no answer to: 15 or 30 days?',
    'saved work: saved1',
  ]);
});

test('a third hop goes to the user, saying why', () => {
  const asked = finish(finish(engineerAtWork(), asks('tech-lead', 'In task 1?')), asks('architect', OWN_FILE));
  const third = finish(asked, asks('researcher', 'Is it safe?'));
  assertBlocks(third.last, /^from: architect$/m);
  assertBlocks(
    third.last,
    /^This was for the Researcher, but 2 roles are already waiting for an answer, so it comes to you\.$/m,
  );
  assert.deepEqual(waitingRoles(third), ['engineer', 'tech-lead', 'architect']);
  assert.equal(workerIn(play(third, answered('yes'))), 'architect card r2');
});

test('a question to a role that is waiting goes to the user, saying why', () => {
  const lead = { ...sessionOf(engineerAtWork().last), role: 'architect', task: 'card' } as const;
  const waiting = [{ ...ENGINEER_WAITING, session: lead }];
  const running = sessionOf(engineerAtWork().last);
  const scene = { ...engineerAtWork() };
  scene.last = { ...scene.last, counters: { ...COUNTERS, waiting, running } };
  assertBlocks(
    finish(scene, asks('architect', OWN_FILE)).last,
    /^This was for the Architect, but the Architect is itself waiting for an answer, so it comes to you\.$/m,
  );
});

test('the fourth question about a task goes to the user, saying why, and an answer resets the count', () => {
  const third = finish(engineerAtWork({ questions: { card: 3, tasks: { 1: 2, 2: 3 } } }), asks('architect', OWN_FILE));
  assert.equal(workerIn(third), 'architect card r2');
  const fourth = finish(finish(third, answers(YES)), asks('architect', 'And the key?'));
  assertBlocks(
    fourth.last,
    /^This was for the Architect, but 3 questions about task 1 were already asked, so it comes to you\.$/m,
  );
  const again = play(fourth, answered('no'));
  assert.deepEqual(readBy(again).slice(-2), ['question: And the key?', 'answer: no']);
  assert.equal(workerIn(finish(again, asks('architect', 'And the salt?'))), 'architect card r2');
});

test('the fourth question about the whole card goes to the user', () => {
  const lead = (card: number): Scene =>
    openScene({ handoffs: [PLANNED[0]], plan: null }, { ...COUNTERS, questions: { card, tasks: { 1: 3 } } });
  assert.equal(workerIn(finish(lead(2), asks('architect', OWN_FILE))), 'architect card r2');
  assertBlocks(finish(lead(3), asks('architect', OWN_FILE)).last, /3 questions about the whole card/);
});

test('an expert asked about a task counts its own question for that task', () => {
  assert.deepEqual(researcherAsked().last.counters.questions, { card: 0, tasks: { 1: 2 } });
});

test('an expert that crashed is tried again with its question, and the asker stays underneath', () => {
  const again = crash(architectAsked());
  assert.equal(readBy(again)[0], 'Retry:');
  assert.equal(readBy(again).at(-1), `question: ${OWN_FILE}`);
  const blocked = crash(again);
  assertBlocks(blocked.last, /tries of the Architect failed/);
  const answeredByUser = play(blocked, answered('try the docs'));
  assert.equal(workerIn(answeredByUser), 'architect card r2');
  assert.equal(readBy(finish(answeredByUser, answers(YES))).at(-1), `answer: ${YES}`);
});

test('an expert parked at work is started again, and its answer still reaches the asker', () => {
  const asked = architectAsked();
  const parked = play(asked, PARKED);
  const stopped = finish({ ...parked, last: { ...parked.last, actions: asked.last.actions } }, () => null, {
    end: { kind: 'stopped' },
  });
  const ready = play(stopped, MOVED_TO_READY);
  assert.equal(workerIn(ready), 'architect card r2');
  assert.equal(workerIn(finish(ready, answers(YES))), 'engineer 1 r1');
});

test('an expert that the cost limit held back starts with its question once the limit is raised', () => {
  const blocked = finish(change(engineerAtWork(), { costLimitUsd: 5, costUsd: 5 }), asks('architect', OWN_FILE));
  assertBlocks(blocked.last, /limit is/);
  const raised = play(change(blocked, { costLimitUsd: 9 }), MOVED_TO_READY);
  assert.equal(workerIn(raised), 'architect card r2');
  assert.equal(readBy(raised)[0], 'Question:');
});

test('an answer held back by the cost limit reaches the asker once the limit is raised', () => {
  const blocked = finish(change(architectAsked(), { costLimitUsd: 5, costUsd: 5 }), answers(YES));
  assertBlocks(blocked.last, /limit is/);
  const raised = play(change(blocked, { costLimitUsd: 9 }), MOVED_TO_READY);
  assert.deepEqual([workerIn(raised), readBy(raised).at(-1)], ['engineer 1 r1', `answer: ${YES}`]);
});

const USAGE_LIMIT = { end: { kind: 'usage-limit', resetsAt: null } } as const;

test('a question before a usage limit is asked once the card is claimed again', () => {
  const paused = finish(engineerAtWork(), asks('architect', OWN_FILE), USAGE_LIMIT);
  assert.equal(kinds(paused.last).at(-1), 'pause');
  const claimed = play(paused, CLAIMED);
  assert.deepEqual([workerIn(claimed), readBy(claimed)[0]], ['architect card r2', 'Question:']);
});

test('a question to the user before a usage limit pauses the watcher and still blocks the card', () => {
  const paused = finish(engineerAtWork(), asks('user', OWN_FILE), USAGE_LIMIT);
  assert.deepEqual(kinds(paused.last), ['comment', 'pause', 'block']);
});

test('an answer before a usage limit reaches the asker once the card is claimed again', () => {
  const claimed = play(finish(architectAsked(), answers(YES), USAGE_LIMIT), CLAIMED);
  assert.deepEqual([workerIn(claimed), readBy(claimed).at(-1)], ['engineer 1 r1', `answer: ${YES}`]);
});

test('an asker that is a second-round Reviewer still has its findings to answer after the answer', () => {
  const handoffs = [
    ...PLANNED,
    done('engineer', 1, 1),
    done('reviewer', 1, 1, undefined, [R1]),
    done('engineer', 1, 2),
  ];
  const asked = finish(openScene({ handoffs }), asks('architect', OWN_FILE));
  const back = finish(asked, answers(YES));
  assert.equal(workerIn(back), 'reviewer 1 r2');
  assert.equal(readBy(back)[0], 'Answer:');
  assert.equal(readBy(back).at(-1), '- blocking: R1 lib/export/csv.ts:12 no quotes');
  assert.equal(workerIn(finish(back, finds([], [fixed(R1)]))), 'engineer 2 r1');
});

test('an answer that adds a task leaves the asker at work, and the new task is built after it', () => {
  const asked = finish(engineerAtWork(), asks('tech-lead', 'Where does the quoting go?'));
  const plan = [...(asked.facts.plan ?? []).slice(0, 1), TASK_3];
  const replanned = writes({ ...PLANNED[1].fields, answer: 'in a task of its own' });
  const back = finish(change(asked, { plan }), replanned);
  assert.equal(workerIn(back), 'engineer 1 r1');
  assert.equal(workerIn(finish(finish(back, writes()), finds([]))), 'engineer 3 r1');
});

test('the whole team starts with the answer once the user takes a wrong docs-only label off', () => {
  const question = 'pnpm start does not exist yet. A: take docs-only off. B: leave it.';
  const chore = openScene({ type: 'chore', labels: [DOCS_ONLY], plan: null });
  const asked = finish(chore, asks('user', question));
  const whole = play(change(asked, { labels: [] }), answered('A'));
  assert.equal(workerIn(whole), 'architect card r1');
  assert.deepEqual(readBy(whole).slice(-2), [`question: ${question}`, 'answer: A']);
});

test('an answer to another block does not hide the question that is still open', () => {
  const asked = finish(engineerAtWork(), asks('user', '15 or 30 days?'));
  const atLimit = play(change(asked, { costLimitUsd: 5, costUsd: 5 }), MOVED_TO_READY);
  assertBlocks(atLimit.last, /limit is/);
  const told = readBy(play(change(atLimit, { costLimitUsd: 9 }), answered('I raised it')));
  assert.ok(told.includes('why: it got no answer to: 15 or 30 days?'));
  assert.equal(told.at(-1), 'answer: I raised it');
});
