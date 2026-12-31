import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEvent, LandingFailure, RoundSoFar } from '../lib/team/core/decisions/history.ts';
import { progressLines, stoppedLines, type Now, type Place } from '../lib/team/core/ticket/progress.ts';
import { readProgress, type Recorded } from '../lib/team/core/ticket/read-progress.ts';
import type { DoneHandoff, Finding, HandoffName, QuestionHandoff } from '../lib/team/core/types.ts';

const START = 'a1b2c3d4e5f60718293a4b5c6d7e8f9001122334';
const END = 'f0e1d2c3b4a5968778695a4b3c2d1e0f99887766';
const EARLIER_SESSION = '0b8f7f0e-3a52-4c1d-9e77-5d1c2b3a4f50';
const SESSION = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const LONGEST_LINE = 5_000;
const CI_LOG = 'Error: expected 2 rows, got 3';

const short = (commit: string) => commit.slice(0, 12);
const ENGINEER: HandoffName = { role: 'engineer', task: 2, round: 3, sessionId: SESSION };
const ARCHITECT: HandoffName = { role: 'architect', task: 'card', round: 1, sessionId: SESSION };

const done = (name: HandoffName, more: Partial<DoneHandoff> = {}): DoneHandoff => ({
  ...name,
  kind: 'done',
  summary: 'Did it.',
  fields: {},
  proof: [],
  findings: [],
  previous: [],
  ...more,
});
const asking = (to: QuestionHandoff['to']): QuestionHandoff => ({
  ...ENGINEER,
  kind: 'question',
  summary: 'Asked.',
  to,
  questions: ['Which columns?'],
});
const blocking = (id: string): Finding => ({ id, severity: 'blocking', location: 'lib/a.ts:1', text: 'Wrong.' });

const COMMITS = { startCommit: START, endCommit: END };
const SO_FAR: RoundSoFar = {
  startCommit: START,
  sessions: [EARLIER_SESSION, SESSION],
  failedTries: [],
  model: 'Sonnet',
  reason: 'the task is small',
};
const REFUSED_ONCE: RoundSoFar = {
  ...SO_FAR,
  failedTries: [
    {
      sessionId: EARLIER_SESSION,
      how: 'refused',
      why: 'files is missing, session "x"\nand so is proof',
      answersBefore: 1,
    },
  ],
};
const FAILED_WITH_AN_ENDING: RoundSoFar = {
  ...SO_FAR,
  failedTries: [{ sessionId: EARLIER_SESSION, how: 'stuck', why: 'it waited, then fresh', answersBefore: 0 }],
};
const landingFailed = (failure: LandingFailure) => ({ kind: 'landing-failed', failure }) as const;
const CI_FAILED = landingFailed({ reason: 'ci-failed', commit: END, checks: ['test, "lint"', 'build'], log: CI_LOG });

