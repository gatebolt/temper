import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFindings } from '../lib/team/core/findings.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { findingIdsOf, isFixRound, mayHaveOldTests, noteFileText, noteText } from '../lib/team/core/note.ts';
import { hasWordOfUser, retryNoteText } from '../lib/team/core/retry-note.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import type {
  Answered,
  CardSplitNote,
  Finding,
  HandoffFacts,
  LeftDocsOnlyNote,
  MemoryFullNote,
  Note,
  NoteHeader,
  RetryNote,
  RootCauseNote,
} from '../lib/team/core/types.ts';
import { startLines } from './helpers/handoff-text.ts';

const about = { role: null, task: 2, round: 1 } as const;
const header: NoteHeader = { from: 'engineer', to: 'architect', about };
const headerText = 'from: engineer\nto: architect\nabout: task 2, round 1';

const finding = { id: 'R1', severity: 'blocking', location: 'lib/a.ts:3', text: 'the port is hard-coded' } as const;

for (const note of [
  { ...header, reason: 'review-blocking', task: 2, round: 1, findings: [finding, { ...finding, id: 'R4' }] },
  { ...header, reason: 'check-blocking', findings: [finding, { ...finding, id: 'R4' }] },
  { ...header, reason: 'docs-blocking', findings: [finding, { ...finding, id: 'R4' }] },
  { ...header, reason: 'qa-failed', failures: ['docs: fail'], findings: [finding, { ...finding, id: 'R4' }] },
] satisfies Note[]) {
  test(`findingIdsOf: a ${note.reason} note gives its finding ids in order`, () => {
    assert.deepEqual(findingIdsOf(note), ['R1', 'R4']);
  });
}

for (const note of [
  null,
  { ...header, reason: 'question', questions: ['which port?'] },
  { ...header, reason: 'root-cause' },
  { ...header, reason: 'fix-did-not-help' },
  {
    ...header,
    reason: 'decision-needed',
    mayMakeCard: false,
    why: 'R1 is still open',
    open: ['blocking: R1 lib/a.ts:3 a port'],
  },
] satisfies (Note | null)[]) {
  test(`findingIdsOf: ${note === null ? 'no note' : `a ${note.reason} note`} gives no ids`, () => {
    assert.deepEqual(findingIdsOf(note), []);
  });
}

const blocking: Finding = { id: 'R1', severity: 'blocking', location: 'src/a.ts:4', text: 'the port is hard-coded' };
const minor: Finding = { id: 'R2', severity: 'minor', location: null, text: 'the name says nothing' };
const findingLines = '- blocking: R1 src/a.ts:4 the port is hard-coded\n- minor: R2 the name says nothing';

