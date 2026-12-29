import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { before, test } from 'node:test';
import type { RoleStep, Step } from '../lib/team/core/decisions/next-step.ts';
import type { OpenQuestion } from '../lib/team/core/decisions/questions.ts';
import * as stops from '../lib/team/core/decisions/stops.ts';
import { asksForAnswer, type WayOn } from '../lib/team/core/decisions/ways-on.ts';
import { handoffName } from '../lib/team/core/handoff-name.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { aboutText } from '../lib/team/core/parties.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { needsYouText, optionsIn, type NeedsYou } from '../lib/team/core/ticket/needs-you.ts';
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

const { questionForUser, failedTwice, memoryFullAgain, stopAfter, stopped, whatWasTried, whyNotBuildable } = stops;
const BRANCH = 'feat/TEMPER-7-export';
const PLAN = 'plan: .scratch/export-csv/plan.md';
const DIED: SettledResult = { kind: 'died', isCrash: false };
const NEW_CARD = 'make a new card with the same type and description, and move that one to Ready';
const START_AGAIN = `start again: ${NEW_CARD}. This card's branch keeps its commits`;
const NOTES_OUT =
  'git fetch origin HEAD && git restore --source=$(git merge-base HEAD FETCH_HEAD) --staged --worktree :/.scratch';
const finishFrom = (branch: string) =>
  `finish it yourself from ${branch}, in your own clone and not on the watcher's machine, as a role can write git hooks there. If \`.scratch/\` on the branch still has temper's notes, put it back as it is on main: run \`${NOTES_OUT}\`, then commit and push. ` +
  'If the pull request is a draft, mark it ready. Then merge it. Leave the card in Blocked: it moves to Done when you merge. If there is no open pull request, open one, and move the card to Done once it is merged';
const LEFT_TO_USER = [finishFrom(`the branch ${BRANCH}`), START_AGAIN];
const FINISH_YOURSELF = `finish it yourself from the branch ${BRANCH} in your own clone, or ${NEW_CARD}. temper's README says how.`;
const FOR_LATER = 'move the card to Backlog to leave it for later.';
const answerOptions = (who: string, atLineStart = who) => [
  `comment \`Answer: ...\` on this card with your answer. ${atLineStart} goes on with it.`,
  `move the card to Ready without an answer: ${who} tries again.`,
  FOR_LATER,
  FINISH_YOURSELF,
];
const readyOptions = (who: string, first = 'put the cause right, if there is something to put right') => [
  `${first}, then move the card to Ready: ${who} goes on where it stopped.`,
  FOR_LATER,
  FINISH_YOURSELF,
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
    cardSplit: null,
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
const passedQa = (text: string) => text.replace('result: fail', 'result: pass').replace('C2 fail', 'C2 pass');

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
        options: answerOptions('the Tech lead', 'The Tech lead'),
      });
    });
  }
}

for (const [what, role, result, happened, wayOn, options] of [
  [
    'a broken tool',
    'check',
    { kind: 'broken-tool', reason: 'fatal: bad object HEAD' },
    `The Check (the whole card, round 1) ended, but temper could not check its report:\n${fenced('fatal: bad object HEAD')}`,
    'ready',
    readyOptions('the Check'),
  ],
  [
    'a stuck role',
    'qa',
    report('qa', {}, ['command: pnpm dev', 'stuck: port 3000 is taken', 'exit 1']),
    `QA (the whole card, round 1) got stuck. This is the command that failed, and its error:\n${fenced('command: pnpm dev', 'error:', 'port 3000 is taken', 'exit 1')}`,
    'answer',
    answerOptions('QA'),
  ],
] satisfies [string, Role, SettledResult, string, WayOn, string[]][]) {
  test(`the card stops after ${what}`, () => {
    assert.deepEqual(stopFor(role, result), { happened, wayOn, options });
  });
}

const tryOf = (sessionId: string, why: string, how: FailedHow = 'refused'): FailedTry => ({ sessionId, how, why });

