import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { before, test } from 'node:test';
import { COMMENT_MAX, MOVE_MARKER } from '../lib/board.ts';
import { AS_STORY } from '../lib/team/core/decisions/built-as.ts';
import { troubleWith } from '../lib/team/core/decisions/claude-trouble.ts';
import { cutOff } from '../lib/team/core/decisions/cut-off.ts';
import type { Step } from '../lib/team/core/decisions/next-step.ts';
import { subTicketNeeded } from '../lib/team/core/decisions/piece-steps.ts';
import type { OpenQuestion } from '../lib/team/core/decisions/questions.ts';
import type { RoleStep } from '../lib/team/core/decisions/role-step.ts';
import * as stops from '../lib/team/core/decisions/stops.ts';
import { questionAboutComment } from '../lib/team/core/decisions/comment-stops.ts';
import * as testStops from '../lib/team/core/decisions/test-stops.ts';
import * as typeStops from '../lib/team/core/decisions/type-stops.ts';
import type { WayOn } from '../lib/team/core/decisions/ways-on.ts';
import type { Run } from '../lib/team/core/project/run-table.ts';
import { handoffName } from '../lib/team/core/handoff-name.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { aboutText } from '../lib/team/core/parties.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import {
  ANSWER_STEP,
  needsYouText,
  wayOnIn,
  type Choice,
  type NeedsYou,
  type OnTheCard,
} from '../lib/team/core/ticket/needs-you.ts';
import type {
  FailedHow,
  FailedTry,
  Note,
  Party,
  QuestionHandoff,
  RetryNote,
  Role,
  SettledResult,
  TaskRef,
} from '../lib/team/core/types.ts';
// @ts-expect-error plain JavaScript
import { cardRepo, commitFiles, git } from './helpers/card-repo.mjs';
import { startLines } from './helpers/handoff-text.ts';
// @ts-expect-error plain JavaScript
import { sealProcessEnv } from './helpers/hermetic.mjs';

before(sealProcessEnv);

const { questionForUser, failedTwice, memoryFullAgain, stopAfter, stopped, whatWasTried } = stops;
const { clashProblem, typeProblem, whyNotBuildable, withoutKnownType } = typeStops;
const BRANCH = 'feat/TEMPER-7-export';
const PLAN = 'plan: .scratch/export-csv/plan.md';
const DIED: SettledResult = { kind: 'died', isCrash: false };
const ON: OnTheCard = { card: 'KAN-1: Export to CSV', builtSoFar: 'Nothing yet.' };
const CANNOT_TELL =
  "temper can't tell from here. Look at the card's branch, and at its PROGRESS comment if it has one.";
const READY = 'Move the card to Ready';
const START_AGAIN: Choice = {
  want: 'Start again with a new card',
  steps: [
    'Make a new card with the same type and description, and with the label `docs-only` if this card has it',
    'Move the new card to Ready',
  ],
  then: "temper builds the new card from the start. This card's branch keeps its commits.",
};
const NOTES_OUT =
  'git fetch origin HEAD && git restore --source=$(git merge-base HEAD FETCH_HEAD) --staged --worktree :/.scratch';
const PROJECT = 'project/KAN-1-ship-it';
const FINISH_FROM: Choice = {
  want: 'Finish it yourself',
  steps: [
    `Take the branch ${BRANCH} in your own clone, not on the watcher's machine, as a role can write git hooks there`,
    `If \`.scratch/\` on the branch still has temper's notes, put it back as it is on main: run \`${NOTES_OUT}\`, then commit and push`,
    'Finish the work, commit it and push it',
    'If the pull request is a draft, mark it ready. If there is no open pull request, open one',
    'Merge it, and leave the card in Blocked. If you opened the pull request yourself, move the card to Done instead',
  ],
  then: 'temper moves the card to Done when you merge a pull request that it knows.',
};
const FINISH_YOURSELF: Choice = {
  want: 'Finish it yourself',
  steps: [`Finish the work on the branch ${BRANCH} in your own clone. temper's README says how`],
  then: 'temper builds nothing more on this card.',
};
const BUILD_IT_YOURSELF: Choice = {
  want: 'Build it yourself',
  steps: ['Run /temper:work in your own clone'],
  then: 'temper builds nothing on this card.',
};
const FOR_LATER: Choice = {
  want: 'Leave it for later',
  steps: ['Move this card to Backlog'],
  then: 'temper does nothing with this card until you move it to Ready.',
};
const waysToAnswer = (who: string, withoutAnswer: string): Choice[] => [
  {
    want: 'Answer',
    steps: ['Comment `Answer: …` on this card, with your answer in place of the dots'],
    then: `${who} goes on with your answer.`,
  },
  { want: 'Go on without an answer', steps: [READY], then: `${who} ${withoutAnswer}.` },
  FOR_LATER,
];
const answerChoices = (who: string) => [...waysToAnswer(who, 'tries again'), FINISH_YOURSELF, START_AGAIN];
const readyChoices = (who: string, first = 'Put the cause right, if there is something to put right'): Choice[] => [
  { want: 'Go on with the card', steps: [first, READY], then: `${who} goes on where it stopped.` },
  FOR_LATER,
  FINISH_YOURSELF,
  START_AGAIN,
];

function stepOf(role: Role): RoleStep {
  const task: TaskRef = role === 'engineer' || role === 'reviewer' ? 1 : 'card';
  return {
    kind: 'run',
    role,
    task,
    round: 1,
    model: 'Sonnet',
    reason: 'it fits',
    note: null,
    decision: null,
    reviewed: null,
    answers: [],
    isFromSplit: false,
    isWithoutTests: false,
    docsCriteria: [],
    cardSplit: null,
    builtAs: AS_STORY,
    rootCause: null,
    leftOpen: null,
    soFar: null,
  };
}

function stopFor(role: Role, result: SettledResult, errorText = '') {
  return stopAfter(stepOf(role), result, errorText, BRANCH);
}

function example(role: Role, at: number, edit = (text: string) => text): SettledResult {
  const { text, facts, task, round } = ROLE_SPECS[role].examples[at];
  return accepted(readHandoff(handoffName({ task, role, round, sessionId: 's1' }), edit(text), facts));
}

function accepted(handoff: ReturnType<typeof readHandoff>): SettledResult {
  assert.ok(!('refused' in handoff), JSON.stringify(handoff));
  return { kind: 'accepted', handoff, failedGates: [] };
}

function report(role: Role, start: { to?: Party }, lines: string[]): SettledResult {
  const { facts, task, round } = ROLE_SPECS[role].examples[0];
  const about = aboutText({ role: null, task, round });
  const text = [...startLines(role, { ...start, about }), ...lines, 'done'].join('\n');
  return accepted(readHandoff(handoffName({ task, role, round, sessionId: 's1' }), text, facts));
}

function decisionBy(role: 'architect' | 'tech-lead', ...lines: string[]): SettledResult {
  const about = { role: 'engineer', task: 1, round: 3 } as const;
  const note: Note = {
    from: 'watcher',
    to: role,
    about,
    reason: 'decision-needed',
    mayMakeCard: false,
    why: 'R1 is open',
    open: ['R1'],
  };
  const text = [...startLines(role, { about: aboutText(about) }), 'answer: Quote it.', ...lines, 'done'].join('\n');
  const name = handoffName({ task: 'card', role, round: 2, sessionId: 's1' });
  return accepted(readHandoff(name, text, { ...ROLE_SPECS[role].examples[0].facts, note }));
}

function fenced(...lines: string[]): string {
  return ['```text', ...lines, '```'].join('\n');
}

const blockingCheck = (text: string) =>
  text
    .replace('verdict: clean', 'verdict: blocking\nask: architect')
    .replace('- minor: K1', '- blocking: K1 lib/export/rows.ts:8');
const passedQa = (text: string) => text.replace('result: fail', 'result: pass').replace('- C2 fail', '- C2 pass');