const EVENTS = {
  'built-as': [
    { kind: 'built-as', type: 'improvement', docsOnly: false },
    { kind: 'built-as', type: 'bug', docsOnly: false },
    { kind: 'built-as', type: 'chore', docsOnly: false },
    { kind: 'built-as', type: 'chore', docsOnly: true },
  ],
  round: [
    { kind: 'round', handoff: done(ARCHITECT), ...COMMITS },
    { kind: 'round', handoff: done(ENGINEER, { findings: [blocking('R1'), blocking('R3')] }), ...COMMITS },
    { kind: 'round', handoff: done({ ...ARCHITECT, role: 'qa' }, { fields: { result: 'fail' } }), ...COMMITS },
  ],
  answered: [{ kind: 'answered', handoff: done(ARCHITECT), ...COMMITS }],
  'gate-in-doubt': [{ kind: 'gate-in-doubt', handoff: done({ ...ARCHITECT, role: 'check' }), ...COMMITS }],
  asked: [
    { kind: 'asked', handoff: asking('tech-lead'), soFar: SO_FAR, endCommit: END },
    { kind: 'asked', handoff: asking('user'), soFar: REFUSED_ONCE, endCommit: END },
  ],
  'user-answered': [{ kind: 'user-answered', answer: 'All.', comments: ['cm4x8k2', 'cm4x8k9'] }],
  retried: [{ kind: 'retried' }],
  'fix-did-not-help': [{ kind: 'fix-did-not-help' }],
  'claude-back': [{ kind: 'claude-back' }],
  commented: [
    {
      kind: 'commented',
      comments: [
        { id: 'comment-12', author: 'ana', text: 'Rename it.', place: null },
        { id: 'line-7', author: 'ana', text: 'Why?', place: { file: 'lib/a.ts', line: 3 } },
      ],
    },
  ],
  'others-committed': [{ kind: 'others-committed', from: START, to: END }],
  stopped: [
    { kind: 'stopped', soFar: null },
    { kind: 'stopped', soFar: SO_FAR },
    { kind: 'stopped', soFar: REFUSED_ONCE },
  ],
  'memory-full': [
    {
      kind: 'memory-full',
      worker: { role: 'engineer', task: 2, round: 3 },
      soFar: SO_FAR,
      tip: END,
      tokens: 210_000,
      next: 'split',
    },
    {
      kind: 'memory-full',
      worker: { role: 'qa', task: 'card', round: 1 },
      soFar: FAILED_WITH_AN_ENDING,
      tip: END,
      tokens: null,
      next: 'fresh',
    },
  ],
  'split-made': [
    { kind: 'split-made', tickets: ['KAN-41', 'KAN-42'] },
    { kind: 'split-made', tickets: ['LINK-SHORTENER-7', 'LINK-SHORTENER-8', 'LINK-SHORTENER-9'] },
  ],
  'piece-moved': [
    { kind: 'piece-moved', ticket: 'KAN-42', to: 'left-out', wasBeingPlanned: false },
    { kind: 'piece-moved', ticket: 'KAN-42', to: 'left-out', wasBeingPlanned: true },
    { kind: 'piece-moved', ticket: 'LINK-SHORTENER-7', to: 'held', wasBeingPlanned: false },
    { kind: 'piece-moved', ticket: 'KAN-42', to: 'held', wasBeingPlanned: true },
    { kind: 'piece-moved', ticket: 'KAN-42', to: 'back', wasBeingPlanned: false },
  ],
  'piece-dropped': [
    { kind: 'piece-dropped', ticket: 'KAN-42', tasks: [], undone: null },
    { kind: 'piece-dropped', ticket: 'KAN-42', tasks: [4], undone: null },
    { kind: 'piece-dropped', ticket: 'KAN-42', tasks: [2, 13], undone: { from: START, to: END } },
  ],
  'base-merged': [{ kind: 'base-merged' }, { kind: 'base-merged', intoRound: { from: START, to: END } }],
  'scratch-cleared': [{ kind: 'scratch-cleared' }],
  'ready-to-merge': [{ kind: 'ready-to-merge' }],
  'place-unclear': [{ kind: 'place-unclear', what: 'The Engineer (task 2, round 3): "no" report' }],
  'landing-failed': [
    landingFailed({ reason: 'land-failed', detail: 'GitHub said: "no"' }),
    CI_FAILED,
    landingFailed({ reason: 'conflict', files: ['lib/a.ts', 'lib/b.ts'] }),
  ],
} satisfies { [Kind in CardEvent['kind']]: Extract<CardEvent, { kind: Kind }>[] };

const recordedSoFar = (soFar: RoundSoFar): RoundSoFar => ({
  ...soFar,
  startCommit: short(soFar.startCommit),
  reason: 'it goes on with the model it had',
});
const nameIn = ({ role, task, round, sessionId }: HandoffName): HandoffName => ({ role, task, round, sessionId });