test('the card stops after two refused tries, with both reasons in order', () => {
  const tries = [tryOf('s1', 'colour: unknown key'), tryOf('s2', 'it ended without writing a report')];
  assert.deepEqual(failedTwice(stepOf('architect'), tries, BRANCH), {
    happened: `The Architect (the whole card, round 1) had two tries, and neither gave a report that temper can accept:\n${fenced('try 1: colour: unknown key', 'try 2: it ended without writing a report')}`,
    wayOn: 'answer',
    options: answerOptions('the Architect', 'The Architect'),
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
      options: wayOn === 'answer' ? answerOptions('the Architect', 'The Architect') : readyOptions('the Architect'),
    });
  });
}

const ON_SPLIT_TASK: RoleStep = { ...stepOf('engineer'), task: 2, isFromSplit: true };
const WITH_LESS = 'Your answer can say how to do it with less, or that it goes on as it is.';
const FULL_BEFORE_SPLIT =
  "A session's memory was full before on this task, or on the task it was split from. The Engineer has made no commit since this round began, or since its memory was last full in it.";
const NOTHING_NEW = 'Since the time before it has made no new commit and changed no file.';
for (const [what, step, tokens, happened, who, atLineStart] of [
  [
    'an Engineer on a split task',
    ON_SPLIT_TASK,
    210_000,
    `The Engineer (task 2, round 1) filled its memory, at 210000 tokens. ${FULL_BEFORE_SPLIT}`,
    'the Engineer',
    'The Engineer',
  ],
  [
    'an Engineer on a new task of a split, for the first time',
    { ...ON_SPLIT_TASK, task: 3 },
    210_000,
    `The Engineer (task 3, round 1) filled its memory, at 210000 tokens. ${FULL_BEFORE_SPLIT}`,
    'the Engineer',
    'The Engineer',
  ],
  [
    'a Reviewer on a split task',
    { ...stepOf('reviewer'), isFromSplit: true },
    210_000,
    `The Reviewer (task 1, round 1) filled its memory again, at 210000 tokens. ${NOTHING_NEW}`,
    'the Reviewer',
    'The Reviewer',
  ],
  [
    'an Engineer on the whole card',
    { ...stepOf('engineer'), task: 'card' },
    210_000,
    `The Engineer (the whole card, round 1) filled its memory again, at 210000 tokens. ${NOTHING_NEW}`,
    'the Engineer',
    'The Engineer',
  ],
  [
    'QA, at a size that is not known',
    stepOf('qa'),
    null,
    `QA (the whole card, round 1) filled its memory again, at an unknown size. ${NOTHING_NEW}`,
    'QA',
    'QA',
  ],
] satisfies [string, RoleStep, number | null, string, string, string][]) {
  test(`the card stops for the user when the memory is full of ${what}`, () => {
    assert.deepEqual(memoryFullAgain(step, tokens, BRANCH), {
      happened: `${happened}\n${WITH_LESS}`,
      wayOn: 'answer',
      options: answerOptions(who, atLineStart),
    });
  });
}