const texts: readonly [string, Note, string][] = [
  [
    'a review-blocking note',
    { ...header, reason: 'review-blocking', task: 2, round: 1, findings: [blocking, minor] },
    `Review blocking on task 2, round 1:\n${headerText}\nfindings:\n${findingLines}`,
  ],
  [
    'a review-blocking note about the whole card',
    {
      ...header,
      about: { ...about, task: 'card' },
      reason: 'review-blocking',
      task: 'card',
      round: 1,
      findings: [minor],
    },
    'Review blocking on the whole card, round 1:\nfrom: engineer\nto: architect\nabout: the whole card, round 1\nfindings:\n- minor: R2 the name says nothing',
  ],
  [
    'a docs-blocking note',
    { ...header, reason: 'docs-blocking', findings: [blocking, minor] },
    `Docs blocking:\n${headerText}\nfindings:\n${findingLines}`,
  ],
  [
    'a qa-failed note',
    {
      ...header,
      reason: 'qa-failed',
      failures: ['C1 fail — empty file', 'the docs name no flag'],
      findings: [],
    },
    `QA failed:\n${headerText}\nfailures:\n- C1 fail — empty file\n- the docs name no flag`,
  ],
  [
    "a qa-failed note with its reader's own findings",
    { ...header, reason: 'qa-failed', failures: ['the docs name no flag'], findings: [blocking, minor] },
    `QA failed:\n${headerText}\nfailures:\n- the docs name no flag\nfindings:\n${findingLines}`,
  ],
  [
    'a check-blocking note',
    { ...header, reason: 'check-blocking', findings: [blocking, minor] },
    `Check blocking:\n${headerText}\nfindings:\n${findingLines}`,
  ],
  [
    'a land-failed note',
    { ...header, reason: 'land-failed', detail: 'the branch is behind main' },
    `Land failed:\n${headerText}\ndetail: the branch is behind main`,
  ],
  [
    'a ci-failed note',
    { ...header, reason: 'ci-failed', checks: ['CI / test', 'ci/ext'], log: 'not ok 1\n  expected: 2\ndone' },
    `CI failed:\n${headerText}\nchecks:\n- CI / test\n- ci/ext\nlog: not ok 1\n  expected: 2\ndone`,
  ],
  [
    'a conflict note',
    { ...header, reason: 'conflict', files: ['lib/a.ts', 'lib/b.ts'] },
    `Conflict:\n${headerText}\nfiles:\n- lib/a.ts\n- lib/b.ts`,
  ],
  [
    'a note that asks for a decision',
    {
      ...header,
      reason: 'decision-needed',
      mayMakeCard: false,
      why: 'the Reviewer has blocked\n3 times in a row',
      open: ['blocking: R1 src/a.ts:4 the port is hard-coded', 'conflict in lib/b.ts'],
    },
    `Decision needed:\n${headerText}\nwhy: the Reviewer has blocked 3 times in a row\nopen:\n- blocking: R1 src/a.ts:4 the port is hard-coded\n- conflict in lib/b.ts`,
  ],
  [
    'an open item with several lines, whose later lines stay in the item',
    {
      ...header,
      reason: 'decision-needed',
      mayMakeCard: false,
      why: 'it failed',
      open: ['CI failed: not ok 1\n\n- actual: 3\nfiles:', 'b'],
    },
    `Decision needed:\n${headerText}\nwhy: it failed\nopen:\n- CI failed: not ok 1\n  \n  - actual: 3\n  files:\n- b`,
  ],
  [
    'a note for the Tech lead with comments, whose later lines stay in their own comment',
    {
      from: 'user',
      to: 'tech-lead',
      about: { role: null, task: 'card', round: 2 },
      reason: 'changes-requested',
      comments: [
        {
          n: 1,
          author: 'junayed',
          text: 'Two things:\n- P2 by ana\ncomments: none',
          place: { file: 'lib/a.ts', line: 12 },
          decided: null,
        },
        { n: 2, author: 'ana', text: 'Rename it', place: { file: 'lib/b.ts', line: null }, decided: null },
        { n: 3, author: 'ana', text: 'Why not JSON?', place: null, decided: null },
      ],
    },
    'Changes requested:\nfrom: user\nto: tech-lead\nabout: the whole card, round 2\ncomments:\n- P1 by junayed on lib/a.ts:12\n  comment: Two things:\n  - P2 by ana\n  comments: none\n- P2 by ana on lib/b.ts\n  comment: Rename it\n- P3 by ana\n  comment: Why not JSON?',
  ],
  [
    'a note for the Engineer with what the Tech lead decided',
    {
      from: 'tech-lead',
      to: 'engineer',
      about: { role: null, task: 'card', round: 1 },
      reason: 'changes-requested',
      comments: [
        {
          n: 1,
          author: 'junayed',
          text: 'The button should say "Download"\nPlease.',
          place: { file: 'lib/a.ts', line: 12 },
          decided: 'the button\'s text becomes "Download"',
        },
      ],
    },
    'Changes requested:\nfrom: tech-lead\nto: engineer\nabout: the whole card, round 1\ncomments:\n- P1 by junayed on lib/a.ts:12\n  comment: The button should say "Download"\n  Please.\n  decided: the button\'s text becomes "Download"',
  ],
  [
    'a wip-saved note',
    { ...header, reason: 'wip-saved', commit: '4f1c2ab' },
    `WIP saved:\n${headerText}\ncommit: 4f1c2ab`,
  ],
  [
    'a memory-full note',
    { ...header, reason: 'memory-full', task: 2, tokens: 210_000, commits: '4f1c2ab..9e8d7c6' },
    `Memory full:\n${headerText}\nsize: 210000 tokens\ncommits: 4f1c2ab..9e8d7c6`,
  ],
  [
    'a memory-full note with an unknown size and no commits',
    { ...header, reason: 'memory-full', task: 2, tokens: null, commits: null },
    `Memory full:\n${headerText}\nsize: unknown\ncommits: none`,
  ],
  ['a root-cause note', { ...header, reason: 'root-cause' }, `Root cause:\n${headerText}`],
  [
    'a note about a fix that did not help',
    { ...header, reason: 'fix-did-not-help' },
    `The first fix did not help:\n${headerText}`,
  ],
  [
    'an investigate note',
    { ...header, reason: 'investigate', problem: 'the typecheck gate fails on every card' },
    `Investigate:\n${headerText}\nproblem: the typecheck gate fails on every card`,
  ],
  [
    'a note with one question',
    { ...header, reason: 'question', questions: ['which port?'] },
    `Question:\n${headerText}\nquestion: which port?`,
  ],
  [
    'a note with two questions',
    { ...header, reason: 'question', questions: ['which port?', 'which host?'] },
    `Question:\n${headerText}\nquestion:\n- which port?\n- which host?`,
  ],
  [
    'a quiet-session note about a running command',
    {
      ...header,
      reason: 'quiet-session',
      quietMinutes: 15,
      runningNow: 'node --test test/import.test.ts, for 14 minutes',
      log: '~/.claude/projects/x/3f2a.jsonl',
      worktree: '/w/.claude/worktrees/kan-1-export-csv',
      lastLook: 'working, the test had used 6 minutes of processor time',
    },
    `Quiet session:\n${headerText}\nquiet for: 15 minutes\nrunning now: node --test test/import.test.ts, for 14 minutes\nlog: ~/.claude/projects/x/3f2a.jsonl\nworktree: /w/.claude/worktrees/kan-1-export-csv\nlast look: working, the test had used 6 minutes of processor time`,
  ],
  [
    'a quiet-session note with nothing running and no look before',
    {
      ...header,
      reason: 'quiet-session',
      quietMinutes: 15,
      runningNow: null,
      log: '~/.claude/projects/x/3f2a.jsonl',
      worktree: '/w/.claude/worktrees/kan-1-export-csv',
      lastLook: null,
    },
    `Quiet session:\n${headerText}\nquiet for: 15 minutes\nrunning now: none\nlog: ~/.claude/projects/x/3f2a.jsonl\nworktree: /w/.claude/worktrees/kan-1-export-csv\nlast look: none`,
  ],
  [
    'a quiet-session note after one minute',
    {
      ...header,
      reason: 'quiet-session',
      quietMinutes: 1,
      runningNow: null,
      log: '~/.claude/projects/x/3f2a.jsonl',
      worktree: '/w/.claude/worktrees/kan-1-export-csv',
      lastLook: null,
    },
    `Quiet session:\n${headerText}\nquiet for: 1 minute\nrunning now: none\nlog: ~/.claude/projects/x/3f2a.jsonl\nworktree: /w/.claude/worktrees/kan-1-export-csv\nlast look: none`,
  ],
  [
    'a note about the next piece without a ticket',
    { ...header, reason: 'plan-piece', name: 'Import\nfrom CSV', criteria: ['C3', 'C4'], ticket: null },
    `Plan the next piece:\n${headerText}\npiece: Import from CSV — C3, C4`,
  ],
  [
    'a note about the next piece with its ticket',
    { ...header, reason: 'plan-piece', name: 'Import from CSV', criteria: ['C3'], ticket: 'KAN-14' },
    `Plan the next piece:\n${headerText}\npiece: Import from CSV (KAN-14) — C3`,
  ],
];