function recordedOf(event: CardEvent): Recorded {
  switch (event.kind) {
    case 'round':
    case 'answered':
    case 'gate-in-doubt':
      return { kind: event.kind, name: nameIn(event.handoff), startCommit: short(START), endCommit: short(END) };
    case 'asked':
      return {
        kind: 'asked',
        name: nameIn(event.handoff),
        soFar: recordedSoFar(event.soFar),
        endCommit: short(event.endCommit),
      };
    case 'user-answered':
      return { kind: 'user-answered', comments: event.comments };
    case 'commented':
      return { kind: 'commented', comments: event.comments.map(({ id }) => id) };
    case 'stopped':
      return { kind: 'stopped', soFar: event.soFar === null ? null : recordedSoFar(event.soFar) };
    case 'memory-full':
      return { ...event, soFar: recordedSoFar(event.soFar), tip: short(event.tip) };
    case 'base-merged': {
      const { intoRound } = event;
      if (intoRound === undefined) return event;
      return { kind: 'base-merged', intoRound: { from: short(intoRound.from), to: short(intoRound.to) } };
    }
    case 'others-committed':
      return { kind: 'others-committed', from: short(event.from), to: short(event.to) };
    case 'piece-dropped':
      return { ...event, undone: event.undone === null ? null : { from: short(START), to: short(END) } };
    case 'landing-failed': {
      const { failure } = event;
      if (failure.reason !== 'ci-failed') return { kind: 'landing-failed', failure };
      const { reason, commit, checks } = failure;
      return { kind: 'landing-failed', failure: { reason, commit: short(commit), checks } };
    }
    default:
      return event;
  }
}

const place = (more: Partial<Place> = {}): Place => ({
  ticket: 'TEMPER-200',
  branch: 'feat/TEMPER-200-csv-export',
  events: [],
  now: { kind: 'temper' },
  because: 'the review found R1 and R3',
  next: 'reviewer, task 1, round 2',
  ...more,
});

function readBack(written: Place) {
  const read = readProgress(progressLines(written));
  assert.ok(!('refused' in read), 'refused' in read ? read.refused : '');
  return read;
}

function failureReadBack(failure: LandingFailure) {
  const [event] = readBack(place({ events: [landingFailed(failure)] })).events;
  assert.ok(event.kind === 'landing-failed');
  return event.failure;
}

for (const [kind, events] of Object.entries(EVENTS)) {
  test(`every kind of event reads back the same: ${kind}`, () => {
    assert.deepEqual(readBack(place({ events })), {
      ticket: 'TEMPER-200',
      branch: 'feat/TEMPER-200-csv-export',
      events: events.map(recordedOf),
      now: { kind: 'temper' },
    });
  });
}

test('the lines are those of the agreed format', () => {
  const events: CardEvent[] = Object.values(EVENTS).flat();
  const now: Now = { kind: 'role', worker: ENGINEER, soFar: SO_FAR };
  const [from, to] = [short(START), short(END)];
  const sessions = `on Sonnet, sessions ${EARLIER_SESSION} ${SESSION}`;
  const failed = `, failed [["${EARLIER_SESSION}","refused","files is missing, session \\"x\\"\\nand so is proof",1]]`;
  const waited = `, failed [["${EARLIER_SESSION}","stuck","it waited, then fresh",0]]`;
  assert.deepEqual(progressLines(place({ events, now })), [
    'card: TEMPER-200',
    'branch: feat/TEMPER-200-csv-export',
    'done:',
    '- temper: builds it as an improvement',
    '- temper: builds it as a bug',
    '- temper: builds it as a chore',
    '- temper: builds it as a docs-only chore',
    `- architect, the whole card, round 1: passed, ${from}..${to}, session ${SESSION}`,
    `- engineer, task 2, round 3: blocking R1 R3, ${from}..${to}, session ${SESSION}`,
    `- qa, the whole card, round 1: failed, ${from}..${to}, session ${SESSION}`,
    `- architect, the whole card, round 1: answered, ${from}..${to}, session ${SESSION}`,
    `- check, the whole card, round 1: gates in doubt, ${from}..${to}, session ${SESSION}`,
    `- engineer, task 2, round 3: asked the tech-lead, ${from}..${to}, ${sessions}`,
    `- engineer, task 2, round 3: asked you, ${from}..${to}, ${sessions}${failed}`,
    '- you: answered in comment cm4x8k2 cm4x8k9',
    '- you: moved the card to Ready',
    '- temper: the first fix did not help',
    '- temper: Claude answers again',
    '- you: commented on the pull request, comment-12 line-7',
    `- others: committed ${from}..${to}`,
    '- temper: stopped',
    `- temper: stopped a round, since ${from}, ${sessions}`,
    `- temper: stopped a round, since ${from}, ${sessions}${failed}`,
    `- temper: memory full, engineer, task 2, round 3, at 210000 tokens, ${from}..${to}, ${sessions}, then split`,
    `- temper: memory full, qa, the whole card, round 1, at unknown tokens, ${from}..${to}, ${sessions}${waited}, then fresh`,
    '- temper: split into KAN-41 KAN-42',
    '- temper: split into LINK-SHORTENER-7 LINK-SHORTENER-8 LINK-SHORTENER-9',
    '- you: took KAN-42 out',
    '- you: took KAN-42 out, while it was being planned',
    '- you: put LINK-SHORTENER-7 on hold',
    '- you: put KAN-42 on hold, while it was being planned',
    '- you: brought KAN-42 back',
    '- temper: dropped no task of KAN-42',
    '- temper: dropped task 4 of KAN-42',
    `- temper: dropped task 2 13 of KAN-42, ${from}..${to}`,
    '- temper: merged the base branch',
    `- temper: merged the base branch into a round, ${from}..${to}`,
    '- temper: took .scratch/ out of the branch',
    '- temper: the pull request is ready to merge',
    '- temper: could not tell where the card was: "The Engineer (task 2, round 3): \\"no\\" report"',
    '- temper: landing failed: "GitHub said: \\"no\\""',
    `- temper: CI failed on ${to}: ["test, \\"lint\\"","build"]`,
    '- temper: conflict in ["lib/a.ts","lib/b.ts"]',
    '',
    `now: engineer, task 2, round 3, at work since ${from}, ${sessions}`,
    'because: the review found R1 and R3',
    'next: reviewer, task 1, round 2',
  ]);
});