test('a very long first reason leaves room for the second one in NEEDS YOU', () => {
  const tries = [tryOf('s1', 'a long line\n'.repeat(2_000)), tryOf('s2', 'the second reason')];
  const text = needsYouText(failedTwice(stepOf('architect'), tries, BRANCH));
  assert.match(
    text,
    /\ntry 1: a long line\n[^]*\n… cut to fit\ntry 2: the second reason\n```\n\*\*What you can do:\*\*/,
  );
});

const ASKED: Extract<Step, { kind: 'ask-user' }> = {
  kind: 'ask-user',
  what: 'QA has failed 3 times in a row on the whole card, the last time after a decision',
  tried: [
    { text: 'QA (round 1):\nC1 fail — it is empty', log: null },
    { text: 'The Tech lead decided:\nQuote it.', log: null },
    { text: 'QA (round 3):\nC1 fail — a comma', log: null },
  ],
};

test('the user is told each thing that was tried, in order, and what to do with the branch', () => {
  assert.deepEqual(whatWasTried(ASKED, BRANCH), {
    happened: `${ASKED.what}:\n${fenced('QA (round 1):', 'C1 fail — it is empty', '', 'The Tech lead decided:', 'Quote it.', '', 'QA (round 3):', 'C1 fail — a comma')}`,
    wayOn: 'answer',
    options: answerOptions('the team', 'The team'),
  });
});

test('five very long tries all have room in NEEDS YOU', () => {
  const [first, ...later] = [1, 2, 3, 4, 5].map((n) => ({
    text: `try number ${n}\n${'a long line\n'.repeat(2_000)}`,
    log: null,
  }));
  const text = needsYouText(whatWasTried({ ...ASKED, tried: [first, ...later] }, BRANCH));
  for (const n of [1, 2, 3, 4, 5]) assert.match(text, new RegExp(`^try number ${n}$`, 'm'));
  assert.equal(text.match(/… cut to fit/g)?.length, 5);
});

test('the newest of many tries still has room in NEEDS YOU, as the user can retry often', () => {
  const [first, ...later] = Array.from({ length: 12 }, (_, i) => ({
    text: `try number ${i + 1}\n${'a long line\n'.repeat(2_000)}`,
    log: null,
  }));
  const text = needsYouText(whatWasTried({ ...ASKED, tried: [first, ...later] }, BRANCH));
  assert.match(text, /^try number 12$/m);
});

test('five failed CI runs all have room in NEEDS YOU, each with its checks and the last line of its log', () => {
  const log = (n: number) => `${'a long line\n'.repeat(2_000)}error number ${n}`;
  const names = Array.from({ length: 200 }, (_, i) => `CI / shard ${i}`).join(', ');
  const [first, ...later] = [1, 2, 3, 4, 5].map((n) => ({ text: `commit c${n}: ${names}`, log: log(n) }));
  const text = needsYouText(whatWasTried({ ...ASKED, tried: [first, ...later] }, BRANCH));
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
    options: readyOptions('the Architect'),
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

const WAYS_TO_ANSWER = [
  'comment `Answer: ...` on this card with your answer. The Engineer goes on with it.',
  'move the card to Ready without an answer: the Engineer decides itself, or asks again.',
  FOR_LATER,
];

test('a question for the user is shown in full, with the ways to answer it', () => {
  assert.deepEqual(questionForUser(openQuestion({}, ['Which separator?', 'Is a header needed?']), null), {
    happened: `The Engineer (task 2) asks you:\n${fenced('Which separator?', 'Is a header needed?')}`,
    wayOn: 'answer',
    questions: ['Which separator?', 'Is a header needed?'],
    options: WAYS_TO_ANSWER,
  });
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
    ['questionForUser', 'keepBothFirst'],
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
  const text = needsYouText(questionForUser(openQuestion({ handoff: long, whyUser }), null));
  assert.ok(
    text.includes(`\n… cut to fit\n\`\`\`\n${because}\n**What you can do:**\n- A (recommended): comment`),
    text,
  );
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

function runFirstCommand(folder: string): void {
  const [option] = stops.leftToUser('It failed.', BRANCH).options;
  const command = /`(git [^`]*)`/.exec(option)?.[1] ?? '';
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
  test(`the command of the first option puts .scratch/ back as on main, where main ${what}`, () => {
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

const KEEP_BOTH_COMMANDS =
  `run \`git -c core.hooksPath=/dev/null -c credential.helper='!gh auth git-credential' pull --no-rebase origin ${BRANCH}\`, ` +
  `then \`git -c core.hooksPath=/dev/null -c credential.helper='!gh auth git-credential' push origin ${BRANCH}\` ` +
  '(if the pull conflicts, first commit the merge with `git -c core.hooksPath=/dev/null commit`)';

const KEEP_BOTH_IN_WORKTREE = `keep both: on the watcher's machine, as the watcher's user, in the card's worktree \`/clone/wt\`, ${KEEP_BOTH_COMMANDS}`;

test('commits of others are kept with two commands, and then temper goes on', () => {
  assert.deepEqual(stops.othersPushed('No.', BRANCH, '/clone/wt'), {
    happened: 'No.',
    wayOn: 'ready',
    options: [
      `${KEEP_BOTH_IN_WORKTREE}, then move the card to Ready: temper goes on where it stopped.`,
      FOR_LATER,
      `keep both in the same way, then ${FINISH_YOURSELF}`,
    ],
  });
});