test('a stop names the round that ended', () => {
  const needs = stopAfter({ ...stepOf('engineer'), round: 3 }, DIED, '', BRANCH);
  assert.equal(needs?.happened, 'The Engineer (task 1, round 3) stopped before it was done, and gave no error.');
});

for (const [role, result] of [
  ['architect', example('architect', 0)],
  ['tech-lead', example('tech-lead', 0)],
  ['engineer', example('engineer', 0)],
  ['reviewer', example('reviewer', 1)],
  ['tech-writer', example('tech-writer', 1)],
  ['qa', example('qa', 0, passedQa)],
  ['check', example('check', 0)],
] satisfies [Role, SettledResult][]) {
  test(`the card goes on after a clean ${role}`, () => {
    assert.equal(stopFor(role, result), null);
  });
}

for (const [what, role, result] of [
  ['a blocking Reviewer', 'reviewer', example('reviewer', 0)],
  ['a blocking Tech writer', 'tech-writer', example('tech-writer', 0)],
  ['a blocking Check', 'check', example('check', 0, blockingCheck)],
  ['a failed QA', 'qa', example('qa', 0)],
] satisfies [string, Role, SettledResult][]) {
  test(`${what} does not stop the card, as a fix can follow`, () => {
    assert.equal(stopFor(role, result), null);
  });
}

for (const role of ['architect', 'tech-lead'] as const) {
  test(`the card goes on after a decision of the ${role} that changes nothing else`, () => {
    assert.equal(stopFor(role, decisionBy(role)), null);
  });
}

for (const [what, result] of [
  ['a first plan that splits the card', example('tech-lead', 1)],
  [
    'a first plan that splits a card of 13 points',
    example('tech-lead', 1, (text) => text.replace('points: 8', 'points: 13')),
  ],
  [
    'a decision that splits the card',
    decisionBy(
      'tech-lead',
      'points: 8',
      PLAN,
      'tasks: 1',
      'split:',
      '- 5 points — Export — C1',
      '- 3 points — Import — C2',
    ),
  ],
] satisfies [string, SettledResult][]) {
  test(`the card goes on after ${what}`, () => {
    assert.equal(stopFor('tech-lead', result), null);
  });
}

const PLAN_PIECE: Note = {
  from: 'watcher',
  to: 'tech-lead',
  about: { role: null, task: 'card', round: 3 },
  reason: 'plan-piece',
  name: 'Import',
  criteria: ['C2'],
  ticket: null,
};
const QUESTION: Note = {
  from: 'engineer',
  to: 'tech-lead',
  about: { role: 'engineer', task: 2, round: 1 },
  reason: 'question',
  questions: ['Which columns?'],
};
const CARD_SPLIT: RetryNote = {
  reason: 'card-split',
  to: 'tech-lead',
  about: { role: 'tech-lead', task: 'card', round: 3 },
  pieces: [
    { name: 'Export', criteria: ['C1'], ticket: null, isLeftOut: false },
    { name: 'Import', criteria: ['C2'], ticket: null, isLeftOut: false },
  ],
  criteria: ['C1', 'C2'],
  droppedTasks: [],
};

for (const [what, note, start, answer, who] of [
  ['the plan of a piece', PLAN_PIECE, { about: 'the whole card, round 3' }, [], ''],
  [
    'an answer',
    QUESTION,
    { to: 'engineer', about: 'engineer, task 2, round 1' },
    ['answer: All of them.'],
    ', who was answering the Engineer (task 2),',
  ],
] satisfies [string, Note, { to?: Party; about: string }, string[], string][]) {
  for (const points of ['8', '13']) {
    test(`on a split card, a piece of ${points} points in ${what} stops the card for the user`, () => {
      const summary = 'The import needs a parser of its own.';
      const lines = [...startLines('tech-lead', { ...start, summary }), ...answer, `points: ${points}`, 'done'];
      const name = handoffName({ task: 'card', role: 'tech-lead', round: 3, sessionId: 's1' });
      const facts = { ...ROLE_SPECS['tech-lead'].examples[0].facts, note, retryNotes: [CARD_SPLIT] };
      const result = accepted(readHandoff(name, lines.join('\n'), facts));
      assert.deepEqual(stopAfter({ ...stepOf('tech-lead'), round: 3, note }, result, '', BRANCH), {
        happened: `The Tech lead (the whole card, round 3)${who} sized the piece that is built now at ${points} points, and temper builds 5 at most. The card is split already, and temper splits a card once:\n${fenced(summary)}\nYour answer can say how to make it smaller, or that it goes on as it is.`,
        wayOn: 'answer',
        choices: answerChoices('the Tech lead'),
      });
    });
  }
}

for (const [what, role, result, happened, wayOn, choices] of [
  [
    'a broken tool',
    'check',
    { kind: 'broken-tool', reason: 'fatal: bad object HEAD' },
    `The Check (the whole card, round 1) ended, but temper could not check its report:\n${fenced('fatal: bad object HEAD')}`,
    'ready',
    readyChoices('the Check'),
  ],
  [
    'a stuck role',
    'qa',
    report('qa', {}, ['command: pnpm dev', 'stuck: port 3000 is taken', 'exit 1']),
    `QA (the whole card, round 1) got stuck. This is the command that failed, and its error:\n${fenced('command: pnpm dev', 'error:', 'port 3000 is taken', 'exit 1')}`,
    'answer',
    answerChoices('QA'),
  ],
] satisfies [string, Role, SettledResult, string, WayOn, Choice[]][]) {
  test(`the card stops after ${what}`, () => {
    assert.deepEqual(stopFor(role, result), { happened, wayOn, choices });
  });
}

const tryOf = (sessionId: string, why: string, how: FailedHow = 'refused'): FailedTry => ({ sessionId, how, why });

test('the card stops after two refused tries, with both reasons in order', () => {
  const tries = [tryOf('s1', 'colour: unknown key'), tryOf('s2', 'it ended without writing a report')];
  assert.deepEqual(failedTwice(stepOf('architect'), tries, BRANCH), {
    happened: `The Architect (the whole card, round 1) had two tries, and neither gave a report that temper can accept:\n${fenced('try 1: colour: unknown key', 'try 2: it ended without writing a report')}`,
    wayOn: 'answer',
    choices: answerChoices('the Architect'),
  });
});

for (const [what, [first, last], reasons, wayOn] of [
  [
    'two crashes',
    [tryOf('s1', 'no memory', 'crashed'), tryOf('s2', 'it gave no error', 'crashed')],
    ['try 1: it crashed: no memory', 'try 2: it crashed: it gave no error'],
    'ready',
  ],
  [
    'a refused report and then a crash',
    [tryOf('s1', 'no key'), tryOf('s2', 'no memory', 'crashed')],
    ['try 1: no key', 'try 2: it crashed: no memory'],
    'ready',
  ],
  [
    'a crash and then a refused report',
    [tryOf('s1', 'no memory', 'crashed'), tryOf('s2', 'no key')],
    ['try 1: it crashed: no memory', 'try 2: no key'],
    'answer',
  ],
  [
    'a session that could not be started and then a crash',
    [tryOf('s1', 'no file descriptors left', 'not-started'), tryOf('s2', 'no memory', 'crashed')],
    ['try 1: it could not be started: no file descriptors left', 'try 2: it crashed: no memory'],
    'ready',
  ],
  [
    'a refused report and then a stuck session',
    [tryOf('s1', 'no key'), tryOf('s2', 'the same test ran for ever', 'stuck')],
    ['try 1: no key', 'try 2: it was stuck: the same test ran for ever'],
    'ready',
  ],
] satisfies [string, [FailedTry, FailedTry], string[], WayOn][]) {
  test(`the card stops after ${what}, and the last try decides the way on`, () => {
    assert.deepEqual(failedTwice(stepOf('architect'), [first, last], BRANCH), {
      happened: `The Architect (the whole card, round 1) had two tries, and neither gave a report that temper can accept:\n${fenced(...reasons)}`,
      wayOn,
      choices: wayOn === 'answer' ? answerChoices('the Architect') : readyChoices('the Architect'),
    });
  });
}