test('what a card is built as reads back at its place, also when it changed in the middle', () => {
  const [docsOnly, withCode] = EVENTS['built-as'].slice(-2).reverse();
  const [designed] = EVENTS.round;
  const events: CardEvent[] = [docsOnly, designed, withCode, designed];
  assert.deepEqual(readBack(place({ events })).events, events.map(recordedOf));
});

for (const what of ['a story', 'a spike', 'an epic', 'a docs-only bug', 'constructor']) {
  test(`a card is never read as built as ${what}`, () => {
    const line = `- temper: builds it as ${what}`;
    const lines = progressLines(place()).flatMap((one) => (one === 'done:' ? [one, line] : [one]));
    assert.deepEqual(readProgress(lines), { refused: `PROGRESS, line 4: ${line}` });
  });
}

test('file names with a comma, a space, a quote and a line break read back the same', () => {
  const failure: LandingFailure = { reason: 'conflict', files: ['a, b.ts', 'c "d".ts', 'e\nf.ts', 'g\u2028h.ts'] };
  assert.deepEqual(failureReadBack(failure), failure);
});

const TWO_FAILED: RoundSoFar = {
  ...SO_FAR,
  sessions: [],
  failedTries: [
    { sessionId: EARLIER_SESSION, how: 'crashed', why: 'it said "no"\nand ended', answersBefore: 0 },
    { sessionId: SESSION, how: 'stuck', why: 'the "same" test\n\nran for ever', answersBefore: 2 },
  ],
};
const NOT_STARTED: RoundSoFar = {
  ...SO_FAR,
  failedTries: [{ sessionId: SESSION, how: 'not-started', why: 'no file descriptors left', answersBefore: 0 }],
};
const WORKER = { role: 'tech-writer', task: 'card', round: 2 } as const;
for (const [what, now, line] of [
  [
    'a round with a crashed try, a stuck one and no sessions',
    { kind: 'role', worker: WORKER, soFar: TWO_FAILED },
    null,
  ],
  ['a round whose first try never started', { kind: 'role', worker: WORKER, soFar: NOT_STARTED }, null],
  ['between two steps', { kind: 'temper' }, 'now: temper, between two steps'],
  [
    'stopped, and nothing asked',
    { kind: 'stopped', tip: END, answersBefore: null },
    'now: stopped at f0e1d2c3b4a5, waits for Ready',
  ],
  [
    'stopped with a question, and no older answer',
    { kind: 'stopped', tip: END, answersBefore: [] },
    'now: stopped at f0e1d2c3b4a5, waits for your answer, older answers none',
  ],
  [
    'stopped with a question, and two older answers, at an unknown commit',
    { kind: 'stopped', tip: null, answersBefore: ['cm1', 'cm2'] },
    'now: stopped at unknown, waits for your answer, older answers cm1 cm2',
  ],
  ['done', { kind: 'done', tip: END }, 'now: done at f0e1d2c3b4a5, handed to landing'],
] satisfies [string, Now, string | null][]) {
  test(`every now reads back the same: ${what}`, () => {
    const written = place({ now });
    assert.deepEqual(readBack(written).now, recordedNow(now));
    if (line !== null) assert.ok(progressLines(written).includes(line), progressLines(written).join('\n'));
  });
}