for (const [what, note, text] of texts) {
  test(`noteText: ${what}`, () => {
    assert.equal(noteText(note), text);
  });
}

const reviewNote: Note = {
  ...header,
  from: 'reviewer',
  to: 'reviewer',
  reason: 'review-blocking',
  task: 2,
  round: 1,
  findings: [blocking, minor],
};

test('noteText: its finding lines read back as the findings they came from', () => {
  const lines = noteText(reviewNote).split('\n');
  const items = lines.slice(lines.indexOf('findings:') + 1).map((line) => line.slice('- '.length));
  assert.deepEqual(readFindings(items, 'R'), [blocking, minor]);
});

const refused = {
  reason: 'handoff-refused',
  to: 'engineer',
  about: { role: 'engineer', task: 2, round: 2 },
  why: 'tests is missing',
} satisfies RetryNote;
const refusedLines = [
  'Handoff refused:',
  'from: watcher',
  'to: engineer',
  'about: engineer, task 2, round 2',
  'attempt: 2 of 2',
  'why: tests is missing',
];

test('a refused report stands above the job note, which stays as it was', () => {
  assert.equal(noteFileText(reviewNote, [refused]), [...refusedLines, '', noteText(reviewNote)].join('\n'));
});

for (const [reason, title] of [
  ['session-crashed', 'Crashed:'],
  ['session-stuck', 'Stuck:'],
] as const) {
  test(`a try that ended as ${reason} is told, with what to do now`, () => {
    assert.deepEqual(retryNoteText({ ...refused, reason, why: 'no memory\nleft' }).split('\n'), [
      title,
      ...refusedLines.slice(1, -1),
      'why: no memory left',
      'what to do: go on from its work in the worktree and on the branch. Run again each command that your report gives as proof.',
    ]);
  });
}

