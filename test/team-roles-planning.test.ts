import assert from 'node:assert/strict';
import { test } from 'node:test';
import { piecesIn } from '../lib/team/core/decisions/pieces.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import { commentAnswersIn } from '../lib/team/core/roles/comment-answers.ts';
import type { Answered, HandoffFacts, Note, RetryNote, Role } from '../lib/team/core/types.ts';
import { splitOf } from '../lib/team/core/roles/tech-lead.ts';
import { startLines } from './helpers/handoff-text.ts';

const facts: HandoffFacts = { ...STORY_FACTS, designFiles: null, changedFiles: [], committedFiles: [] };

function handoff(...lines: string[]): string {
  return [...lines, 'done'].join('\n');
}

const COPY = '.scratch/pick-queue/research/sources/bullmq.html:212';
const SOURCE = `- https://docs.bullmq.io/guide/introduction — ${COPY} — "BullMQ is a Node.js library"`;

type ResearchChanges = { sources?: string[]; options?: string[] };

function research(changes: ResearchChanges): string {
  const { sources = [SOURCE], options = ['- BullMQ', '- pg-boss'] } = changes;
  return handoff(
    ...startLines('researcher'),
    'topic: Which queue fits?',
    'research: .scratch/pick-queue/research/queue.md',
    'sources:',
    ...sources,
    'options:',
    ...options,
    'recommendation: pg-boss',
  );
}

test('the planning roles load their skills', () => {
  assert.deepEqual(ROLE_SPECS.researcher.skills, ['mattpocock-skills:research']);
  assert.deepEqual(ROLE_SPECS.architect.skills, ['mattpocock-skills:codebase-design']);
  assert.deepEqual(ROLE_SPECS['tech-lead'].skills, []);
});

test('Researcher: the subject of the research is the topic key', () => {
  const read = readHandoff('card.researcher.r1.s1.md', research({}), facts);
  assert.equal('fields' in read && read.fields.topic, 'Which queue fits?');
});

test('Researcher: a question alone is a question handoff', () => {
  const text = handoff(...startLines('researcher', { to: 'user' }), 'question: Which queue fits?');
  const read = readHandoff('card.researcher.r1.s1.md', text, facts);
  assert.deepEqual('kind' in read && read.kind === 'question' && read.questions, ['Which queue fits?']);
});

test('Researcher: a question beside the finished research is refused', () => {
  const read = readHandoff(
    'card.researcher.r1.s1.md',
    research({}).replace('to: watcher', 'to: user').replace('topic:', 'question: may I use Redis?\ntopic:'),
    facts,
  );
  assert.deepEqual(read, { refused: 'researcher handoff: question: a handoff that asks a question has no other keys' });
});

const MISFIT_SOURCE =
  'sources: expected "sources:" then "- <https link, or file:line> — <copy>:<line> — "<quote>"" lines: ';

for (const [what, changes, reason] of [
  ['one option', { options: ['- BullMQ'] }, 'options: give at least 2 options, one "- <option>" each'],
  [
    'a source without a link',
    { sources: [`- the BullMQ docs — ${COPY} — "BullMQ is a Node.js library"`] },
    `${MISFIT_SOURCE}the BullMQ docs — ${COPY} — "BullMQ is a Node.js library"`,
  ],
  [
    'a source with words before its link',
    { sources: [`- the docs https://docs.bullmq.io — ${COPY} — "BullMQ is a Node.js library"`] },
    `${MISFIT_SOURCE}the docs https://docs.bullmq.io — ${COPY} — "BullMQ is a Node.js library"`,
  ],
  [
    'a source without a quote',
    { sources: [`- https://docs.bullmq.io/guide/introduction — ${COPY}`] },
    `${MISFIT_SOURCE}https://docs.bullmq.io/guide/introduction — ${COPY}`,
  ],
] satisfies [string, ResearchChanges, string][]) {
  test(`Researcher: ${what} is refused`, () => {
    const read = readHandoff('card.researcher.r1.s1.md', research(changes), facts);
    assert.deepEqual(read, { refused: `researcher handoff: ${reason}` });
  });
}

const COUNT_SHAPE = '<a whole number above 0>';