function recordedNow(now: Now): Now {
  switch (now.kind) {
    case 'role':
      return { ...now, soFar: recordedSoFar(now.soFar) };
    case 'temper':
      return now;
    case 'stopped':
      return { ...now, tip: now.tip === null ? null : short(now.tip) };
    case 'done':
      return { ...now, tip: short(now.tip) };
  }
}

test("a text of temper's stays on one line", () => {
  const detail = Array.from({ length: 10 }, (_, n) => `line ${n}`).join('\n');
  const events = [landingFailed({ reason: 'land-failed', detail })];
  const lines = progressLines(place({ events, because: 'the review\nfound R1' }));
  assert.equal(lines.length, progressLines(place({ events: [{ kind: 'base-merged' }] })).length);
  assert.ok(lines.includes('because: the review found R1'));
  assert.deepEqual(
    lines.filter((line) => line.includes('\n')),
    [],
  );
  assert.deepEqual(failureReadBack({ reason: 'land-failed', detail }), { reason: 'land-failed', detail });
});

const assertLinesFit = (written: Place) => {
  for (const { length } of progressLines(written)) assert.ok(length <= LONGEST_LINE, `${length} characters`);
};

for (const [what, character] of [
  ['of plain characters', 'x'],
  ['of characters that JSON escapes', '\u001b'],
]) {
  test(`a long text ${what} is cut and still reads back`, () => {
    const long = character.repeat(20_000);
    const failedTries = TWO_FAILED.failedTries.map((failed) => ({ ...failed, why: long }));
    const written = place({
      events: [
        landingFailed({ reason: 'land-failed', detail: long }),
        landingFailed({ reason: 'conflict', files: [long, 'lib/a.ts'] }),
        { kind: 'stopped', soFar: { ...SO_FAR, failedTries } },
      ],
      because: long,
      next: long,
    });
    assertLinesFit(written);
    const [landing, conflict, stopped] = readBack(written).events;
    assert.ok(landing.kind === 'landing-failed' && landing.failure.reason === 'land-failed');
    assert.ok(landing.failure.detail.startsWith(character.repeat(100)));
    assert.ok(landing.failure.detail.endsWith('… cut to fit'));
    assert.ok(conflict.kind === 'landing-failed' && conflict.failure.reason === 'conflict');
    assert.equal(conflict.failure.files[1], 'lib/a.ts');
    assert.ok(stopped.kind === 'stopped');
    assert.deepEqual(
      stopped.soFar?.failedTries.map(({ why }) => why.endsWith('… cut to fit')),
      [true, true],
    );
  });
}

test('a long list is cut and still reads back', () => {
  const names = Array.from({ length: 499 }, (_, n) => `lib/export/a-file-with-a-long-name-${n}.ts`);
  const failure: LandingFailure = { reason: 'conflict', files: ['lib/first.ts', ...names] };
  assertLinesFit(place({ events: [landingFailed(failure)] }));
  const read = failureReadBack(failure);
  assert.ok(read.reason === 'conflict');
  const kept = read.files.slice(0, -1);
  assert.ok(kept.length > 50, `${kept.length} files`);
  assert.deepEqual(kept, failure.files.slice(0, kept.length));
  assert.equal(read.files.at(-1), `… and ${500 - kept.length} more`);
});

test('the CI log is not in it', () => {
  assert.ok(
    !progressLines(place({ events: [CI_FAILED] }))
      .join('\n')
      .includes(CI_LOG),
  );
});