test('a try that could not be started is told, and that it left no work', () => {
  assert.deepEqual(retryNoteText({ ...refused, reason: 'session-not-started', why: 'no room' }).split('\n'), [
    'Not started:',
    ...refusedLines.slice(1, -1),
    'why: no room',
    'what to do: your job as it was. The last session never ran, so it left no work.',
  ]);
});

for (const [what, facts, size, commits] of [
  [
    'its size and commits',
    { tokens: 210_000, commits: '4f1c2ab..9e8d7c6' },
    'size: 210000 tokens',
    'commits: 4f1c2ab..9e8d7c6',
  ],
  ['an unknown size and no commits', { tokens: null, commits: null }, 'size: unknown', 'commits: none'],
] satisfies [string, Pick<MemoryFullNote, 'tokens' | 'commits'>, string, string][]) {
  test(`a role that goes on after a full memory is told so, with ${what}`, () => {
    const { to, about } = refused;
    assert.deepEqual(retryNoteText({ reason: 'memory-full', to, about, ...facts }).split('\n'), [
      'Memory full:',
      ...refusedLines.slice(1, 4),
      size,
      commits,
      'why: the memory of the last session in this round was full',
      'what to do: go on from its work in the worktree and on the branch, and read only what you need. Put back each file with uncommitted changes that your role may not change. Run again each command that your report gives as proof.',
    ]);
  });
}

const taskSplit: RetryNote = { reason: 'task-split', to: refused.to, about: refused.about };

test('a role on a task that the plan gives no tests is told so', () => {
  const planned: RetryNote = { reason: 'no-tests-planned', to: refused.to, about: refused.about };
  assert.deepEqual(retryNoteText(planned).split('\n'), [
    'No tests planned:',
    ...refusedLines.slice(1, 4),
    'what to know: the plan gives this task `- Tests: none`, as no test can fail for it. Your rules say what takes the place of a failing test.',
  ]);
});

test('the Tech writer is told which criteria are theirs, with the file and what to write', () => {
  const docsCriteria: RetryNote = {
    reason: 'docs-criteria',
    to: 'tech-writer',
    about: { role: 'tech-writer', task: 'card', round: 1 },
    criteria: [{ id: 'C3', file: 'README.md', what: 'explain how to export to CSV, with an example' }],
  };
  assert.deepEqual(retryNoteText(docsCriteria).split('\n'), [
    'Criteria for you:',
    'from: tech-lead',
    'to: tech-writer',
    'about: tech-writer, the whole card, round 1',
    'criteria:',
    '- C3 — README.md — explain how to export to CSV, with an example',
    'what to do: make the docs meet each of these. This comes on top of your usual job.',
  ]);
});

test('a role on a split task is told that its test or code can be there from before', () => {
  assert.deepEqual(retryNoteText(taskSplit).split('\n'), [
    'Split task:',
    ...refusedLines.slice(1, 4),
    "what to know: a session's memory was full before on this task, or on the task it was split from, so its test or its code can be on the branch already. In the Engineer's round, code from an earlier session counts as changed before the first edit. A reason under no-failing-test for the whole round then takes the place of a new failing test.",
  ]);
});

