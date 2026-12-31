import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SUMMARY_LINE } from '../lib/team/core/handoff-lines.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { mayAsk } from '../lib/team/core/may-ask.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import { ROLES, type HandoffFacts, type Note, type Party, type Role } from '../lib/team/core/types.ts';
import { startLines } from './helpers/handoff-text.ts';

const facts: HandoffFacts = {
  ...STORY_FACTS,
  designFiles: null,
  changedFiles: ['test/a.test.ts'],
  committedFiles: ['test/a.test.ts'],
  changedByCardAndBase: [],
};
const nothingCommitted: HandoffFacts = { ...facts, changedFiles: [], committedFiles: [] };

const ABOUT = 'task 2, round 1';
const START = startLines('engineer', { about: ABOUT });
const [FROM, TO, ABOUT_LINE, SUMMARY] = START;
const KEYS = [
  'commit: 9f8e7d6',
  'test-failed-before-code:',
  '- node --test test/a.test.ts — 1 fail',
  'test-passed-after-code:',
  '- node --test test/a.test.ts — 1 pass',
];
const STUCK = ['command: pnpm test', 'stuck: boom'];
const ASKING = ['question: which port?'];

type Read = ReturnType<typeof readHandoff>;

function engineer(...lines: string[]): Read {
  return readHandoff('2.engineer.r1.s1.md', [...lines, 'done'].join('\n'), facts);
}

function engineerTo(to: string): string[] {
  return [FROM, `to: ${to}`, ABOUT_LINE, SUMMARY];
}

const FROM_SHAPE = 'from: <your role>';
const TO_SHAPE = 'to: <who reads it>';
const ABOUT_SHAPE = 'about: <the whole card or task n>, round <r>';
const EXPECTED_ABOUT = `about: expected "about: ${ABOUT}"`;
const EXPECTED_TO = 'to: expected "to: watcher"';
const EXPECTED_SUMMARY = `summary: expected "${SUMMARY_LINE}"`;
const MAY = 'to: engineer may ask one of architect, tech-lead, researcher, user, not';

const REFUSED: [what: string, lines: string[], reason: string][] = [
  ['no from', [TO, ABOUT_LINE, SUMMARY, ...KEYS], `line 1 of a handoff is "${FROM_SHAPE}"`],
  [
    'the starting lines in another order',
    [FROM, ABOUT_LINE, TO, SUMMARY, ...KEYS],
    `line 2 of a handoff is "${TO_SHAPE}"`,
  ],
  ['no about', [FROM, TO, SUMMARY, ...KEYS], `line 3 of a handoff is "${ABOUT_SHAPE}"`],
  ['no summary', [FROM, TO, ABOUT_LINE, ...KEYS], `line 4 of a handoff is "${SUMMARY_LINE}"`],
  ['nothing but done', [], `line 1 of a handoff is "${FROM_SHAPE}"`],
  [
    'from written as an item',
    ['from:', '- engineer', TO, ABOUT_LINE, SUMMARY, ...KEYS],
    `from: expected "${FROM_SHAPE}"`,
  ],
  ['to written as an item', [FROM, 'to:', '- watcher', ABOUT_LINE, SUMMARY, ...KEYS], `to: expected "${TO_SHAPE}"`],
  [
    'about written as an item',
    [FROM, TO, 'about:', `- ${ABOUT}`, SUMMARY, ...KEYS],
    `about: expected "${ABOUT_SHAPE}"`,
  ],
  ["another role's from", ['from: reviewer', TO, ABOUT_LINE, SUMMARY, ...KEYS], 'from: expected "from: engineer"'],
  ['another task', [FROM, TO, 'about: task 3, round 1', SUMMARY, ...KEYS], EXPECTED_ABOUT],
  ['another round', [FROM, TO, 'about: task 2, round 2', SUMMARY, ...KEYS], EXPECTED_ABOUT],
  ['a finished handoff to the user', [...engineerTo('user'), ...KEYS], EXPECTED_TO],
  ['a stuck handoff to the user', [...engineerTo('user'), ...STUCK], EXPECTED_TO],
  ['a question to someone the role may not ask', [...engineerTo('qa'), ...ASKING], `${MAY} "qa"`],
  ['a question to two people', [...engineerTo('architect, user'), ...ASKING], `${MAY} "architect, user"`],
  ['a question to nobody', [FROM, 'to:', ABOUT_LINE, SUMMARY, ...ASKING], `${MAY} ""`],
  ['an empty summary', [FROM, TO, ABOUT_LINE, 'summary:', ...KEYS], EXPECTED_SUMMARY],
  ['the summary placeholder copied', [FROM, TO, ABOUT_LINE, SUMMARY_LINE, ...KEYS], EXPECTED_SUMMARY],
  ['from given again after the summary', [...START, FROM, ...KEYS], 'from is given twice'],
];