const ON_SPLIT_TASK: RoleStep = { ...stepOf('engineer'), task: 2, isFromSplit: true };
const WITH_LESS = 'Your answer can say how to do it with less, or that it goes on as it is.';
const FULL_BEFORE_SPLIT =
  "A session's memory was full before on this task, or on the task it was split from. The Engineer has made no commit since this round began, or since its memory was last full in it.";
const NOTHING_NEW = 'Since the time before it has made no new commit and changed no file.';
for (const [what, step, tokens, happened, who] of [
  [
    'an Engineer on a split task',
    ON_SPLIT_TASK,
    210_000,
    `The Engineer (task 2, round 1) filled its memory, at 210000 tokens. ${FULL_BEFORE_SPLIT}`,
    'the Engineer',
  ],
  [
    'an Engineer on a new task of a split, for the first time',
    { ...ON_SPLIT_TASK, task: 3 },
    210_000,
    `The Engineer (task 3, round 1) filled its memory, at 210000 tokens. ${FULL_BEFORE_SPLIT}`,
    'the Engineer',
  ],
  [
    'a Reviewer on a split task',
    { ...stepOf('reviewer'), isFromSplit: true },
    210_000,
    `The Reviewer (task 1, round 1) filled its memory again, at 210000 tokens. ${NOTHING_NEW}`,
    'the Reviewer',
  ],
  [
    'an Engineer on the whole card',
    { ...stepOf('engineer'), task: 'card' },
    210_000,
    `The Engineer (the whole card, round 1) filled its memory again, at 210000 tokens. ${NOTHING_NEW}`,
    'the Engineer',
  ],
  [
    'QA, at a size that is not known',
    stepOf('qa'),
    null,
    `QA (the whole card, round 1) filled its memory again, at an unknown size. ${NOTHING_NEW}`,
    'QA',
  ],
] satisfies [string, RoleStep, number | null, string, string][]) {
  test(`the card stops for the user when the memory is full of ${what}`, () => {
    assert.deepEqual(memoryFullAgain(step, tokens, BRANCH), {
      happened: `${happened}\n${WITH_LESS}`,
      wayOn: 'answer',
      choices: answerChoices(who),
    });
  });
}

test('a very long first reason leaves room for the second one in NEEDS YOU', () => {
  const tries = [tryOf('s1', 'a long line\n'.repeat(2_000)), tryOf('s2', 'the second reason')];
  const text = needsYouText(failedTwice(stepOf('architect'), tries, BRANCH), ON);
  assert.match(text, /\ntry 1: a long line\n[^]*\n… cut to fit\ntry 2: the second reason\n```\n\*\*Built so far:\*\*/);
});

const ASKED: Extract<Step, { kind: 'ask-user' }> = {
  kind: 'ask-user',
  what: 'QA has failed 3 times in a row on the whole card, the last time after a decision',
  tried: [
    { text: 'QA (round 1):\nC1 fail — it is empty', log: null },
    { text: 'The Tech lead decided:\nQuote it.', log: null },
    { text: 'QA (round 3):\nC1 fail — a comma', log: null },
  ],
  needsCode: false,
};
const CODE_NEEDED: typeof ASKED = { ...ASKED, needsCode: true };

test('the user is told each thing that was tried, in order, and what to do with the branch', () => {
  assert.deepEqual(whatWasTried(ASKED, BRANCH), {
    happened: `${ASKED.what}:\n${fenced('QA (round 1):', 'C1 fail — it is empty', '', 'The Tech lead decided:', 'Quote it.', '', 'QA (round 3):', 'C1 fail — a comma')}`,
    wayOn: 'answer',
    choices: answerChoices('the team'),
  });
});

test('a docs-only Chore that needs code asks whether the whole team builds it', () => {
  assert.deepEqual(whatWasTried(CODE_NEEDED, BRANCH), {
    ...whatWasTried(ASKED, BRANCH),
    choices: [
      {
        want: 'Let the whole team build it',
        steps: [
          'Remove the label `docs-only`',
          'Comment `Answer: …` on this card, with your answer in place of the dots',
        ],
        then: 'the whole team builds the card with your answer, starting with the Architect.',
      },
      {
        want: 'Keep it docs-only, and say what the text should say',
        steps: ['Comment `Answer: …` on this card, with your answer in place of the dots'],
        then: 'the Tech writer goes on with your answer.',
      },
      FOR_LATER,
    ],
  });
});

test('five very long tries all have room in NEEDS YOU', () => {
  const [first, ...later] = [1, 2, 3, 4, 5].map((n) => ({
    text: `try number ${n}\n${'a long line\n'.repeat(2_000)}`,
    log: null,
  }));
  const text = needsYouText(whatWasTried({ ...ASKED, tried: [first, ...later] }, BRANCH), ON);
  for (const n of [1, 2, 3, 4, 5]) assert.match(text, new RegExp(`^try number ${n}$`, 'm'));
  assert.equal(text.match(/… cut to fit/g)?.length, 5);
});

test('the newest of many tries still has room in NEEDS YOU, as the user can retry often', () => {
  const [first, ...later] = Array.from({ length: 12 }, (_, i) => ({
    text: `try number ${i + 1}\n${'a long line\n'.repeat(2_000)}`,
    log: null,
  }));
  const text = needsYouText(whatWasTried({ ...ASKED, tried: [first, ...later] }, BRANCH), ON);
  assert.match(text, /^try number 12$/m);
});

test('five failed CI runs all have room in NEEDS YOU, each with its checks and the last line of its log', () => {
  const log = (n: number) => `${'a long line\n'.repeat(2_000)}error number ${n}`;
  const names = Array.from({ length: 200 }, (_, i) => `CI / shard ${i}`).join(', ');
  const [first, ...later] = [1, 2, 3, 4, 5].map((n) => ({ text: `commit c${n}: ${names}`, log: log(n) }));
  const text = needsYouText(whatWasTried({ ...ASKED, tried: [first, ...later] }, BRANCH), ON);
  for (const n of [1, 2, 3, 4, 5]) {
    assert.match(text, new RegExp(`^commit c${n}: CI / shard 0, CI / shard 1,`, 'm'));
    assert.match(text, new RegExp(`a long line\nerror number ${n}$`, 'm'));
  }
});

test('a short log of failed CI is shown whole', () => {
  const { happened } = whatWasTried({ ...ASKED, tried: [{ text: 'CI failed: CI / test', log: 'not ok 1' }] }, BRANCH);
  assert.equal(happened, `${ASKED.what}:\n${fenced('CI failed: CI / test', 'not ok 1')}`);
});

test('the card stops after a session that died, with its error', () => {
  assert.deepEqual(stopFor('architect', DIED, 'API Error: 529 overloaded'), {
    happened: `The Architect (the whole card, round 1) stopped before it was done:\n${fenced('API Error: 529 overloaded')}`,
    wayOn: 'ready',
    choices: readyChoices('the Architect'),
  });
});

for (const to of ['architect', 'user'] as const) {
  test(`a question for ${to} is no stop by itself, as the next step says who answers`, () => {
    assert.equal(stopFor('engineer', report('engineer', { to }, ['question: Which file?'])), null);
  });
}

const QUESTION_NOTE: Note = {
  from: 'engineer',
  to: 'architect',
  about: { role: 'engineer', task: 2, round: 1 },
  reason: 'question',
  questions: ['Which file?'],
};
const ANSWERING = { ...stepOf('architect'), round: 2, note: QUESTION_NOTE };
const BOTH = 'The Architect (the whole card, round 2), who was answering the Engineer (task 2),';

test('a stop of an expert that was answering names the role that asked too', () => {
  const died = stopAfter(ANSWERING, DIED, '', BRANCH);
  assert.equal(died?.happened, `${BOTH} stopped before it was done, and gave no error.`);
  const refused = failedTwice(ANSWERING, [tryOf('s1', 'No.'), tryOf('s2', 'No.')], BRANCH);
  assert.match(refused.happened, /^The Architect .*, who was answering the Engineer \(task 2\), had two tries/);
});

function openQuestion(
  changes: Partial<OpenQuestion> = {},
  questions = ['Which file? A: csv.ts, B: rows.ts'],
): OpenQuestion {
  const name = { role: 'engineer', task: 2, round: 1, sessionId: 's1' } as const;
  const handoff = { ...name, kind: 'question', summary: 'Asked.', to: 'user', questions } as const;
  return { handoff, askedOf: 'user', whyUser: null, ...changes };
}

function questionOfInvestigator(questions?: string[]): OpenQuestion {
  const { handoff } = openQuestion({}, questions);
  return openQuestion({ handoff: { ...handoff, role: 'investigator', task: 'card' } });
}

test('a question for the user is shown in full, with the ways to answer it', () => {
  assert.deepEqual(questionForUser(openQuestion({}, ['Which separator?', 'Is a header needed?']), null), {
    happened: `The Engineer (task 2) asks you:\n${fenced('Which separator?', 'Is a header needed?')}`,
    wayOn: 'answer',
    questions: ['Which separator?', 'Is a header needed?'],
    choices: waysToAnswer('the Engineer', 'decides itself, or asks again'),
  });
});

const HELP_FIND_IT: Choice[] = [
  {
    want: 'Help it find the bug',
    steps: ['Comment `Answer: …` on this card, with your answer in place of the dots'],
    then: 'the Investigator tries again with your answer.',
  },
  {
    want: "Close the card, as it isn't a bug after all",
    steps: ['Move this card to Done', 'Close its draft pull request on GitHub, if there is one'],
    then: 'temper builds nothing on this card.',
  },
  FOR_LATER,
];

test('a question of the Investigator lists what it tried, and how the user can help, close or leave the card', () => {
  const asked = questionOfInvestigator(['the export page — it quotes', 'Which file did you export?']);
  const needs = questionForUser(asked, null);
  assert.deepEqual(needs, {
    happened: `The Investigator asks you:\n${fenced('the export page — it quotes', 'Which file did you export?')}`,
    wayOn: 'answer',
    questions: ['the export page — it quotes', 'Which file did you export?'],
    choices: HELP_FIND_IT,
  });
  assert.equal(wayOnIn(needsYouText(needs, ON)), 'answer');
});

test('a question about a Bug card that a test led to says where to put the test right', () => {
  const card = linkOf(14);
  const { choices } = questionForUser(questionOfInvestigator(), null, card);
  assert.deepEqual(choices[1], {
    want: 'Close the card, as the test is wrong or it is no bug after all',
    steps: [
      `If the test is wrong, put it right on ${card}`,
      'Move this card to Done',
      'Close its draft pull request on GitHub, if there is one',
    ],
    then: 'temper builds nothing on this card, and runs the tests again.',
  });
  assert.deepEqual([choices[0], ...choices.slice(2)], [HELP_FIND_IT[0], FOR_LATER]);
});

test('a question about a sub-ticket names it, with its markup shown as written', () => {
  assert.equal(
    questionForUser(openQuestion(), 'KAN-3 (Import [*.csv])').happened,
    `The Engineer (task 2), at work on KAN-3 (Import \\[\\*.csv\\]), asks you:\n${fenced('Which file? A: csv.ts, B: rows.ts')}`,
  );
});

test('only a question of a role has questions, also when others have pushed', () => {
  const asked = questionForUser(openQuestion(), null);
  assert.deepEqual(stops.keepBothFirst(asked, BRANCH, '/clone/wt').questions, asked.questions);
  const withQuestions = Object.entries(EVERY_STOP).filter(([, [, everyNeed]]) =>
    everyNeed.some((needs) => needs?.questions !== undefined),
  );
  assert.deepEqual(
    withQuestions.map(([name]) => name),
    ['questionForUser', 'questionAboutComment', 'keepBothFirst'],
  );
});

test('a question that was for a colleague says why it came to the user, however long it is', () => {
  const { handoff } = openQuestion();
  const whyUser = '3 questions about task 2 were already asked';
  const redirected = openQuestion({ handoff: { ...handoff, to: 'architect' }, whyUser });
  const because = `This was for the Architect, but ${whyUser}.`;
  assert.equal(
    questionForUser(redirected, null).happened,
    `The Engineer (task 2) asks you:\n${fenced('Which file? A: csv.ts, B: rows.ts')}\n${because}`,
  );
  const long: QuestionHandoff = { ...handoff, to: 'architect', questions: ['a long question '.repeat(1_000)] };
  const text = needsYouText(questionForUser(openQuestion({ handoff: long, whyUser }), null), ON);
  assert.ok(text.includes(`\n… cut to fit\n\`\`\`\n${because}\n**Built so far:**`), text);
});