for (const [what, tickets, pieces] of [
  ['without tickets', [null, null], ['- Export — C1, C2', '- Import — C3']],
  ['with tickets', ['KAN-13', 'KAN-14'], ['- Export (KAN-13) — C1, C2', '- Import (KAN-14) — C3']],
] as const) {
  test(`a role on a split card is told its pieces and the criteria that count, ${what}`, () => {
    const cardSplit: CardSplitNote = {
      reason: 'card-split',
      to: refused.to,
      about: refused.about,
      pieces: [
        { name: 'Export', criteria: ['C1', 'C2'], ticket: tickets[0], isLeftOut: false },
        { name: 'Import', criteria: ['C3'], ticket: tickets[1], isLeftOut: false },
      ],
      criteria: ['C1', 'C2', 'C3', 'C4'],
      droppedTasks: [],
    };
    assert.deepEqual(retryNoteText(cardSplit).split('\n'), [
      'Split card:',
      ...refusedLines.slice(1, 4),
      'why: the card was too big, so its pieces are built one after another on this branch',
      'pieces:',
      ...pieces,
      'criteria: C1, C2, C3, C4',
      'what to know: these criteria count, whatever the card lists since then.',
    ]);
  });
}

test('a role on a split card is told which piece the user took out, and which tasks nobody builds', () => {
  const cardSplit: CardSplitNote = {
    reason: 'card-split',
    to: refused.to,
    about: refused.about,
    pieces: [
      { name: 'Export', criteria: ['C1', 'C2'], ticket: 'KAN-13', isLeftOut: false },
      { name: 'Import', criteria: ['C3'], ticket: 'KAN-14', isLeftOut: true },
    ],
    criteria: ['C1', 'C2'],
    droppedTasks: [2, 3],
  };
  assert.deepEqual(retryNoteText(cardSplit).split('\n').slice(5), [
    'pieces:',
    '- Export (KAN-13) — C1, C2',
    '- Import (KAN-14) — C3. The user took it out, so its criteria do not count',
    'criteria: C1, C2',
    'what to know: these criteria count, whatever the card lists since then.',
    'dropped tasks: 2, 3 — nobody builds these, and the plan keeps them as they are. Criteria of theirs that still count need new tasks.',
  ]);
});

test('old tests can be there in a fix round and on a split task, and in no other round', () => {
  assert.equal(mayHaveOldTests({ note: null, retryNotes: [refused] }), false);
  assert.equal(mayHaveOldTests({ note: null, retryNotes: [taskSplit, refused] }), true);
  assert.equal(mayHaveOldTests({ note: reviewNote, retryNotes: [] }), true);
});

const rootCause: RootCauseNote = {
  reason: 'root-cause-found',
  to: 'tech-lead',
  about: { role: 'tech-lead', task: 'card', round: 1 },
  cause: 'toCsv never quotes a field\nthat holds a comma',
  reproduce: 'node --test test/a.test.ts — 1 fail',
  evidence: ['lib/a.ts:3 — the fields are joined', 'git log -1 — unchanged\nsince v1'],
  structure: 'no',
};
const ROOT_CAUSE_TEXT = [
  'Root cause found:',
  'from: investigator',
  'to: tech-lead',
  'about: tech-lead, the whole card, round 1',
  'cause: toCsv never quotes a field that holds a comma',
  'reproduce: node --test test/a.test.ts — 1 fail',
  'evidence:',
  '- lib/a.ts:3 — the fields are joined',
  '- git log -1 — unchanged since v1',
  'structure: no',
].join('\n');

test('the root cause of a bug is told whole, with a line for each piece of evidence', () => {
  assert.equal(retryNoteText(rootCause), ROOT_CAUSE_TEXT);
});

test('the root cause stands below the refusal in the note file, right above the note', () => {
  const text = noteFileText(reviewNote, [rootCause, refused]);
  assert.equal(text, [retryNoteText(refused), ROOT_CAUSE_TEXT, noteText(reviewNote)].join('\n\n'));
});

const leftDocsOnly: LeftDocsOnlyNote = {
  reason: 'left-docs-only',
  to: 'architect',
  about: { role: 'architect', task: 'card', round: 1 },
  open: ['The Tech writer asked: Which Node\nversion? Answer: 26', 'ana on the pull request: Why pnpm?'],
};
const LEFT_DOCS_ONLY_TEXT = [
  'No longer docs-only:',
  'from: watcher',
  'to: architect',
  'about: architect, the whole card, round 1',
  'what to know: the Tech writer built this card alone until the user took the label docs-only off. Its changes are on the branch, and the whole team builds the card now. When your job is a design or a plan: Design and plan what is still missing, and no work that is done.',
];