for (const [what, lines, reason] of REFUSED) {
  test(`a handoff with ${what} is refused`, () => {
    assert.deepEqual(engineer(...lines), { refused: `engineer handoff: ${reason}` });
  });
}

function assertRead(read: Read, expected: { kind: string; summary: string; to?: Party }): void {
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  const { kind, summary } = read;
  assert.deepEqual({ kind, summary, ...('to' in read ? { to: read.to } : {}) }, expected);
}

test('a finished handoff returns its summary', () => {
  assertRead(engineer(...START, ...KEYS), { kind: 'done', summary: 'Did the job.' });
});

test('a stuck handoff returns its summary', () => {
  assertRead(engineer(...START, ...STUCK), { kind: 'stuck', summary: 'Did the job.' });
});

test('a handoff that asks returns its summary and whom it asks', () => {
  const read = engineer(...engineerTo('architect'), ...ASKING);
  assertRead(read, { kind: 'question', summary: 'Did the job.', to: 'architect' });
});

test('starting lines with windows line endings and trailing spaces are read', () => {
  const text = [...START.map((line) => `${line}  `), ...STUCK, 'done', ''].join('\r\n');
  const read = readHandoff('2.engineer.r1.s1.md', text, facts);
  assert.equal('summary' in read && read.summary, 'Did the job.');
});

test('a summary with colons in it is read whole', () => {
  const read = engineer(FROM, TO, ABOUT_LINE, 'summary: R1: fixed, and the tests pass', ...KEYS);
  assert.equal('summary' in read && read.summary, 'R1: fixed, and the tests pass');
});

const questionNote: Note = {
  from: 'engineer',
  to: 'architect',
  about: { role: 'engineer', task: 2, round: 1 },
  reason: 'question',
  questions: ['which port?'],
};

function architect(lines: string[]): Read {
  return readHandoff('card.architect.r3.s1.md', [...lines, 'done'].join('\n'), {
    ...nothingCommitted,
    note: questionNote,
  });
}

const ASKED_ABOUT = 'engineer, task 2, round 1';
const CHANGED_DESIGN = ['answer: 8080', 'design: d.md', 'files: 2'];

test('a reply to a question goes to the role that asked, about its work', () => {
  const start = startLines('architect', { to: 'engineer', about: ASKED_ABOUT });
  const read = architect([...start, ...CHANGED_DESIGN]);
  assertRead(read, { kind: 'done', summary: 'Did the job.' });
});

test('a reply about its own session instead of the note is refused', () => {
  const start = startLines('architect', { to: 'engineer', about: 'the whole card, round 3' });
  assert.deepEqual(architect([...start, ...CHANGED_DESIGN]), {
    refused: `architect handoff: about: expected "about: ${ASKED_ABOUT}"`,
  });
});

test('a role stuck on a question goes to the watcher, about the work it was asked about', () => {
  const start = startLines('architect', { about: ASKED_ABOUT });
  assertRead(architect([...start, ...STUCK]), { kind: 'stuck', summary: 'Did the job.' });
});

const INVESTIGATED_ABOUT = 'engineer, task 1, round 1';

const investigateNote: Note = {
  from: 'watcher',
  to: 'investigator',
  about: { role: 'engineer', task: 1, round: 1 },
  reason: 'investigate',
  problem: 'the Engineer got stuck',
};

function investigator(about: string): Read {
  const lines = [
    ...startLines('investigator', { about }),
    'path: B',
    'affects: this card',
    'cause: the port is taken',
    'evidence:',
    '- lib/a.ts:3 — the port is hard-coded',
    'done',
  ];
  const investigating: HandoffFacts = { ...nothingCommitted, note: investigateNote };
  return readHandoff('card.investigator.r1.s1.md', lines.join('\n'), investigating);
}

test('a reply to an investigate note is about the work the note names', () => {
  assertRead(investigator(INVESTIGATED_ABOUT), { kind: 'done', summary: 'Did the job.' });
});

test('a reply to an investigate note about its own session is refused', () => {
  assert.deepEqual(investigator('the whole card, round 1'), {
    refused: `investigator handoff: about: expected "about: ${INVESTIGATED_ABOUT}"`,
  });
});

const RESEARCH = [
  'topic: Which queue fits?',
  'research: .scratch/pick-queue/research/queue.md',
  'sources:',
  '- https://docs.bullmq.io/guide/introduction — .scratch/pick-queue/research/sources/bullmq.html:212 — "BullMQ is a Node.js library"',
  'options:',
  '- BullMQ',
  '- pg-boss',
  'recommendation: pg-boss',
];