test('with no worktree, commits of others are kept in one that the user makes', () => {
  const [first] = stops.othersPushed('No.', BRANCH, null).options;
  assert.ok(
    first.startsWith(
      `keep both: on the watcher's machine, as the watcher's user, in a worktree of ${BRANCH} that you make in temper's clone, ${KEEP_BOTH_COMMANDS}, then`,
    ),
  );
});

test('a stop that the user can answer keeps its options when others have pushed, after the commands', () => {
  for (const needs of [
    questionForUser(openQuestion(), null),
    failedTwice(stepOf('architect'), [tryOf('s1', 'No.'), tryOf('s2', 'No.')], BRANCH),
    whatWasTried(ASKED, BRANCH),
  ]) {
    assert.deepEqual(stops.keepBothFirst(needs, BRANCH, '/clone/wt'), {
      ...needs,
      options: [`first, whatever you then choose, ${KEEP_BOTH_IN_WORKTREE}`, ...needs.options],
    });
  }
});

test('commits of others on a card whose place is lost are kept, and the rest is done in your own clone', () => {
  assert.deepEqual(stops.othersPushedAndLeftToUser('No.', BRANCH, '/clone/wt'), {
    happened: 'No.',
    wayOn: 'none',
    options: [`${KEEP_BOTH_IN_WORKTREE}, then ${finishFrom(`the branch ${BRANCH}`)}`],
  });
});

test('any other stop has the same options', () => {
  const happened = 'The install failed.';
  assert.deepEqual(stopped(happened, BRANCH), { happened, wayOn: 'ready', options: readyOptions('temper') });
});

for (const [what, stop, first] of [
  ['a gate that is red on main', stops.stoppedUntilMainIsRight, 'put the gate right on main first'],
  [
    'a branch that is gone',
    stops.stoppedUntilBranchIsBack,
    `restore the branch ${BRANCH} on GitHub first, with the button on its pull request`,
  ],
] satisfies [string, typeof stopped, string][]) {
  test(`${what} is put right first, and then temper goes on`, () => {
    assert.deepEqual(stop('No.', BRANCH), { happened: 'No.', wayOn: 'ready', options: readyOptions('temper', first) });
  });
}