test('a code fence in the error of a stuck role does not end the block early', () => {
  const stuck = report('engineer', {}, ['command: pnpm test', 'stuck: failed', '```', 'exit 1']);
  assert.equal(
    stopFor('engineer', stuck)?.happened,
    'The Engineer (task 1, round 1) got stuck. This is the command that failed, and its error:\n````text\ncommand: pnpm test\nerror:\nfailed\n```\nexit 1\n````',
  );
});

test('a code fence in the error of a session that died does not end the block early', () => {
  assert.equal(
    stopFor('architect', DIED, 'failed\n```\nexit 1')?.happened,
    'The Architect (the whole card, round 1) stopped before it was done:\n````text\nfailed\n```\nexit 1\n````',
  );
});

test('a session that died with no error says so', () => {
  assert.equal(
    stopFor('architect', DIED)?.happened,
    'The Architect (the whole card, round 1) stopped before it was done, and gave no error.',
  );
});

function runFirstCommand(folder: string, projectBranch: string | null = null): void {
  const [{ steps }] = stops.leftToUser('It failed.', BRANCH, projectBranch).choices;
  const command = /`(git [^`]*)`/.exec(steps[1])?.[1] ?? '';
  execFileSync('sh', ['-c', command], { cwd: folder, stdio: 'pipe' });
}

function moveOnMain(clone: string, from: string, to: string): void {
  const elsewhere = join(clone, '..', 'mover');
  git(clone, 'fetch', '-q', 'origin');
  git(clone, 'worktree', 'add', '-q', '--detach', elsewhere, 'origin/main');
  git(elsewhere, 'mv', from, to);
  git(elsewhere, 'commit', '-q', '-m', 'move a plan');
  git(elsewhere, 'push', '-q', 'origin', 'HEAD:main');
}

for (const [what, onMain] of [
  ['has files there', { '.scratch/theirs/plan.md': 'theirs\n' }],
  ['has nothing there', {}],
] satisfies [string, Record<string, string>][]) {
  test(`the command of the first choice puts .scratch/ back as on main, where main ${what}`, () => {
    const { clone, pushFiles } = cardRepo({ files: { 'README.md': '# a repo\n', ...onMain } });
    git(clone, 'checkout', '-q', '-b', BRANCH);
    commitFiles(clone, { '.scratch/temper-7/plan.md': 'ours\n', '.scratch/theirs/plan.md': 'ours\n', 'src/a.ts': '' });
    pushFiles({ 'later.txt': 'later\n' });
    runFirstCommand(join(clone, 'src'));
    git(clone, 'commit', '-q', '-m', 'take the notes out');
    assert.equal(git(clone, 'ls-tree', '-r', '--name-only', 'HEAD', '.scratch'), Object.keys(onMain).join('\n'));
    assert.equal(git(clone, 'diff', 'FETCH_HEAD', 'HEAD', '--', '.scratch'), '');
    assert.equal(git(clone, 'status', '--porcelain'), '');
  });
}

test('a file that main has since moved out of .scratch/ does not conflict once the command has run', () => {
  const { clone, pushFiles } = cardRepo({ files: { '.scratch/theirs/plan.md': 'theirs\n' } });
  git(clone, 'checkout', '-q', '-b', BRANCH);
  commitFiles(clone, { '.scratch/temper-7/plan.md': 'ours\n', '.scratch/theirs/plan.md': 'ours\n' });
  pushFiles({ 'later.txt': 'later\n' });
  moveOnMain(clone, '.scratch/theirs/plan.md', 'plan.md');
  runFirstCommand(clone);
  git(clone, 'commit', '-q', '-m', 'take the notes out');
  git(clone, 'merge', '-q', '-m', 'merge main', 'FETCH_HEAD');
  assert.equal(git(clone, 'ls-tree', '-r', '--name-only', 'HEAD'), 'later.txt\nplan.md');
});

test("on a project's ticket the command leaves the project's design there, and takes only temper's notes out", () => {
  const design = '.scratch/kan-1-ship-it/design.md';
  const { clone, pushFiles } = cardRepo();
  pushFiles({ [design]: 'the design\n' }, PROJECT);
  git(clone, 'fetch', '-q', 'origin', PROJECT);
  git(clone, 'checkout', '-q', '-b', BRANCH, 'FETCH_HEAD');
  commitFiles(clone, { '.scratch/temper-7/plan.md': 'ours\n', [design]: 'ours\n' });
  pushFiles({ 'later.txt': 'later\n' }, PROJECT);
  runFirstCommand(clone, PROJECT);
  git(clone, 'commit', '-q', '-m', 'take the notes out');
  assert.equal(git(clone, 'ls-tree', '-r', '--name-only', 'HEAD', '.scratch'), design);
  assert.equal(git(clone, 'show', `HEAD:${design}`), 'the design');
});

const FINISH_FROM_PROJECT: Choice = {
  ...FINISH_FROM,
  steps: [
    FINISH_FROM.steps[0],
    `If \`.scratch/\` on the branch still has temper's notes, put it back as it is on ${PROJECT}: run \`git fetch origin ${PROJECT} && git restore --source=$(git merge-base HEAD FETCH_HEAD) --staged --worktree :/.scratch\`, then commit and push`,
    'Finish the work, commit it and push it',
    `If the pull request is a draft, mark it ready. If there is no open pull request, open one into ${PROJECT}`,
    ...FINISH_FROM.steps.slice(4),
  ],
};