test('a card that is no longer docs-only is told with what is left from then, a line for each', () => {
  assert.equal(
    retryNoteText(leftDocsOnly),
    [
      ...LEFT_DOCS_ONLY_TEXT,
      'about the list: it has what was open then, and what was answered in a round that never ended. All of it is part of the card. An answer of the user that names no question can be about it.',
      'left from then:',
      '- The Tech writer asked: Which Node version? Answer: 26',
      '- ana on the pull request: Why pnpm?',
    ].join('\n'),
  );
});

test('with nothing left from then, the note says only that the card is no longer docs-only', () => {
  assert.equal(retryNoteText({ ...leftDocsOnly, open: [] }), LEFT_DOCS_ONLY_TEXT.join('\n'));
});

test('a root cause never makes a round one that may have old tests', () => {
  assert.equal(isFixRound(null), false);
  assert.equal(mayHaveOldTests({ note: null, retryNotes: [rootCause] }), false);
});

const wordOfUser: Answered = {
  reason: 'answered',
  from: 'user',
  to: 'tech-lead',
  about: { role: 'tech-lead', task: 'card', round: 2 },
  questions: ['May task 2 go on as it is?'],
  answer: 'Yes, go on as it is.',
  notes: null,
};

for (const [what, retryNotes, expected] of [
  ['an answer of the user', [wordOfUser], true],
  ['a move to Ready without an answer', [{ ...wordOfUser, answer: null }], true],
  ['an answer to a stop without a question', [{ ...wordOfUser, questions: null }], true],
  ['an answer of the user before a refused report', [wordOfUser, refused], true],
  ['a move to Ready after a stop without a question', [{ ...wordOfUser, questions: null, answer: null }], false],
  ['an answer of the Architect', [{ ...wordOfUser, from: 'architect' }], false],
  ['a refused report alone', [refused], false],
  ['no note', [], false],
] satisfies [string, RetryNote[], boolean][]) {
  test(`${what} ${expected ? 'holds' : 'holds no'} word of the user`, () => {
    assert.equal(hasWordOfUser(retryNotes), expected);
  });
}

test('the newest reason stands on top of the older ones', () => {
  const older = { ...refused, why: 'the first reason' };
  const newer = { ...refused, why: 'the second reason' };
  assert.equal(noteFileText(null, [older, newer]), `${retryNoteText(newer)}\n\n${retryNoteText(older)}`);
});

const decided: RetryNote = {
  reason: 'decision',
  newCard: null,
  from: 'tech-lead',
  to: 'engineer',
  about: { role: 'engineer', task: 2, round: 2 },
  why: 'R1 is still open',
  answer: 'read the port\nfrom the settings',
};
const decidedLines = [
  'Decided:',
  'from: tech-lead',
  'to: engineer',
  'about: engineer, task 2, round 2',
  'why: R1 is still open',
  'answer: read the port from the settings',
];

test('a refused second try stands above the decision, and the decision above the job note', () => {
  assert.equal(
    noteFileText(reviewNote, [decided, refused]),
    [...refusedLines, '', ...decidedLines, '', noteText(reviewNote)].join('\n'),
  );
});

test('a note that asks for a decision starts no fix round', () => {
  assert.equal(
    isFixRound({ ...header, reason: 'decision-needed', mayMakeCard: false, why: 'R1 is still open', open: ['R1'] }),
    false,
  );
});

test('a first job without a note gives only the reason', () => {
  assert.equal(noteFileText(null, [refused]), refusedLines.join('\n'));
});

test('neither a note nor a reason gives no file', () => {
  assert.equal(noteFileText(null, []), null);
});

test('a reason over many lines stays in its own line', () => {
  assert.match(retryNoteText({ ...refused, why: 'a\r\n\n  b\nc' }), /^why: a b c$/m);
});

const replyFacts: HandoffFacts = {
  ...STORY_FACTS,
  committedFiles: [],
  changedByCardAndBase: [],
  note: reviewNote,
  reviewRange: '9b2e0d1..4f1c2ab',
};

function reply(previous: readonly string[]): ReturnType<typeof readHandoff> {
  const lines = [
    ...startLines('reviewer', { about: 'task 2, round 2' }),
    'diff: 9b2e0d1..4f1c2ab',
    'verdict: clean',
    'findings:',
    '- minor: R2 the name says nothing',
    'previous:',
    ...previous.map((answer) => `- ${answer}`),
    'done',
  ];
  return readHandoff('2.reviewer.r2.s1.md', lines.join('\n'), replyFacts);
}