for (const files of ['0', 'four', '2.5', 'none']) {
  test(`Architect: files ${files} is refused`, () => {
    const read = readHandoff(
      'card.architect.r1.s1.md',
      handoff(...startLines('architect'), 'design: .scratch/csv/design.md', `files: ${files}`),
      facts,
    );
    assert.deepEqual(read, { refused: `architect handoff: files: expected "files: ${COUNT_SHAPE}": ${files}` });
  });
}

function techLead(...lines: string[]): ReturnType<typeof readHandoff> {
  return readHandoff('card.tech-lead.r1.s1.md', handoff(...startLines('tech-lead'), ...lines), facts);
}

const PLAN = 'plan: .scratch/csv/plan.md';
const SPLIT = ['split:', '- 5 points — Export to CSV — C1', '- 3 points — Import from CSV — C2'];

test('Tech lead: points 4 is refused, naming the points allowed', () => {
  assert.deepEqual(techLead('points: 4', PLAN, 'tasks: 2'), {
    refused: 'tech-lead handoff: points: 4 is not one of 1|2|3|5|8|13',
  });
});

test('Tech lead: tasks 0 is refused', () => {
  assert.deepEqual(techLead('points: 3', PLAN, 'tasks: 0'), {
    refused: `tech-lead handoff: tasks: expected "tasks: ${COUNT_SHAPE}": 0`,
  });
});

for (const points of ['8', '13']) {
  test(`Tech lead: at ${points} points a split comes with the plan of its first piece`, () => {
    const read = techLead(`points: ${points}`, PLAN, 'tasks: 1', ...SPLIT);
    assert.ok('kind' in read && read.kind === 'done', JSON.stringify(read));
    assert.equal(read.fields.points, points);
    assert.deepEqual(piecesIn(read), [
      { points: 5, name: 'Export to CSV', criteria: ['C1'] },
      { points: 3, name: 'Import from CSV', criteria: ['C2'] },
    ]);
  });
}

const AT_ANY_SIZE = 'when points is 1, 2, 3, 5, 8 or 13';
const SPLIT_ITEMS = '"split:" then "- <points> points — <name> — C1, C2" lines';

for (const [what, lines, reason] of [
  [
    '8 points and no split',
    ['points: 8', PLAN, 'tasks: 1'],
    `split is missing, expected ${SPLIT_ITEMS}, when points is 8 or 13`,
  ],
  ['a split at 5 points', ['points: 5', PLAN, 'tasks: 2', ...SPLIT], 'split is given only when points is 8 or 13'],
  [
    'a split without tasks',
    ['points: 8', PLAN, ...SPLIT],
    `tasks is missing, expected "tasks: ${COUNT_SHAPE}", ${AT_ANY_SIZE}`,
  ],
  [
    'a split without a plan',
    ['points: 8', 'tasks: 2', ...SPLIT],
    `plan is missing, expected "plan: <value>", ${AT_ANY_SIZE}`,
  ],
  [
    'a piece in another shape',
    ['points: 8', PLAN, 'tasks: 1', 'split:', '- Export to CSV'],
    'split: expected "split:" then "- <points> points — <name> — C1, C2" lines: Export to CSV',
  ],
] satisfies [string, string[], string][]) {
  test(`Tech lead: ${what} is refused`, () => {
    assert.deepEqual(techLead(...lines), { refused: `tech-lead handoff: ${reason}` });
  });
}

const DID_NOT_HELP: Note = {
  from: 'watcher',
  to: 'tech-lead',
  about: { role: null, task: 'card', round: 1 },
  reason: 'fix-did-not-help',
};

test('Tech lead: a look at a fix that did not help gives why and what to do differently, and no plan', () => {
  const look = (...lines: string[]) =>
    readHandoff('card.tech-lead.r1.s1.md', handoff(...startLines('tech-lead'), ...lines), {
      ...facts,
      note: DID_NOT_HELP,
    });
  const WHY = 'why: lib/a.ts:3 counts one click';
  const DIFFERENTLY = 'differently: count each click there';
  const read = look(WHY, DIFFERENTLY);
  assert.ok('fields' in read, JSON.stringify(read));
  assert.deepEqual(read.fields, { why: 'lib/a.ts:3 counts one click', differently: 'count each click there' });
  assert.deepEqual(look(WHY), {
    refused: 'tech-lead handoff: differently is missing, expected "differently: <value>"',
  });
  assert.deepEqual(look(WHY, DIFFERENTLY, PLAN), {
    refused: 'tech-lead handoff: unknown key plan; the keys are why, differently',
  });
});