test("a project's ticket is finished by hand on the project branch, not on main", () => {
  assert.deepEqual(stops.leftToUser('No.', BRANCH, PROJECT).choices, [FINISH_FROM_PROJECT, START_AGAIN]);
});

const WITH_GH_LOGIN = "git -c core.hooksPath=/dev/null -c credential.helper='!gh auth git-credential'";
const KEEP_BOTH_COMMANDS = [
  `Run \`${WITH_GH_LOGIN} pull --no-rebase origin ${BRANCH}\``,
  'If the pull conflicts, commit the merge with `git -c core.hooksPath=/dev/null commit`',
  `Run \`${WITH_GH_LOGIN} push origin ${BRANCH}\``,
];
const KEEP_BOTH_IN_WORKTREE = [
  "On the watcher's machine, as the watcher's user, go to the card's worktree `/clone/wt`",
  ...KEEP_BOTH_COMMANDS,
];
const startingWith = (first: readonly string[], { want, steps, then }: Choice) => ({
  want,
  steps: [...first, ...steps],
  then,
});

test('commits of others are kept first, and then temper goes on', () => {
  assert.deepEqual(stops.othersPushed('No.', BRANCH, '/clone/wt'), {
    happened: 'No.',
    wayOn: 'ready',
    choices: [
      {
        want: "Keep everybody's commits, and go on",
        steps: [...KEEP_BOTH_IN_WORKTREE, READY],
        then: 'temper goes on where it stopped.',
      },
      FOR_LATER,
      startingWith(['Do steps 1 to 4 of A'], FINISH_YOURSELF),
      startingWith(['Do steps 1 to 4 of A'], START_AGAIN),
    ],
  });
});

test('what only the user can put right comes before the commits of others', () => {
  const [first, , ...others] = stops.othersPushed('No.', BRANCH, '/clone/wt', 'check the billing').choices;
  assert.deepEqual(first.steps, ['Check the billing', ...KEEP_BOTH_IN_WORKTREE, READY]);
  assert.deepEqual(
    others.map(({ steps }) => steps[0]),
    ['Do steps 2 to 5 of A', 'Do steps 2 to 5 of A'],
  );
});

test('with no worktree, commits of others are kept in one that the user makes', () => {
  assert.deepEqual(stops.othersPushed('No.', BRANCH, null).choices[0].steps, [
    `On the watcher's machine, as the watcher's user, make a worktree of ${BRANCH} in temper's clone, and go there`,
    ...KEEP_BOTH_COMMANDS,
    READY,
  ]);
});

test('a stop that the user can answer keeps its choices when others have pushed, each after the commands', () => {
  for (const needs of [
    questionForUser(openQuestion(), null),
    failedTwice(stepOf('architect'), [tryOf('s1', 'No.'), tryOf('s2', 'No.')], BRANCH),
    whatWasTried(ASKED, BRANCH),
  ]) {
    const [first, ...others] = needs.choices;
    assert.deepEqual(stops.keepBothFirst(needs, BRANCH, '/clone/wt'), {
      ...needs,
      choices: [
        startingWith(KEEP_BOTH_IN_WORKTREE, first),
        ...others.map((choice) => startingWith(['Do steps 1 to 4 of A'], choice)),
      ],
    });
  }
});

test('commits of others on a card whose place is lost are kept, and the rest is done in your own clone', () => {
  assert.deepEqual(stops.othersPushedAndLeftToUser('No.', BRANCH, '/clone/wt', null), {
    happened: 'No.',
    wayOn: 'none',
    choices: [startingWith(KEEP_BOTH_IN_WORKTREE, FINISH_FROM)],
  });
});

test("commits of others on a project's ticket are kept, and the rest goes into the project branch", () => {
  assert.deepEqual(stops.othersPushedAndLeftToUser('No.', BRANCH, '/clone/wt', PROJECT).choices, [
    startingWith(KEEP_BOTH_IN_WORKTREE, FINISH_FROM_PROJECT),
  ]);
});

test('any other stop has the same choices', () => {
  const happened = 'The install failed.';
  assert.deepEqual(stopped(happened, BRANCH), { happened, wayOn: 'ready', choices: readyChoices('temper') });
});

for (const [what, stop, first] of [
  [
    'a gate that is red on main',
    (happened, branch) => stops.stoppedUntilBaseIsRight(happened, branch, 'main'),
    'Put the gate right on main',
  ],
  [
    'a gate that is red on a project branch',
    (happened, branch) => stops.stoppedUntilBaseIsRight(happened, branch, 'project/KAN-1-ship-it'),
    'Put the gate right on project/KAN-1-ship-it',
  ],
  [
    'a branch that is gone',
    stops.stoppedUntilBranchIsBack,
    `Restore the branch ${BRANCH} on GitHub, with the button on its pull request`,
  ],
] satisfies [string, typeof stopped, string][]) {
  test(`${what} is put right first, and then temper goes on`, () => {
    assert.deepEqual(stop('No.', BRANCH), { happened: 'No.', wayOn: 'ready', choices: readyChoices('temper', first) });
  });
}

test('a card whose place is lost is finished by hand or started again', () => {
  assert.deepEqual(stops.leftToUser('No.', BRANCH, null), {
    happened: 'No.',
    wayOn: 'none',
    built: CANNOT_TELL,
    choices: [FINISH_FROM, START_AGAIN],
  });
});

test('files that are not committed are named, with what to do about them before the card can go on', () => {
  const cleanUp =
    'commit these files in `/clone/wt` or move them out of there, as temper goes on only from a clean worktree. ' +
    'Commit with `git -c core.hooksPath=/dev/null commit`, as a role can write git hooks there. The files: a.ts, b.ts.';
  for (const [wayOn, text] of [
    ['ready', `Before you move the card to Ready, ${cleanUp}`],
    ['answer', `Before you answer or move the card to Ready, ${cleanUp}`],
    ['sub-ticket', `Before you move a sub-ticket, ${cleanUp}`],
    ['none', 'These files in `/clone/wt` are not committed: a.ts, b.ts.'],
  ] satisfies [WayOn, string][]) {
    assert.equal(stops.filesNotCommitted(['a.ts', 'b.ts'], '/clone/wt', wayOn), text);
  }
});