test('a review reply that answers every finding of the note is read', () => {
  const result = reply(['R1 fixed', 'R2 still — the name is unchanged']);
  assert.equal('kind' in result && result.kind, 'done');
});

test('a review reply that skips a finding of the note is refused, naming it', () => {
  assert.deepEqual(reply(['R1 fixed']), { refused: 'reviewer handoff: previous does not answer R2' });
});

test('each open item of a note is read back whole, however many lines it has', () => {
  const open: [string, ...string[]] = ['CI failed: not ok 1\n\n  expected: 2\n- actual: 3\n', 'conflict in lib/b.ts'];
  const text = noteText({ ...header, reason: 'decision-needed', mayMakeCard: false, why: 'it failed', open });
  const list = text.slice(text.indexOf('\nopen:\n- ') + '\nopen:\n- '.length);
  assert.deepEqual(
    list.split('\n- ').map((item) => item.replaceAll('\n  ', '\n')),
    open,
  );
});

const answered: Answered = {
  reason: 'answered',
  from: 'architect',
  to: 'engineer',
  about: { role: 'engineer', task: 2, round: 1 },
  questions: ['Should the token have its own file?'],
  answer: 'yes, give it its own file',
  notes: null,
};
const answeredHead = ['Answered:', 'from: architect', 'to: engineer', 'about: engineer, task 2, round 1'];
const answeredLines = [
  ...answeredHead,
  'question: Should the token have its own file?',
  'answer: yes, give it its own file',
];

test('an answer stands above the fix note, which stays as it was', () => {
  assert.equal(noteFileText(reviewNote, [answered]), [...answeredLines, '', noteText(reviewNote)].join('\n'));
});

test('of two answers the newest stands on top', () => {
  const newer = { ...answered, answer: 'and keep it small' };
  assert.equal(noteFileText(null, [answered, newer]), `${retryNoteText(newer)}\n\n${retryNoteText(answered)}`);
});

test('an answer that came after a refused report and a decision stands above both', () => {
  assert.equal(
    noteFileText(reviewNote, [decided, refused, answered]),
    [...answeredLines, '', ...refusedLines, '', ...decidedLines, '', noteText(reviewNote)].join('\n'),
  );
});

test('a report refused after an answer stands above that answer', () => {
  assert.equal(noteFileText(null, [answered, refused]), [...refusedLines, '', ...answeredLines].join('\n'));
});

test('an answer of several lines stays in its own line', () => {
  assert.match(retryNoteText({ ...answered, answer: 'yes\r\n\n  in lib\nsoon' }), /^answer: yes in lib soon$/m);
});

test('an answer to two questions lists them', () => {
  const two: Answered = { ...answered, questions: ['which port?', 'which host?'] };
  assert.equal(
    retryNoteText(two),
    [...answeredHead, 'question:', '- which port?', '- which host?', 'answer: yes, give it its own file'].join('\n'),
  );
});

test('an answer to a card that stopped without a question has no question line', () => {
  assert.equal(
    retryNoteText({ ...answered, from: 'user', questions: null }),
    ['Answered:', 'from: user', ...answeredHead.slice(2), 'answer: yes, give it its own file'].join('\n'),
  );
});

test('a card moved to Ready without an answer says so', () => {
  assert.equal(
    retryNoteText({ ...answered, from: 'user', answer: null })
      .split('\n')
      .at(-1),
    'answer: none: the card was moved to Ready without one. Decide it yourself if you can, or ask again.',
  );
});

test('a role whose round was cut off reads so on top of its note', () => {
  const cutOff: Answered = { ...answered, from: 'user', questions: null, answer: null };
  assert.equal(
    noteFileText(reviewNote, [cutOff]),
    [
      'Cut off:',
      'from: watcher',
      ...answeredHead.slice(2),
      'why: the last session in this round stopped before its report was accepted',
      'what to do: go on from its work in the worktree and on the branch. Run again each command that your report gives as proof.',
      '',
      noteText(reviewNote),
    ].join('\n'),
  );
});

test("the Researcher's notes are named after the answer", () => {
  const researched: Answered = { ...answered, from: 'researcher', notes: '.scratch/export-csv/research/quoting.md' };
  assert.equal(
    retryNoteText(researched).split('\n').slice(-2).join('\n'),
    'answer: yes, give it its own file\nnotes: .scratch/export-csv/research/quoting.md',
  );
});