const aComment = (n: number) => ({ n, author: 'ana', text: `comment ${n}`, place: null, decided: null });
const COMMENTS: Note = {
  from: 'user',
  to: 'tech-lead',
  about: { role: null, task: 'card', round: 1 },
  reason: 'changes-requested',
  comments: [aComment(1), aComment(2), aComment(3)],
};
const ANSWERED = ['comments:', '- P1 — change — the text becomes "Download"', '- P2 — no change — it is a CSV file'];
const UNCLEAR = '- P3 – unclear – which one — the top one – or the other?';

function answerToComments(...lines: string[]): ReturnType<typeof readHandoff> {
  const text = handoff(...startLines('tech-lead'), ...lines);
  return readHandoff('card.tech-lead.r1.s1.md', text, { ...facts, note: COMMENTS });
}

test('Tech lead: each comment is answered as change, no change or unclear, in any order', () => {
  const [key, change, noChange] = ANSWERED;
  const read = answerToComments(key, UNCLEAR, change, noChange);
  assert.ok('kind' in read && read.kind === 'done', JSON.stringify(read));
  assert.deepEqual(commentAnswersIn(read), [
    { n: 3, kind: 'unclear', words: 'which one — the top one – or the other?' },
    { n: 1, kind: 'change', words: 'the text becomes "Download"' },
    { n: 2, kind: 'no change', words: 'it is a CSV file' },
  ]);
});

test('Tech lead: a report without comments has no answers to any', () => {
  const read = techLead('points: 3', PLAN, 'tasks: 2');
  assert.ok('kind' in read && read.kind === 'done', JSON.stringify(read));
  assert.deepEqual(commentAnswersIn(read), []);
});

const COMMENT_ITEMS = '"comments:" then "- <id> — change|no change|unclear — <one sentence>" lines';

for (const [what, lines, reason] of [
  ['a comment left out', ANSWERED, 'comments: P3 has no answer'],
  ['a comment answered twice', [...ANSWERED, UNCLEAR, '- P1 — unclear — what?'], 'comments: P1 is answered twice'],
  [
    'an answer to no comment of the note',
    [...ANSWERED, UNCLEAR, '- P4 — change — x'],
    'comments: P4 is not in the note',
  ],
  ['no answers at all', ['points: 3', PLAN, 'tasks: 2'], 'unknown keys points, plan, tasks; the keys are comments'],
  ['a plan beside the answers', [...ANSWERED, UNCLEAR, PLAN], 'unknown key plan; the keys are comments'],
  ['an answer beside the answers', [...ANSWERED, UNCLEAR, 'answer: Yes.'], 'unknown key answer; the keys are comments'],
  ['another kind of answer', ['comments:', '- P1 — maybe — x'], `comments: expected ${COMMENT_ITEMS}: P1 — maybe — x`],
  ['an answer without words', ['comments:', '- P1 — change'], `comments: expected ${COMMENT_ITEMS}: P1 — change`],
] satisfies [string, string[], string][]) {
  test(`Tech lead on comments: ${what} is refused`, () => {
    assert.deepEqual(answerToComments(...lines), { refused: `tech-lead handoff: ${reason}` });
  });
}

test('Tech lead: without comments in the note, answers to comments are an unknown key', () => {
  assert.deepEqual(techLead(...ANSWERED), {
    refused: 'tech-lead handoff: unknown key comments; the keys are points, plan, tasks, split',
  });
});

function questionTo(role: Role): Note {
  return {
    from: 'engineer',
    to: role,
    about: { role: 'engineer', task: 2, round: 1 },
    reason: 'question',
    questions: ['Where does the quoting go?'],
  };
}

function reply(role: Role, ...lines: string[]): ReturnType<typeof readHandoff> {
  const start = startLines(role, { to: 'engineer', about: 'engineer, task 2, round 1' });
  return readHandoff(`card.${role}.r1.s1.md`, handoff(...start, ...lines), { ...facts, note: questionTo(role) });
}

const ANSWER = 'answer: In lib/export/csv.ts, inside quoteField.';
const DESIGN_KEYS = ['design: .scratch/csv/design.md', 'files: 4'];