test('a card whose place is lost is finished by hand or started again', () => {
  assert.deepEqual(stops.leftToUser('No.', BRANCH), { happened: 'No.', wayOn: 'none', options: LEFT_TO_USER });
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
const READY_TO_BUILD = { type: 'story', isAlone: true, column: 'Ready' };
const EVERY_STOP: Record<Exclude<keyof typeof stops, (typeof TEXTS)[number]>, [WayOn, (NeedsYou | null)[]]> = {
  stopAfter: ['ready', [stopFor('architect', DIED)]],
  questionForUser: ['answer', [questionForUser(openQuestion(), null)]],
  failedTwice: ['answer', [failedTwice(stepOf('architect'), [tryOf('s1', 'No.'), tryOf('s2', 'No.')], BRANCH)]],
  whatWasTried: ['answer', [whatWasTried(ASKED, BRANCH)]],
  stopped: ['ready', [stopped('It failed.', BRANCH)]],
  memoryFullAgain: ['answer', [memoryFullAgain(stepOf('reviewer'), 210_000, BRANCH)]],
  leftToUser: ['none', [stops.leftToUser('It failed.', BRANCH)]],
  stoppedUntilMainIsRight: ['ready', [stops.stoppedUntilMainIsRight('It failed.', BRANCH)]],
  stoppedUntilBranchIsBack: ['ready', [stops.stoppedUntilBranchIsBack('It is gone.', BRANCH)]],
  notAllOnGithub: ['ready', [stops.notAllOnGithub('2cb17c81e81a', BRANCH)]],
  notStarted: ['none', [stops.notStarted('It failed.')]],
  worktreeFolderTaken: ['none', [stops.worktreeFolderTaken('/clone/.claude/worktrees/kan-1-x')]],
  pullRequestStopped: ['ready', [stops.pullRequestStopped('It failed.', BRANCH)]],
  pullRequestStoppedUntilMainIsRight: ['ready', [stops.pullRequestStoppedUntilMainIsRight('It failed.')]],
  othersPushed: ['ready', [null, '/clone/wt'].map((wt) => stops.othersPushed('It failed.', BRANCH, wt))],
  othersPushedAndLeftToUser: [
    'none',
    [null, '/clone/wt'].map((wt) => stops.othersPushedAndLeftToUser('It failed.', BRANCH, wt)),
  ],
  keepBothFirst: ['answer', [stops.keepBothFirst(questionForUser(openQuestion(), null), BRANCH, '/clone/wt')]],
  halfBuiltNotFollowed: ['ready', [stops.halfBuiltNotFollowed('It failed.', BRANCH)]],
  pullRequestNotFollowed: ['ready', [stops.pullRequestNotFollowed('It failed.')]],
  withoutKnownType: ['none', [stops.withoutKnownType(null)]],
  whyNotBuildable: [
    'none',
    [
      { ...READY_TO_BUILD, type: 'epic' },
      { ...READY_TO_BUILD, type: 'bug' },
      { ...READY_TO_BUILD, type: null },
      { ...READY_TO_BUILD, isAlone: false },
      { ...READY_TO_BUILD, column: 'Backlog' },
      { ...READY_TO_BUILD, column: 'In Progress' },
    ].map(whyNotBuildable),
  ],
};

test('every way a card can stop is looked at here', () => {
  const exported = Object.keys(stops).filter((name) => !TEXTS.some((text) => text === name));
  assert.deepEqual(Object.keys(EVERY_STOP).sort(), exported.sort());
});

for (const [name, [wayOn, everyNeed]] of Object.entries(EVERY_STOP)) {
  test(`${name}: the options offer the way on "${wayOn}", and no other`, () => {
    for (const needs of everyNeed) {
      assert.ok(needs);
      const options = needs.options.join('\n');
      assert.equal(needs.wayOn, wayOn);
      assert.equal(options.includes('`Answer: ...`'), wayOn === 'answer', options);
      const goesOnFromReady =
        /move the card to Ready( without an answer)?: .*(goes on|tries again|decides itself|follows)/;
      assert.equal(goesOnFromReady.test(options), wayOn !== 'none', options);
      if (wayOn !== 'none') assert.doesNotMatch(options, /In Progress/);
    }
  });
}

for (const [name, [wayOn, everyNeed]] of Object.entries(EVERY_STOP)) {
  test(`${name}: its NEEDS YOU asks for ${wayOn === 'answer' ? 'an' : 'no'} answer`, () => {
    for (const needs of everyNeed) {
      assert.ok(needs);
      assert.equal(asksForAnswer(optionsIn(needsYouText(needs))), wayOn === 'answer');
    }
  });
}

test('what has happened asks for no answer, though it quotes a question', () => {
  const quoted = needsYouText(questionForUser(openQuestion(), null));
  const needs = stops.leftToUser(`It said:\n${quoted}`, BRANCH);
  assert.equal(asksForAnswer(optionsIn(needsYouText(needs))), false);
});

test('no NEEDS YOU advises deleting anything', () => {
  for (const needs of Object.values(EVERY_STOP).flatMap(([, everyNeed]) => everyNeed)) {
    assert.ok(needs);
    assert.doesNotMatch(needsYouText(needs), /delet|remov|prune|branch -d/i);
  }
});

test('a folder where the worktree would go is left, and the card is made again', () => {
  assert.deepEqual(stops.worktreeFolderTaken('/clone/.claude/worktrees/kan-1-x'), {
    happened:
      "temper did not make the card's worktree, as `/clone/.claude/worktrees/kan-1-x` is already there. It may hold work, so leave it.",
    wayOn: 'none',
    options: [`${NEW_CARD}: it gets a folder of its own`, 'build it yourself with /temper:work'],
  });
});

test('a Story in Ready that stands alone can be built', () => {
  assert.equal(whyNotBuildable({ type: 'story', isAlone: true, column: 'Ready' }), null);
});

const buildLater = (ticket: string) => [
  'build it yourself with /temper:work',
  `leave it in Blocked until ${ticket} is done, then move it to Ready`,
];

for (const [what, card, reason, ticket] of [
  ['a Bug', { type: 'bug', isAlone: true }, 'This card is a Bug', 'TEMPER-129'],
  ['a Chore', { type: 'chore', isAlone: true }, 'This card is a Chore', 'TEMPER-129'],
  ['an Improvement', { type: 'improvement', isAlone: true }, 'This card is an Improvement', 'TEMPER-129'],
  ['a Spike', { type: 'spike', isAlone: true }, 'This card is a Spike', 'TEMPER-129'],
  ['an Epic', { type: 'epic', isAlone: true }, 'This card is an Epic', 'TEMPER-110'],
  ['an Initiative', { type: 'initiative', isAlone: true }, 'This card is an Initiative', 'TEMPER-110'],
  [
    'a Story inside an Epic',
    { type: 'story', isAlone: false },
    'This card is part of an Epic or an Initiative',
    'TEMPER-110',
  ],
  [
    'a Bug inside an Epic',
    { type: 'bug', isAlone: false },
    'This card is part of an Epic or an Initiative',
    'TEMPER-110',
  ],
] satisfies [string, { type: string; isAlone: boolean }, string, string][]) {
  test(`${what} cannot be built yet, and the reason names ${ticket}`, () => {
    assert.deepEqual(whyNotBuildable({ ...card, column: 'Ready' }), {
      happened: `${reason}, and temper cannot build that until ${ticket} is done (a card on temper's own board).`,
      wayOn: 'none',
      options: buildLater(ticket),
    });
  });
}

for (const [type, happened] of [
  [null, 'This card has no type label.'],
  ['task', 'temper does not know the type label type:task.'],
] satisfies [string | null, string][]) {
  test(`a card with the type ${type} needs a type label`, () => {
    assert.deepEqual(whyNotBuildable({ type, isAlone: true, column: 'Ready' }), {
      happened,
      wayOn: 'none',
      options: [
        'give the card the label type:story, if it is a Story, then move it to Ready',
        'build it yourself with /temper:work',
      ],
    });
  });
}

test('a Story in any other column is not built, naming the column', () => {
  assert.deepEqual(whyNotBuildable({ type: 'story', isAlone: true, column: 'Backlog' }), {
    happened: 'This card is in Backlog, and temper builds only cards in Ready.',
    wayOn: 'none',
    options: ['move the card to Ready', 'build it yourself with /temper:work'],
  });
});

test('a Story In Progress of which temper knows nothing is to be moved to Ready', () => {
  assert.deepEqual(whyNotBuildable({ type: 'story', isAlone: true, column: 'In Progress' }), {
    happened: 'This card is in In Progress, and temper builds only cards in Ready.',
    wayOn: 'none',
    options: ['move the card to Ready', 'build it yourself with /temper:work'],
  });
});

test('needsYouText: what happened, then the options by letter, the first one recommended', () => {
  assert.equal(
    needsYouText({ happened: 'The install failed.', wayOn: 'ready', options: ['fix it', 'start again'] }),
    [
      '✋ **NEEDS YOU**',
      '**What happened:** The install failed.',
      '**What you can do:**',
      '- A (recommended): fix it',
      '- B: start again',
    ].join('\n'),
  );
});

test('needsYouText: what else the user must know stands apart, and is there however long the reason is', () => {
  const happened = `It failed:\n\`\`\`text\n${'a long line\n'.repeat(2_000)}\`\`\``;
  const text = needsYouText({ happened, also: ['One thing.', 'Another thing.'], wayOn: 'ready', options: ['fix it'] });
  assert.match(text, /\n… cut to fit\n```\n\*\*Also:\*\* One thing\. Another thing\.\n\*\*What you can do:\*\*\n- A/);
  assert.ok(needsYouText({ happened, also: [happened], wayOn: 'ready', options: ['fix it'] }).length < 9_500);
});