test('files that cannot be read are told, with what to do about them before the card can go on', () => {
  const cleanUp =
    'commit any changed files in `/clone/wt` or move them out of there, as temper goes on only from a clean worktree. ' +
    'Commit with `git -c core.hooksPath=/dev/null commit`, as a role can write git hooks there. ';
  const why = 'temper could not read which files are changed: it is gone.';
  for (const [wayOn, text] of [
    ['ready', `Before you move the card to Ready, ${cleanUp}${why}`],
    ['answer', `Before you answer or move the card to Ready, ${cleanUp}${why}`],
    ['sub-ticket', `Before you move a sub-ticket, ${cleanUp}${why}`],
    ['none', 'temper could not read which files in `/clone/wt` are changed: it is gone.'],
  ] satisfies [WayOn, string][]) {
    assert.equal(stops.filesNotRead('it is gone', '/clone/wt', wayOn), text);
  }
});

test('what broke is told alone, or with why temper could not give it to the team', () => {
  assert.equal(stops.notGivenToTeam('CI failed.', null), 'CI failed.');
  assert.equal(
    stops.notGivenToTeam('CI failed.', 'Its branch is gone.'),
    'CI failed.\ntemper could not give it to the team: Its branch is gone.',
  );
});

const TEXTS = ['withDetails', 'filesNotCommitted', 'filesNotRead', 'notGivenToTeam'] as const;
const READY_TO_BUILD = { type: 'story', labels: [], description: '', isUnderAnotherCard: false, column: 'Ready' };
const HELD: Parameters<typeof subTicketNeeded>[0] = [
  { points: 3, name: 'Import [*.csv]', criteria: ['C2'], ticket: 'KAN-3', state: 'held' },
];
const FAILED_TEST = {
  ...{ id: 'J1', title: 'A click is counted', failedAt: 'step 3', ticket: null },
  ...{ expected: 'It prints `clicks: 1`', saw: '`clicks: 0`' },
};
const PASSED_TEST = { ...FAILED_TEST, id: 'J2', failedAt: null, expected: '', saw: '' };
const DOCS_FAILED = { ...PASSED_TEST, id: 'docs', title: 'The docs', saw: 'README.md names no port' };
const runWith = (...tests: Run['tests']): Run => ({
  n: 2,
  result: 'failed',
  tests,
  commit: '4f2a91c',
  at: '30 December 2026, 14:05 UTC',
  screenshots: [],
});
const CUT_OFF = { atWork: null, done: [], notDone: null, branch: BRANCH };
const WITH_DOCS_ONLY = { labels: ['docs-only'], description: '' };
const linkOf = (number: number) => `[KAN-${number}: a fix](https://k.example/${number})`;
const TWO_FIXES: testStops.Asked = { tests: [FAILED_TEST], fixes: [linkOf(19), linkOf(22)], others: [] };
type StopFunction = Exclude<
  keyof typeof stops | keyof typeof testStops | keyof typeof typeStops,
  (typeof TEXTS)[number]
>;
type StopElsewhere = 'questionAboutComment' | 'subTicketNeeded' | 'troubleWith' | 'cutOff';
const EVERY_STOP: Record<StopFunction | StopElsewhere, [WayOn, (NeedsYou | null)[]]> = {
  stopAfter: ['ready', [stopFor('architect', DIED)]],
  questionForUser: ['answer', [questionForUser(openQuestion(), null), questionForUser(questionOfInvestigator(), null)]],
  questionAboutComment: ['answer', [questionAboutComment(openQuestion())]],
  failedTwice: ['answer', [failedTwice(stepOf('architect'), [tryOf('s1', 'No.'), tryOf('s2', 'No.')], BRANCH)]],
  whatWasTried: ['answer', [whatWasTried(ASKED, BRANCH), whatWasTried(CODE_NEEDED, BRANCH)]],
  stopped: ['ready', [stopped('It failed.', BRANCH)]],
  memoryFullAgain: ['answer', [memoryFullAgain(stepOf('reviewer'), 210_000, BRANCH)]],
  leftToUser: ['none', [null, PROJECT].map((project) => stops.leftToUser('It failed.', BRANCH, project))],
  stoppedUntilBaseIsRight: ['ready', [stops.stoppedUntilBaseIsRight('It failed.', BRANCH, 'main')]],
  stoppedUntilBranchIsBack: ['ready', [stops.stoppedUntilBranchIsBack('It is gone.', BRANCH)]],
  notAllOnGithub: ['ready', [stops.notAllOnGithub('2cb17c81e81a', BRANCH)]],
  notStarted: ['none', [stops.notStarted('It failed.')]],
  runStartsAgain: ['none', [stops.runStartsAgain()]],
  withoutBranchChoices: ['ready', [stops.withoutBranchChoices(stopped('It failed.', BRANCH))]],
  worktreeFolderTaken: ['none', [stops.worktreeFolderTaken('/clone/.claude/worktrees/kan-1-x')]],
  pullRequestStopped: ['ready', [stops.pullRequestStopped('It failed.', BRANCH)]],
  pullRequestStoppedUntilBaseIsRight: ['ready', [stops.pullRequestStoppedUntilBaseIsRight('It failed.', 'main')]],
  othersPushed: [
    'ready',
    [
      stops.othersPushed('It failed.', BRANCH, null),
      stops.othersPushed('It failed.', BRANCH, '/clone/wt', 'check the billing of the Claude account'),
    ],
  ],
  othersPushedAndLeftToUser: [
    'none',
    [null, '/clone/wt'].map((wt) => stops.othersPushedAndLeftToUser('It failed.', BRANCH, wt, PROJECT)),
  ],
  keepBothFirst: ['answer', [stops.keepBothFirst(questionForUser(openQuestion(), null), BRANCH, '/clone/wt')]],
  halfBuiltNotFollowed: ['ready', [stops.halfBuiltNotFollowed('It failed.', BRANCH)]],
  projectCannotGoOn: ['ready', [stops.projectCannotGoOn('It failed.', 'Put that right on GitHub')]],
  testsFailed: ['answer', [testStops.testsFailed(runWith(FAILED_TEST, PASSED_TEST), TWO_FIXES, PROJECT)]],
  testsUnreadable: ['ready', [testStops.testsUnreadable('[KAN-14: QA](https://k.example/14)', 'J1 has no steps')]],
  pullRequestNotFollowed: ['ready', [stops.pullRequestNotFollowed('It failed.')]],
  withoutKnownType: [
    'none',
    [
      { type: null, labels: [], description: '' },
      { type: null, ...WITH_DOCS_ONLY },
      { type: 'task', ...WITH_DOCS_ONLY },
    ].map(withoutKnownType),
  ],
  typeProblem: [
    'none',
    [
      { type: 'spike', labels: [], description: '' },
      { type: null, labels: [], description: '' },
      { type: 'spike', ...WITH_DOCS_ONLY },
    ].map(typeProblem),
  ],
  clashProblem: ['none', ['bug', 'story', 'improvement'].map((type) => clashProblem({ type, ...WITH_DOCS_ONLY }))],
  whyNotBuildable: [
    'none',
    [
      { ...READY_TO_BUILD, type: 'spike' },
      { ...READY_TO_BUILD, type: null },
      { ...READY_TO_BUILD, isUnderAnotherCard: true },
      { ...READY_TO_BUILD, column: 'Backlog' },
      { ...READY_TO_BUILD, column: 'In Progress' },
      { ...READY_TO_BUILD, ...WITH_DOCS_ONLY },
    ].map(whyNotBuildable),
  ],
  subTicketNeeded: ['sub-ticket', [subTicketNeeded(HELD), subTicketNeeded([])]],
  troubleWith: ['ready', [putRightFor('login'), putRightFor('billing')]],
  cutOff: ['ready', [cutOff({ ...CUT_OFF, why: null }), cutOff({ ...CUT_OFF, why: 'no claude' })]],
};