function decisionOnBug(retryNotes: readonly RetryNote[]): ReturnType<typeof readHandoff> {
  const note: Note = {
    from: 'watcher',
    to: 'architect',
    about: { role: 'engineer', task: 2, round: 1 },
    reason: 'decision-needed',
    mayMakeCard: true,
    why: 'a file is needed',
    open: ['outside the design: README.md — it names the flag'],
  };
  const start = startLines('architect', { to: 'watcher', about: 'engineer, task 2, round 1' });
  const text = handoff(...start, ANSWER, ...DESIGN_KEYS);
  return readHandoff('card.architect.r1.s1.md', text, { ...facts, cardType: 'bug', note, retryNotes });
}

const rootCauseWith = (structure: 'yes' | 'no'): RetryNote => ({
  reason: 'root-cause-found',
  to: 'architect',
  about: { role: 'architect', task: 'card', round: 1 },
  cause: 'toCsv never quotes',
  reproduce: 'node --test test/a.test.ts — 1 fail',
  evidence: ['lib/a.ts:3 — it joins'],
  structure,
});

test('Architect: on a bug without a design, an answer or a decision cannot bring one', () => {
  const refused = 'architect handoff: unknown keys design, files; the keys are answer, new-card';
  assert.deepEqual(decisionOnBug([rootCauseWith('no')]), { refused });
  assert.deepEqual(decisionOnBug([]), { refused });
});

test('Architect: on a bug whose structure changes, a decision may change the design', () => {
  const read = decisionOnBug([rootCauseWith('yes')]);
  assert.ok('fields' in read, JSON.stringify(read));
});

for (const [role, normalKeys] of [
  ['architect', ['design: .scratch/csv/design.md', 'files: 4']],
  ['tech-lead', ['points: 3', PLAN, 'tasks: 2']],
] satisfies [Role, string[]][]) {
  test(`${role}: asked a question, an answer alone is a finished handoff`, () => {
    const read = reply(role, ANSWER);
    assert.ok('fields' in read, JSON.stringify(read));
    assert.equal(read.fields.answer, 'In lib/export/csv.ts, inside quoteField.');
  });

  test(`${role}: asked a question, the normal keys may stand beside the answer`, () => {
    const read = reply(role, ANSWER, ...normalKeys);
    assert.ok('fields' in read, JSON.stringify(read));
  });

  test(`${role}: asked a question, a reply with no answer is refused`, () => {
    assert.deepEqual(reply(role, ...normalKeys), {
      refused: `${role} handoff: answer is missing, expected "answer: <value>"`,
    });
  });

  test(`${role}: asked nothing, an answer is an unknown key`, () => {
    const text = handoff(...startLines(role), ...normalKeys, ANSWER);
    const read = readHandoff(`card.${role}.r1.s1.md`, text, facts);
    assert.match('refused' in read ? read.refused : '', /handoff: unknown key answer; the keys are /);
  });
}

for (const [given, missing] of [
  ['design: .scratch/csv/design.md', 'files'],
  ['files: 4', 'design'],
]) {
  test(`Architect: an answer with ${given.split(':')[0]} and no ${missing} is refused`, () => {
    assert.deepEqual(reply('architect', ANSWER, given), {
      refused: `architect handoff: ${missing} is missing: give design and files together, or neither`,
    });
  });
}

test('Tech lead: an answer with a plan and no points is refused', () => {
  assert.deepEqual(reply('tech-lead', ANSWER, PLAN), {
    refused: `tech-lead handoff: plan is given only ${AT_ANY_SIZE}`,
  });
});

test('Tech lead: an answer can split the card, with the plan of the first piece', () => {
  const read = reply('tech-lead', ANSWER, 'points: 8', PLAN, 'tasks: 2', ...SPLIT);
  assert.ok('fields' in read, JSON.stringify(read));
});

for (const [missing, lines] of [
  ['plan', ['tasks: 2', ...SPLIT]],
  ['tasks', [PLAN, ...SPLIT]],
  ['split', [PLAN, 'tasks: 2']],
] satisfies [string, string[]][]) {
  test(`Tech lead: an answer with 8 points and no ${missing} is refused`, () => {
    const read = reply('tech-lead', ANSWER, 'points: 8', ...lines);
    assert.match('refused' in read ? read.refused : '', new RegExp(`^tech-lead handoff: ${missing} is missing, `));
  });
}