const ROUND_LINE = `- architect, the whole card, round 1: passed, ${short(START)}..${short(END)}, session ${SESSION}`;
const FAILED_ROUND = `- temper: stopped a round, since ${short(START)}, on Opus, sessions ${SESSION}, failed`;
const FULL_MEMORY = `- temper: memory full, engineer, task 2, round 3, at 210000 tokens, ${short(START)}..${short(END)}, on Opus, sessions ${SESSION}`;
for (const [what, line] of [
  ['a full memory that says nothing of what came then', FULL_MEMORY],
  ['a full memory with another ending', `${FULL_MEMORY}, then home`],
  ['a full memory without a number of tokens', `${FULL_MEMORY}, then split`.replace('210000', 'many')],
  ['an unknown line', 'There is nothing more in this part.'],
  ['an unknown event', '- temper: went home'],
  ['an unknown role', ROUND_LINE.replace('architect', 'plumber')],
  ['a commit of 11 characters', ROUND_LINE.replace(short(START), START.slice(0, 11))],
  ['half a session id', ROUND_LINE.slice(0, -18)],
  ['a line cut in the middle of its JSON', '- temper: conflict in ["lib/a.ts","lib/'],
  ['a list of files that is empty', '- temper: conflict in []'],
  ['a list of files with a number', '- temper: conflict in ["lib/a.ts",1]'],
  ['an unclear place that is no text', '- temper: could not tell where the card was: 5'],
  ['a landing failure that is no text', '- temper: landing failed: 5'],
  ['a failed try without its reason', `${FAILED_ROUND} [["${SESSION}","crashed"]]`],
  ['a failed try of half a session', `${FAILED_ROUND} [["7c9e6679","crashed","no key",0]]`],
  ['a failed try with less than no answers', `${FAILED_ROUND} [["${SESSION}","crashed","no key",-1]]`],
  ['a failed try that does not say how', `${FAILED_ROUND} [["${SESSION}","no key",0]]`],
  ['a try that failed in an unknown way', `${FAILED_ROUND} [["${SESSION}","bored","no key",0]]`],
  [
    'a question whose session is not known',
    `- engineer, task 1, round 1: asked you, ${short(START)}..${short(END)}, on Opus, sessions none`,
  ],
  ['done: twice', 'done:'],
  ['card: twice', 'card: TEMPER-201'],
]) {
  test(`refused, naming the line: ${what}`, () => {
    const lines = progressLines(place());
    const at = lines.indexOf('done:') + 1;
    const read = readProgress(lines.toSpliced(at, 0, line));
    assert.deepEqual(read, { refused: `PROGRESS, line ${at + 1}: ${line}` });
  });
}

for (const [what, at] of [
  ['before done:', 0],
  ['after now:', 5],
] as const) {
  test(`refused, naming the line: an event ${what}`, () => {
    const read = readProgress(progressLines(place()).toSpliced(at, 0, '- temper: stopped'));
    assert.deepEqual(read, { refused: `PROGRESS, line ${at + 1}: - temper: stopped` });
  });
}

for (const key of ['card', 'branch', 'done', 'now']) {
  test(`refused without its ${key}: line`, () => {
    const lines = progressLines(place()).filter((line) => !line.startsWith(`${key}:`));
    assert.deepEqual(readProgress(lines), { refused: `PROGRESS has no ${key}: line` });
  });
}

for (const soFar of [null, SO_FAR, REFUSED_ONCE]) {
  test(`a card that was at work has stopped, and all else stays: ${soFar?.failedTries.length ?? 'no'} failed tries`, () => {
    const now: Now = soFar === null ? { kind: 'temper' } : { kind: 'role', worker: ENGINEER, soFar };
    for (const events of [[], Object.values(EVENTS).flat()]) {
      const lines = progressLines(place({ events, now }));
      const read = readProgress(lines);
      assert.ok(!('refused' in read));
      const stopped = stoppedLines(lines, read.now.kind === 'role' ? read.now.soFar : null, END);
      assert.deepEqual(readProgress(stopped), {
        ...read,
        events: [...read.events, { kind: 'stopped', soFar: soFar === null ? null : recordedSoFar(soFar) }],
        now: { kind: 'stopped', tip: short(END), answersBefore: null },
      });
    }
  });
}