function putRightFor(kind: 'login' | 'billing'): NeedsYou | null {
  const trouble = troubleWith({ kind }, { now: 0, triesSoFar: 0, errorText: 'API Error', branch: BRANCH });
  return trouble.kind === 'ask-user' ? trouble.needs : null;
}

test('every way a card can stop is looked at here', () => {
  const exported = Object.keys({ ...stops, ...testStops, ...typeStops }).filter(
    (name) => !TEXTS.some((text) => text === name),
  );
  assert.deepEqual(
    exported.filter((name) => !Object.hasOwn(EVERY_STOP, name)),
    [],
  );
});

test('without a branch on GitHub, each stop still has a choice, and none finishes by hand or needs a new card', () => {
  for (const [name, [, everyNeed]] of Object.entries(EVERY_STOP)) {
    for (const needs of everyNeed) {
      assert.ok(needs);
      const { choices } = stops.withoutBranchChoices(needs);
      assert.ok(choices.length > 0, name);
      assert.doesNotMatch(JSON.stringify(choices), /\/temper:work|new card|in your own clone/, name);
    }
  }
});

const GOES_ON = /goes on|tries again|decides itself|follows|runs (?:its|all) tests/;
const TO_READY = /^Move (?:the|this) card to Ready$/;
const HEADINGS = ['**Card:**', '**What happened:**', '**Built so far:**', '**What you can do:**'];
const LONG = 'a long line\n'.repeat(2_000);

for (const [name, [wayOn, everyNeed]] of Object.entries(EVERY_STOP)) {
  test(`${name}: the choices offer the way on "${wayOn}", and no other`, () => {
    for (const needs of everyNeed) {
      assert.ok(needs);
      assert.equal(needs.wayOn, wayOn);
      const goesOnFromReady = needs.choices.some(
        ({ steps, then }) => steps.some((step) => TO_READY.test(step)) && GOES_ON.test(then),
      );
      if (wayOn !== 'answer') assert.equal(goesOnFromReady, wayOn === 'ready');
      const takesAnswer = needs.choices.some(({ steps }) => steps.includes(ANSWER_STEP));
      assert.equal(takesAnswer, wayOn === 'answer');
      if (wayOn !== 'none') assert.doesNotMatch(JSON.stringify(needs.choices), /In Progress/);
    }
  });

  test(`${name}: its NEEDS YOU has each heading once and in order, one recommended choice, and steps and an outcome for each`, () => {
    for (const needs of everyNeed) {
      assert.ok(needs);
      const lines = needsYouText(needs, ON).split('\n');
      const headings = lines.flatMap((line) => HEADINGS.filter((heading) => line.startsWith(heading)));
      assert.deepEqual(headings, HEADINGS);
      const choices = lines.slice(lines.indexOf('**What you can do:**') + 1).join('\n');
      assert.equal(choices.match(/\(recommended\)/g)?.length, 1);
      const inTemplate = /\n\*\*[A-E](?: \(recommended\))?: [^\n]+\*\*(?:\n\d\. [^\n]+)+\n\nThen: [^\n]+\.(?=\n|$)/g;
      assert.equal(choices.match(inTemplate)?.length, needs.choices.length, choices);
    }
  });

  test(`${name}: temper reads the way on back from its NEEDS YOU, however long that is`, () => {
    const wayOnReadBack = wayOn === 'answer' || wayOn === 'sub-ticket' ? wayOn : 'other';
    for (const needs of everyNeed) {
      assert.ok(needs);
      assert.equal(wayOnIn(needsYouText(needs, ON)), wayOnReadBack);
      const longest = needsYouText({ ...needs, happened: LONG, also: [LONG] }, ON);
      const comment = `${MOVE_MARKER} Moved to Blocked\n\n${longest}`;
      assert.ok(comment.length <= COMMENT_MAX, `${comment.length} characters`);
      assert.ok(comment.endsWith(`Then: ${needs.choices[needs.choices.length - 1].then}`));
      assert.equal(wayOnIn(comment), wayOnReadBack);
    }
  });
}

test('no NEEDS YOU advises deleting anything', () => {
  for (const needs of Object.values(EVERY_STOP).flatMap(([, everyNeed]) => everyNeed)) {
    assert.ok(needs);
    assert.doesNotMatch(needsYouText(needs, ON), /delet|remov(?!e the label)|prune|branch -d/i);
  }
});

test('a folder where the worktree would go is left, and the card is made again', () => {
  assert.deepEqual(stops.worktreeFolderTaken('/clone/.claude/worktrees/kan-1-x'), {
    happened:
      "temper did not make the card's worktree, as `/clone/.claude/worktrees/kan-1-x` is already there. It may hold work, so leave it.",
    wayOn: 'none',
    choices: [
      {
        want: 'Build it from a new card',
        steps: START_AGAIN.steps,
        then: 'temper builds the new card, which gets a folder of its own.',
      },
      BUILD_IT_YOURSELF,
    ],
  });
});

for (const [what, type, ...labels] of [
  ['a Story', 'story'],
  ['an Improvement', 'improvement'],
  ['a Chore', 'chore'],
  ['a Chore with docs-only', 'chore', 'docs-only'],
  ['a Bug', 'bug'],
  ['a Bug with a label that only looks like docs-only', 'bug', 'Docs-Only'],
]) {
  test(`${what} in Ready that stands alone can be built`, () => {
    assert.equal(whyNotBuildable({ ...READY_TO_BUILD, type, labels: [`type:${type}`, ...labels] }), null);
  });
}

const BUILD_WITH_TEMPER: Choice = {
  want: 'Build it with temper',
  steps: [READY],
  then: 'temper starts on the card.',
};

test('a card above or below another one is not built, whatever its type, and says how to put that right', () => {
  const step = 'Take away the link between this card and the card above or below it';
  const choices: Choice[] = [{ ...BUILD_WITH_TEMPER, steps: [step, READY] }, BUILD_IT_YOURSELF];
  const happened =
    "This card is above or below another card that is no Epic or Initiative, and temper can't tell which of them to build.";
  for (const card of [{}, { type: 'spike' }, { type: 'qa' }, WITH_DOCS_ONLY]) {
    const problem = whyNotBuildable({ ...READY_TO_BUILD, ...card, isUnderAnotherCard: true });
    assert.deepEqual(problem, { happened, wayOn: 'none', choices });
  }
});

for (const labels of [[], ['docs-only']]) {
  test(`a QA card with the labels [${labels.join()}] can be run`, () => {
    assert.equal(whyNotBuildable({ ...READY_TO_BUILD, type: 'qa', labels }), null);
  });
}

for (const labels of [[], ['docs-only']]) {
  test(`a Spike with the labels [${labels.join()}] is not built, and says how to get its answer`, () => {
    assert.deepEqual(whyNotBuildable({ ...READY_TO_BUILD, type: 'spike', labels }), {
      happened:
        "This card is a Spike: it asks a question, and there is nothing to build. temper can't research one yet. " +
        "That comes with TEMPER-154, research cards, on temper's own board.",
      wayOn: 'none',
      choices: [
        {
          want: 'Get the answer now',
          steps: ['Ask Claude in a normal session', 'Move this card to Done'],
          then: 'temper builds nothing on this card.',
        },
        {
          want: 'Wait until temper can research it',
          steps: ['Leave the card in Blocked until TEMPER-154 is done', READY],
          then: 'temper starts on the card.',
        },
      ],
    });
  });
}