const PLAN_PIECE: Note = {
  from: 'watcher',
  to: 'tech-lead',
  about: { role: null, task: 'card', round: 2 },
  reason: 'plan-piece',
  name: 'Import from CSV',
  criteria: ['C2'],
  ticket: null,
};
const CARD_SPLIT: RetryNote = {
  reason: 'card-split',
  to: 'tech-lead',
  about: { role: 'tech-lead', task: 'card', round: 1 },
  pieces: [
    { name: 'Export to CSV', criteria: ['C1'], ticket: null, isLeftOut: false },
    { name: 'Import from CSV', criteria: ['C2'], ticket: null, isLeftOut: false },
  ],
  criteria: ['C1', 'C2'],
  droppedTasks: [],
};

for (const [when, split, start, answer, keys] of [
  ['that plans the next piece', { note: PLAN_PIECE, retryNotes: [] }, {}, [], 'points, plan, tasks'],
  [
    'that answers on a split card',
    { note: questionTo('tech-lead'), retryNotes: [CARD_SPLIT] },
    { to: 'engineer', about: 'engineer, task 2, round 1' },
    [ANSWER],
    'answer, points, plan, tasks',
  ],
] satisfies [string, Pick<HandoffFacts, 'note' | 'retryNotes'>, Parameters<typeof startLines>[1], string[], string][]) {
  const onSplitCard = (...lines: string[]) =>
    readHandoff('card.tech-lead.r1.s1.md', handoff(...startLines('tech-lead', start), ...answer, ...lines), {
      ...facts,
      ...split,
    });

  test(`Tech lead ${when}: a piece of 5 points has a plan`, () => {
    const read = onSplitCard('points: 5', PLAN, 'tasks: 2');
    assert.ok('fields' in read, JSON.stringify(read));
  });

  test(`Tech lead ${when}: 8 points stand alone`, () => {
    const read = onSplitCard('points: 8');
    assert.ok('fields' in read, JSON.stringify(read));
  });

  test(`Tech lead ${when}: a plan at 8 points is refused`, () => {
    assert.deepEqual(onSplitCard('points: 8', PLAN, 'tasks: 2'), {
      refused: 'tech-lead handoff: plan is given only when points is 1, 2, 3 or 5',
    });
  });

  test(`Tech lead ${when}: a second split is an unknown key`, () => {
    assert.deepEqual(onSplitCard('points: 8', PLAN, 'tasks: 2', ...SPLIT), {
      refused: `tech-lead handoff: unknown key split; the keys are ${keys}`,
    });
  });
}

const FULL_MEMORY: Note = {
  from: 'watcher',
  to: 'tech-lead',
  about: { role: 'engineer', task: 2, round: 1 },
  reason: 'memory-full',
  task: 2,
  tokens: 210_000,
  commits: '4f1c2ab..9e8d7c6',
};

function splitOfTask(...lines: string[]): ReturnType<typeof readHandoff> {
  return splitAfter([], ...lines);
}

function splitAfter(retryNotes: RetryNote[], ...lines: string[]): ReturnType<typeof readHandoff> {
  const text = handoff(...startLines('tech-lead', { about: 'engineer, task 2, round 1' }), ...lines);
  return readHandoff('card.tech-lead.r2.s1.md', text, { ...facts, note: FULL_MEMORY, retryNotes });
}

const SPLIT_TASK = ['answer: The reading is there, so finish that alone.', PLAN, 'tasks: 4'];

test('Tech lead on a full memory: the report says which task became how many', () => {
  const read = splitOfTask(...SPLIT_TASK, 'split-into: 2');
  assert.ok('fields' in read, JSON.stringify(read));
  assert.deepEqual(splitOf(FULL_MEMORY, read.fields), { task: 2, into: 2 });
  assert.equal(splitOf(questionTo('tech-lead'), read.fields), null);
});