const wipNote: Note = {
  from: 'watcher',
  to: 'researcher',
  about: { role: null, task: 'card', round: 1 },
  reason: 'wip-saved',
  commit: '4f1c2ab',
};

for (const note of [null, wipNote]) {
  test(`a Spike's research goes to the user with ${note === null ? 'no note' : `a ${note.reason} note`}`, () => {
    const lines = [...startLines('researcher', { to: 'user' }), ...RESEARCH, 'done'];
    const spike: HandoffFacts = { ...nothingCommitted, cardType: 'spike', note };
    const read = readHandoff('card.researcher.r1.s1.md', lines.join('\n'), spike);
    assertRead(read, { kind: 'done', summary: 'Did the job.' });
  });
}

const SPEC_TABLE: Record<Role, Party[]> = {
  researcher: ['user'],
  architect: ['researcher', 'user'],
  'tech-lead': ['architect', 'researcher', 'user'],
  engineer: ['architect', 'tech-lead', 'researcher', 'user'],
  reviewer: ['architect', 'tech-lead', 'researcher'],
  'tech-writer': ['architect', 'researcher', 'user'],
  qa: ['architect', 'researcher', 'user'],
  check: ['architect', 'tech-lead', 'researcher'],
  investigator: ['architect', 'researcher'],
};

for (const role of ROLES) {
  test(`the ${role} may ask whom the spec says, and each of them`, () => {
    assert.deepEqual(mayAsk(role, nothingCommitted), SPEC_TABLE[role]);
    for (const to of SPEC_TABLE[role]) {
      const lines = [...startLines(role, { to }), ...ASKING, 'done'];
      const read = readHandoff(`card.${role}.r1.s1.md`, lines.join('\n'), nothingCommitted);
      assert.equal('to' in read ? read.to : read, to);
    }
  });
}

test('on a card made of a comment, the Tech lead may ask only the user', () => {
  assert.deepEqual(mayAsk('tech-lead', { ...nothingCommitted, cardType: 'comment' }), ['user']);
});

const toInvestigator = { from: 'watcher', to: 'investigator', about: { role: null, task: 'card', round: 1 } } as const;
const ROOT_CAUSE: Note = { ...toInvestigator, reason: 'root-cause' };
const INVESTIGATE: Note = { ...toInvestigator, reason: 'investigate', problem: 'the gate is red' };
const QUIET: Note = {
  ...toInvestigator,
  reason: 'quiet-session',
  quietMinutes: 15,
  runningNow: null,
  log: 'session.jsonl',
  worktree: '/w',
  lastLook: null,
};

function investigatorAsks(to: Party, note: Note) {
  const lines = [...startLines('investigator', { to }), ...ASKING, 'done'];
  return readHandoff('card.investigator.r1.s1.md', lines.join('\n'), { ...nothingCommitted, note });
}

test('an Investigator who looks for a root cause may ask the user too', () => {
  assert.deepEqual(mayAsk('investigator', { note: ROOT_CAUSE, docsOnly: false, cardType: 'bug' }), [
    'architect',
    'researcher',
    'user',
  ]);
  const read = investigatorAsks('user', ROOT_CAUSE);
  assert.equal('to' in read ? read.to : read, 'user');
});

for (const note of [QUIET, INVESTIGATE]) {
  test(`an Investigator with the note ${note.reason} may not ask the user`, () => {
    assert.deepEqual(mayAsk('investigator', { note, docsOnly: false, cardType: 'story' }), ['architect', 'researcher']);
    assert.deepEqual(investigatorAsks('user', note), {
      refused: 'investigator handoff: to: investigator may ask one of architect, researcher, not "user"',
    });
  });
}

for (const [role, note, colleagues] of [
  ['tech-writer', null, ['researcher', 'user']],
  ['check', null, ['researcher']],
  ['investigator', QUIET, ['researcher']],
] satisfies [Role, Note | null, Party[]][]) {
  test(`on a docs-only Chore the ${role} may ask neither the Architect nor the Tech lead`, () => {
    const docsOnly: HandoffFacts = { ...nothingCommitted, cardType: 'chore', docsOnly: true, note };
    assert.deepEqual(mayAsk(role, docsOnly), colleagues);
    const lines = [...startLines(role, { to: 'architect' }), ...ASKING, 'done'];
    assert.deepEqual(readHandoff(`card.${role}.r1.s1.md`, lines.join('\n'), docsOnly), {
      refused: `${role} handoff: to: ${role} may ask one of ${colleagues.join(', ')}, not "architect"`,
    });
  });
}