for (const [type, meaning, want, then] of [
  ['bug', 'type:bug means the code must be fixed.', 'Fix the code', 'the team finds the cause and fixes it.'],
  ['story', 'type:story means that something new is built.', 'Build something new', 'the whole team builds it.'],
  [
    'improvement',
    'type:improvement means that the product changes.',
    'Change the product',
    'the whole team builds it.',
  ],
]) {
  for (const column of ['Ready', 'Backlog']) {
    test(`docs-only on a card in ${column} with type:${type} is asked about`, () => {
      const labels = [`type:${type}`, 'docs-only'];
      assert.deepEqual(whyNotBuildable({ ...READY_TO_BUILD, type, labels, column }), {
        happened: `This card has two labels that don't go together. ${meaning} docs-only means only text may change.`,
        wayOn: 'none',
        choices: [
          { want, steps: ['Remove the label `docs-only`', READY], then },
          {
            want: 'Change only text',
            steps: [`Replace the label \`type:${type}\` with \`type:chore\``, READY],
            then: 'the Tech writer changes the text.',
          },
        ],
      });
    });
  }
}

for (const type of ['chore', 'epic', 'spike', 'task', null]) {
  test(`docs-only does not clash with the type ${type}`, () => {
    assert.equal(clashProblem({ type, ...WITH_DOCS_ONLY }), null);
  });
}

const ALL_TYPES = '`type:story`, `type:improvement`, `type:bug` or `type:chore`';
const NO_TYPE = 'This card has no type label.';
const UNKNOWN_TYPE = 'temper does not know the type label type:task.';
const ALSO_DOCS_ONLY = ' It also has the label docs-only, which goes only with type:chore.';
const GIVE_TYPE = `Give the card the label that fits: ${ALL_TYPES}`;
const REPLACE_TYPE = `Replace the label \`type:task\` with the one that fits: ${ALL_TYPES}`;

for (const [type, labels, happened, step] of [
  [null, [], NO_TYPE, GIVE_TYPE],
  [null, ['docs-only'], NO_TYPE + ALSO_DOCS_ONLY, GIVE_TYPE],
  ['task', [], UNKNOWN_TYPE, REPLACE_TYPE],
  ['task', ['docs-only'], UNKNOWN_TYPE + ALSO_DOCS_ONLY, REPLACE_TYPE],
] satisfies [string | null, string[], string, string][]) {
  test(`a card with the type ${type} and the labels [${labels.join()}] needs a type that temper builds`, () => {
    assert.deepEqual(whyNotBuildable({ ...READY_TO_BUILD, type, labels }), {
      happened,
      wayOn: 'none',
      choices: [{ ...BUILD_WITH_TEMPER, steps: [step, READY] }, BUILD_IT_YOURSELF],
    });
  });
}

test('a Story in any other column is not built, naming the column', () => {
  assert.deepEqual(whyNotBuildable({ ...READY_TO_BUILD, column: 'Backlog' }), {
    happened: 'This card is in Backlog, and temper builds only cards in Ready.',
    wayOn: 'none',
    choices: [BUILD_WITH_TEMPER, BUILD_IT_YOURSELF],
  });
});

test('a Story In Progress of which temper knows nothing is to be moved to Ready', () => {
  assert.deepEqual(whyNotBuildable({ ...READY_TO_BUILD, column: 'In Progress' }), {
    happened: 'This card is in In Progress, and temper builds only cards in Ready.',
    wayOn: 'none',
    choices: [BUILD_WITH_TEMPER, BUILD_IT_YOURSELF],
  });
});

test('what is to be put right before temper starts, or follows the pull request, is the first step', () => {
  assert.deepEqual(stops.notStarted('No.').choices, [
    { ...BUILD_WITH_TEMPER, steps: ['Put that right', READY] },
    BUILD_IT_YOURSELF,
  ]);
  const then = 'temper follows the pull request again.';
  assert.deepEqual(stops.pullRequestNotFollowed('No.').choices, [
    { want: 'Go on with the pull request', steps: ['Put that right', READY], then },
  ]);
  const stopThisChange: Choice = {
    want: 'Stop this change',
    steps: ['Close the pull request on GitHub'],
    then: 'temper moves the card to Backlog.',
  };
  assert.deepEqual(stops.pullRequestStopped('No.', BRANCH).choices, [
    { want: 'Fix it yourself', steps: [`Fix it on the branch ${BRANCH} and push it`, READY], then },
    stopThisChange,
  ]);
  for (const base of ['main', 'project/KAN-1-x'])
    assert.deepEqual(stops.pullRequestStoppedUntilBaseIsRight('No.', base).choices, [
      {
        want: `Put it right on ${base}`,
        steps: [`Put it right on ${base}`, READY],
        then: `temper merges ${base} into the branch and follows the pull request again.`,
      },
      stopThisChange,
    ]);
});

test('a project that cannot go on gives the step that puts it right, and leaves it for later as the other choice', () => {
  assert.deepEqual(stops.projectCannotGoOn('No.', 'Put that right on GitHub').choices, [
    {
      want: 'Go on with the project',
      steps: ['Put that right on GitHub', READY],
      then: 'temper goes on with the project.',
    },
    FOR_LATER,
  ]);
});

const J1_FAILED = 'J1: A click is counted: failed at step 3. Expected: It prints `clicks: 1`. Saw: `clicks: 0`';

for (const [what, asked, happened] of [
  ['a test', TWO_FIXES, `:\n${fenced(J1_FAILED)}`],
  [
    'a test and the docs, beside another test',
    { ...TWO_FIXES, tests: [FAILED_TEST, DOCS_FAILED], others: [linkOf(23)] },
    `:\n${fenced(J1_FAILED, 'The docs: README.md names no port')}\n${linkOf(23)} is for what else failed in this run.`,
  ],
  [
    'a test, beside two others',
    { ...TWO_FIXES, others: [linkOf(23), linkOf(24)] },
    `:\n${fenced(J1_FAILED)}\n${linkOf(23)} and ${linkOf(24)} are for what else failed in this run.`,
  ],
] satisfies [string, testStops.Asked, string][]) {
  test(`a run that failed after two fixes says after which cards, and asks: ${what}`, () => {
    const again = 'temper runs all tests of this card again.';
    assert.deepEqual(testStops.testsFailed(runWith(FAILED_TEST, PASSED_TEST), asked, PROJECT), {
      happened: `Run 2 failed again, after ${linkOf(19)} and ${linkOf(22)}${happened}`,
      wayOn: 'answer',
      choices: [
        {
          want: 'Say what to do',
          steps: [ANSWER_STEP],
          then: `${again} A test that still fails gets a new Bug card with your answer on it.`,
        },
        {
          want: 'Change the test, as the product is right',
          steps: [
            "Put the test right under `## Journeys` on this card. One with another card's number before it stands on that card",
            'Move this card to Ready',
          ],
          then: again,
        },
        {
          want: 'Fix it on the project branch',
          steps: [`Fix it on ${PROJECT}, and push it`, 'Move this card to Ready'],
          then: again,
        },
        {
          want: 'Go on although it failed',
          steps: ['Move this card to Done'],
          then: 'temper goes on with the project.',
        },
        FOR_LATER,
      ],
    });
  });
}

test('what QA saw is cut to size in what a failed run says', () => {
  const tests = [{ ...FAILED_TEST, saw: 'x'.repeat(5_000) }];
  const { happened } = testStops.testsFailed(runWith(...tests), { ...TWO_FIXES, tests }, PROJECT);
  assert.ok(happened.includes(`Saw: ${'x'.repeat(300)}…\n`));
});

test('tests that cannot be read name their card, and what is wrong there', () => {
  const card = '[KAN-14: QA of Links](https://k.example/14)';
  assert.deepEqual(testStops.testsUnreadable(card, 'J1 has no steps in its table'), {
    happened: `temper cannot read the tests on ${card}:\n${fenced('J1 has no steps in its table')}`,
    wayOn: 'ready',
    choices: [
      {
        want: 'Put it right',
        steps: [`On ${card}, put right what the lines above name`, 'Move this card to Ready'],
        then: 'temper runs its tests.',
      },
    ],
  });
});