const SPLIT_INTO_SHAPE = 'split-into: <a whole number above 0>';
const LEFT_AS_IT_IS = [...SPLIT_TASK, 'split-into: 1'];
const ONLY_THE_USER = 'split-into: 1 leaves the task as it is, which only the user can decide: split it, or ask them';
const SPLIT_KEYS = 'the keys are answer, plan, tasks, split-into';
for (const [what, lines, reason] of [
  ['no split-into', SPLIT_TASK, `split-into is missing, expected "${SPLIT_INTO_SHAPE}"`],
  ['a split into 0', [...SPLIT_TASK, 'split-into: 0'], `split-into: expected "${SPLIT_INTO_SHAPE}": 0`],
  ['a task left as it is without the word of the user', LEFT_AS_IT_IS, ONLY_THE_USER],
  ['a split into 02', [...SPLIT_TASK, 'split-into: 02'], `split-into: expected "${SPLIT_INTO_SHAPE}": 02`],
  ['a split of the card beside it', [...SPLIT_TASK, 'split-into: 2', ...SPLIT], `unknown key split; ${SPLIT_KEYS}`],
  ['points beside it', [...SPLIT_TASK, 'split-into: 2', 'points: 3'], `unknown key points; ${SPLIT_KEYS}`],
  ['an answer alone', [SPLIT_TASK[0]], 'plan is missing, expected "plan: <value>"'],
] satisfies [string, string[], string][]) {
  test(`Tech lead on a full memory: ${what} is refused`, () => {
    assert.deepEqual(splitOfTask(...lines), { refused: `tech-lead handoff: ${reason}` });
  });
}

const WORD_OF_USER: Answered = {
  reason: 'answered',
  from: 'user',
  to: 'tech-lead',
  about: { role: 'tech-lead', task: 'card', round: 2 },
  questions: ['May task 2 go on as it is?'],
  answer: 'Yes, go on as it is.',
  notes: null,
};

for (const [what, word] of [
  ['the user answered', WORD_OF_USER],
  ['the user moved the card to Ready without an answer', { ...WORD_OF_USER, answer: null }],
] satisfies [string, Answered][]) {
  test(`Tech lead on a full memory: the task may stay as it is once ${what}`, () => {
    const read = splitAfter([word], ...LEFT_AS_IT_IS);
    assert.ok('fields' in read, JSON.stringify(read));
    assert.deepEqual(splitOf(FULL_MEMORY, read.fields), { task: 2, into: 1 });
  });
}

test('Tech lead on a full memory: an answer of the Architect does not let the task stay as it is', () => {
  const read = splitAfter([{ ...WORD_OF_USER, from: 'architect' }], ...LEFT_AS_IT_IS);
  assert.deepEqual(read, { refused: `tech-lead handoff: ${ONLY_THE_USER}` });
});

test('Tech lead: a split into tasks is taken up to any number', () => {
  assert.ok('fields' in splitOfTask(...SPLIT_TASK, 'split-into: 10'));
});

test('Tech lead: without a full memory, split-into is an unknown key', () => {
  assert.deepEqual(techLead('points: 3', PLAN, 'tasks: 2', 'split-into: 2'), {
    refused: 'tech-lead handoff: unknown key split-into; the keys are points, plan, tasks, split',
  });
  const answer = reply('tech-lead', 'answer: Yes.', 'split-into: 2');
  assert.match('refused' in answer ? answer.refused : '', /unknown key split-into/);
});

for (const [role, name, workKeys] of [
  ['architect', 'Architect', ['design: .scratch/csv/design.md', 'files: 4']],
  ['tech-lead', 'Tech lead', ['points: 3', PLAN, 'tasks: 2']],
] satisfies [Role, string, string[]][]) {
  const committedCode = { ...facts, committedFiles: ['lib/csv.ts'] };
  const refused = `${role} handoff: the ${name} commits nothing outside .scratch/: undo your changes to lib/csv.ts with a new commit, such as git revert <commit>, and never rewrite commits, as they may be on GitHub already`;

  test(`${name}: a report that comes with committed code is refused`, () => {
    const text = handoff(...startLines(role), ...workKeys);
    assert.deepEqual(readHandoff(`card.${role}.r1.s1.md`, text, committedCode), { refused });
  });

  test(`${name}: an answer that comes with committed code is refused`, () => {
    const start = startLines(role, { to: 'engineer', about: 'engineer, task 2, round 1' });
    const given = { ...committedCode, note: questionTo(role) };
    assert.deepEqual(readHandoff(`card.${role}.r1.s1.md`, handoff(...start, ANSWER), given), { refused });
  });
}

test('Researcher: asked a question, its recommendation is the answer and no answer key is asked for', () => {
  const text = research({})
    .replace('to: watcher', 'to: engineer')
    .replace('the whole card, round 1', 'engineer, task 2, round 1');
  const read = readHandoff('card.researcher.r1.s1.md', text, { ...facts, note: questionTo('researcher') });
  assert.ok('fields' in read, JSON.stringify(read));
});
