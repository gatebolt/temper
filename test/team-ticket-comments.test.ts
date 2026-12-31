import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionEnding, ticketComments, type EndedFacts } from '../lib/team/core/ticket/comments.ts';
import { missingSteps, resultInWords, roundEndInWords } from '../lib/team/core/ticket/story-changes.ts';
import { newStory, type CardStory } from '../lib/team/core/ticket/story.ts';
import {
  testRunLines,
  withTestRuns,
  withWorktreeAsDot,
  type SessionTestRuns,
} from '../lib/team/core/ticket/test-runs.ts';
import type { TestRun } from '../lib/team/core/test-runs.ts';
import type { DoneHandoff, Note, QuestionHandoff, SessionResult } from '../lib/team/core/types.ts';

const STARTED_AT = Date.UTC(2026, 11, 23, 10, 1);
const ROOM = 9_900;
const LOG = { name: 'full log', url: 'https://kaneo.test/log' };
const START_MESSAGE = { name: 'start message', url: 'https://kaneo.test/start' };
const NO_DETAILS = { steps: [], notes: [], reports: [], investigations: [], fullMemory: [], testRuns: [] };
const FENCED_BODY = /^(`{3,})text\n([\s\S]*?)\n\1$/gm;

type Report = CardStory['reports'][number];

function at(hour: number, minute: number, day = 23): number {
  return Date.UTC(2026, 11, day, hour, minute);
}

function storyWith(changes: Partial<CardStory>): CardStory {
  return { ...newStory(STARTED_AT), ...changes };
}

function report(text: string | null, changes: Partial<Report> = {}): Report {
  return { at: at(10, 4), from: 'the Architect', text, ending: [], links: [], ...changes };
}

function textsOf(
  name: 'PROGRESS' | 'STATUS' | 'NOTES' | 'REPORTS' | 'TEST RUNS',
  story: CardStory,
  room = ROOM,
): string[] {
  return ticketComments(story, room)
    .filter(({ heading }) => heading.includes(`**${name}**`))
    .map(({ text }) => text);
}

function onlyText(name: 'STATUS' | 'NOTES' | 'REPORTS' | 'TEST RUNS', story: CardStory): string {
  const texts = textsOf(name, story);
  assert.equal(texts.length, 1);
  return texts[0];
}

function testRun(command: string, changes: Partial<TestRun> = {}): TestRun {
  return { at: at(10, 5), command, result: 'passed', isHidden: false, ...changes };
}

function sessionRuns(runs: TestRun[], changes: Partial<SessionTestRuns> = {}): SessionTestRuns {
  return { at: at(10, 9), from: 'the Engineer (task 1)', sessionId: 'a-session', runs, problem: null, ...changes };
}

const lineOf = (command: string) => testRunLines(sessionRuns([testRun(command)]), STARTED_AT)[0];

function fencedBodies(texts: readonly string[]): string[] {
  return texts.flatMap((text) => [...text.matchAll(FENCED_BODY)].map(([, , body]) => body));
}

function assertAllFit(texts: readonly string[], room: number): void {
  for (const text of texts) assert.ok(text.length <= room, `${text.length} is over ${room}`);
}

test('a new story has the three comments, each starting with its heading', () => {
  const comments = ticketComments(newStory(STARTED_AT), ROOM);
  assert.deepEqual(
    comments.map(({ heading }) => heading),
    [
      '▶️ **STATUS** — build started 2026-12-23 10:01 UTC',
      '✉️ **NOTES** — build started 2026-12-23 10:01 UTC',
      '📄 **REPORTS** — build started 2026-12-23 10:01 UTC',
    ],
  );
  for (const { heading, text } of comments) assert.equal(text.split('\n')[0], heading);
});

test('PROGRESS comes first, and there is none while it is empty', () => {
  const [first, ...others] = ticketComments(storyWith({ progress: ['card: KAN-1', '', 'now: temper'] }), ROOM);
  assert.equal(
    first.text,
    [
      '📍 **PROGRESS** — build started 2026-12-23 10:01 UTC',
      'Where this card is. temper goes on from here.',
      '',
      'card: KAN-1',
      '',
      'now: temper',
    ].join('\n'),
  );
  assert.deepEqual(others, ticketComments(newStory(STARTED_AT), ROOM));
});

test('FULL MEMORY comes last, and there is none until a memory was full', () => {
  const full = { at: at(10, 9), role: 'qa', task: 'card', tokens: null, limit: 200_000, saved: null } as const;
  const story = storyWith({
    investigations: ['card: KAN-1', 'investigation: 1'],
    fullMemory: [{ ...full, did: 'carry-on', result: null }],
  });
  const titlesOf = (of: CardStory) => ticketComments(of, ROOM).map(({ heading }) => /\*\*(.*)\*\*/.exec(heading)?.[1]);
  assert.deepEqual(titlesOf(story), ['STATUS', 'NOTES', 'REPORTS', 'INVESTIGATIONS', 'FULL MEMORY']);
  assert.ok(!titlesOf(newStory(STARTED_AT)).includes('FULL MEMORY'));
});

test('TEST RUNS is there from the first entry on, after REPORTS', () => {
  const comments = ticketComments(storyWith({ testRuns: [sessionRuns([testRun('npm test')])] }), ROOM);
  assert.deepEqual(
    comments.map(({ heading }) => /\*\*(.*)\*\*/.exec(heading)?.[1]),
    ['STATUS', 'NOTES', 'REPORTS', 'TEST RUNS'],
  );
});

test('TEST RUNS gives each run of each session, with its time, result and command', () => {
  const runs = [
    testRun('docker compose run --rm e2e vitest run src/a.test.ts', { at: at(17, 26), result: 'failed' }),
    testRun('npm test | tail -5', { at: at(17, 58), isHidden: true }),
    testRun('npm test', { at: at(18, 2), result: 'no-result' }),
    testRun('timeout 60 npm test', { at: at(18, 3), result: 'timed-out' }),
    testRun('make check-a', { at: null }),
    testRun('npm test', { at: at(0, 5, 24) }),
  ];
  const check = sessionRuns([], {
    at: at(0, 9, 24),
    from: 'the Check',
    sessionId: 'b',
    problem: "The log of this session can't be read: it is empty.",
  });
  assert.equal(
    onlyText('TEST RUNS', storyWith({ testRuns: [sessionRuns(runs, { at: at(18, 5) }), check] })),
    [
      '🧪 **TEST RUNS** — build started 2026-12-23 10:01 UTC',
      'Every test and gate that a role ran, from the log of its session. Times are UTC; a time without a date is on the day the build started.',
      '',
      '18:05, the Engineer (task 1):',
      '```text',
      '17:26  failed     docker compose run --rm e2e vitest run src/a.test.ts',
      '17:58  passed     npm test | tail -5  (a pipe, ; or line break can hide its result)',
      '18:02  no result  npm test',
      '18:03  timed out  timeout 60 npm test',
      '--:--  passed     make check-a',
      '2026-12-24 00:05  passed     npm test',
      '```',
      '',
      '2026-12-24 00:09, the Check:',
      '```text',
      "The log of this session can't be read: it is empty.",
      '```',
    ].join('\n'),
  );
});

test('the problem of a session stands under the runs that could be read', () => {
  const one = sessionRuns([testRun('npm test')], { problem: 'Some commands could not be read.' });
  assert.deepEqual(testRunLines(one, STARTED_AT), ['10:05  passed     npm test', 'Some commands could not be read.']);
});

test('a test command is one line, whatever is in it', () => {
  assert.equal(lineOf('cd web && \\\n  npm test'), '10:05  passed     cd web && npm test');
  assert.equal(lineOf('npm\rtest\u2028a\u202eb\u0007c'), '10:05  passed     npm test a b c');
});

test('a test command shows where its lines break', () => {
  assert.equal(
    lineOf('cd - >/dev/null\n\n  npm test\r\necho ok\n'),
    '10:05  passed     cd - >/dev/null ⏎ npm test ⏎ echo ok',
  );
  assert.equal(lineOf('npm test a\\\\\nnpm test b'), '10:05  passed     npm test a\\\\ ⏎ npm test b');
});

const SHORTENED = [
  ['cd /work/repo; npm test', 'cd .; npm test'],
  ['cd "/work/repo" && npm test', 'cd "." && npm test'],
  ['npm test --dir=/work/repo/web /work/repo', 'npm test --dir=./web .'],
  ['npm test /work/repo/work/repo/a', 'npm test ./work/repo/a'],
];
for (const [command, shown] of SHORTENED) {
  test(`the worktree is shown as a dot: ${command}`, () =>
    assert.equal(withWorktreeAsDot(command, '/work/repo'), shown));
}

for (const path of [
  '/work/repo-2/a',
  '/work/repo.old',
  '/work/repo2',
  '/work/repo\\ 2',
  '/old/work/repo/a',
  '~/work/repo',
]) {
  test(`another folder than the worktree stays as it is: ${path}`, () => {
    assert.equal(withWorktreeAsDot(`npm test ${path}`, '/work/repo'), `npm test ${path}`);
  });
}

test('a test command over 300 characters is cut, and no character is cut in half', () => {
  const start = '10:05  passed     ';
  assert.equal(lineOf('x'.repeat(300)), `${start}${'x'.repeat(300)}`);
  assert.equal(lineOf('x'.repeat(301)), `${start}${'x'.repeat(300)}…`);
  assert.equal(lineOf(`${'x'.repeat(299)}🧪🧪`), `${start}${'x'.repeat(299)}🧪…`);
});

test('backticks in a test command do not end its block', () => {
  const testRuns = [sessionRuns([testRun('npm test ```'), testRun('npm test')])];
  const [body] = fencedBodies(textsOf('TEST RUNS', storyWith({ testRuns })));
  assert.deepEqual(body.split('\n'), ['10:05  passed     npm test ```', '10:05  passed     npm test']);
});

test('a long list of test runs goes on in a next part, with every run once', () => {
  const commands = Array.from({ length: 200 }, (_, n) => `node --test test/number-${n}.test.ts`);
  const testRuns = [sessionRuns(commands.map((command) => testRun(command)))];
  const texts = textsOf('TEST RUNS', storyWith({ testRuns }), 2_000);
  assertAllFit(texts, 2_000);
  assert.ok(texts.length > 1);
  assert.match(texts[1], /^10:09, the Engineer \(task 1\), continued:$/m);
  const listed = fencedBodies(texts).flatMap((body) => body.split('\n').filter(Boolean));
  assert.deepEqual(
    listed.map((line) => line.slice('10:05  passed     '.length)),
    commands,
  );
});

test('the test runs of a session are kept once, and one with nothing to say is left out', () => {
  const first = sessionRuns([testRun('npm test')]);
  const other = sessionRuns([testRun('make check-a')], { sessionId: 'b' });
  const again = sessionRuns([testRun('npm test'), testRun('make check-a')]);
  assert.deepEqual(withTestRuns(withTestRuns([first], other), again), [again, other]);
  assert.deepEqual(withTestRuns([first], sessionRuns([], { sessionId: 'b' })), [first]);
  const unread = sessionRuns([], { sessionId: 'b', problem: 'it is empty' });
  assert.deepEqual(withTestRuns([first], unread), [first, unread]);
});

test('STATUS says who works now, what is next, what each step came to and the cost', () => {
  const story = storyWith({
    now: 'the Reviewer is checking task 1',
    next: 'the Tech writer',
    prUrl: 'https://github.test/pull/7',
    steps: [
      { at: at(10, 3), text: 'Architect finished: 3 files to change.', cost: 0.36 },
      { at: at(10, 9), text: 'Engineer finished task 1.', cost: 0.49 },
      { at: at(10, 10), text: 'Reviewer started task 1', cost: 'none' },
    ],
  });
  const lines = onlyText('STATUS', story).split('\n');
  assert.deepEqual(lines.slice(lines.indexOf('') + 1), [
    '**Now:** the Reviewer is checking task 1. **Next:** the Tech writer.',
    '**Pull request:** https://github.test/pull/7',
    '',
    '- 10:03 Architect finished: 3 files to change. $0.36',
    '- 10:09 Engineer finished task 1. $0.49',
    '- 10:10 Reviewer started task 1',
    '',
    '**Cost so far:** $0.85',
  ]);
});

test('STATUS starts with a line for each sub-ticket, with its state and what it cost', () => {
  const details = { ...NO_DETAILS, isBehind: false, isOnParent: false };
  const step = (cost: number | 'unknown') => ({ at: at(10, 3), text: 'The Engineer: done.', cost });
  const story = storyWith({
    now: 'the Reviewer',
    next: 'QA',
    steps: [step(9)],
    pieces: [
      { ticket: 'KAN-2', name: 'Export', state: 'done' },
      { ticket: 'KAN-3', name: 'Import [draft]', state: 'being-built' },
      { ticket: 'KAN-4', name: 'Print', state: 'waiting' },
      { ticket: 'KAN-5', name: 'Mail', state: 'held' },
      { ticket: 'KAN-6', name: 'Fax', state: 'left-out' },
    ],
    subTickets: {
      roleOn: 'KAN-3',
      details: {
        'KAN-2': { ...details, steps: [step(0.5), step(0.25)] },
        'KAN-3': { ...details, steps: [step(0.4), step('unknown')] },
        'KAN-6': { ...details, steps: [step(0.1)], isOnParent: true },
      },
    },
  });
  const lines = onlyText('STATUS', story).split('\n');
  assert.deepEqual(lines.slice(2, 10), [
    '',
    '- KAN-2 (Export): built, $0.75 so far',
    '- KAN-3 (Import \\[draft\\]): being built, at least $0.40 so far',
    '- KAN-4 (Print): not built yet, $0.00 so far',
    '- KAN-5 (Mail): on hold, as you moved it, $0.00 so far',
    '- KAN-6 (Fax): taken out by you, with its details on this card, $0.10 so far',
    '',
    '**Now:** the Reviewer. **Next:** QA.',
  ]);
});

test('STATUS leaves the pull request out until there is one, and says when nothing is next', () => {
  const text = onlyText('STATUS', storyWith({ now: 'the build has stopped', next: null }));
  assert.match(text, /\*\*Now:\*\* the build has stopped\. \*\*Next:\*\* nothing\.$/m);
  assert.doesNotMatch(text, /Pull request/);
});

test('STATUS says not to merge a pull request that a fix still has to make right', () => {
  const text = onlyText('STATUS', storyWith({ prUrl: 'https://github.test/pull/7', isTooEarlyToMerge: true }));
  assert.match(text, /^\*\*Pull request:\*\* https:\/\/github\.test\/pull\/7 — don't merge yet$/m);
});

test('an unknown cost is named, and the total becomes a least amount', () => {
  const steps: CardStory['steps'] = [
    { at: at(10, 3), text: 'Architect finished.', cost: 0.36 },
    { at: at(10, 9), text: 'Tech lead stopped.', cost: 'unknown' },
  ];
  const text = onlyText('STATUS', storyWith({ steps }));
  assert.match(text, /^- 10:09 Tech lead stopped\. \(cost unknown\)$/m);
  assert.match(text, /^\*\*Cost so far:\*\* at least \$0\.36$/m);
});

test('a session that cost nothing says $0.00, and the total stays exact', () => {
  const steps: CardStory['steps'] = [
    { at: at(10, 2), text: 'Architect started', cost: 'none' },
    { at: at(10, 3), text: 'Architect finished.', cost: 0 },
  ];
  const text = onlyText('STATUS', storyWith({ steps }));
  assert.match(text, /^- 10:02 Architect started$/m);
  assert.match(text, /^- 10:03 Architect finished\. \$0\.00$/m);
  assert.match(text, /^\*\*Cost so far:\*\* \$0\.00$/m);
});

test('a time on a later day than the start carries its date', () => {
  const steps: CardStory['steps'] = [
    { at: at(23, 59), text: 'Architect finished.', cost: 0 },
    { at: at(0, 5, 24), text: 'Tech lead finished.', cost: 0 },
  ];
  const text = onlyText('STATUS', storyWith({ steps }));
  assert.match(text, /a time without a date is on the day the build started/);
  assert.match(text, /^- 23:59 Architect/m);
  assert.match(text, /^- 2026-12-24 00:05 Tech lead/m);
});

test('NOTES gives each note in full, and says when a role got none', () => {
  const notes = [
    { at: at(10, 2), to: 'the Architect', text: null, links: [START_MESSAGE] },
    { at: at(10, 14), to: 'QA', text: 'about: the whole card\nLanding failed:', links: [START_MESSAGE] },
  ];
  const text = onlyText('NOTES', storyWith({ notes }));
  assert.ok(
    text.endsWith(
      [
        '10:02, to the Architect: no note',
        'Attached: [start message](https://kaneo.test/start)',
        '',
        '10:14, to QA:',
        '```text',
        'about: the whole card',
        'Landing failed:',
        '```',
        'Attached: [start message](https://kaneo.test/start)',
      ].join('\n'),
    ),
    text,
  );
});

test('REPORTS gives each report in full, how its session ended and its files', () => {
  const reports = [
    report('summary: 3 files to change\ndone', {
      ending: ['exit: code 0', 'error: none'],
      links: [LOG, START_MESSAGE],
    }),
    report(null, { from: 'the Tech lead', links: [LOG] }),
  ];
  const text = onlyText('REPORTS', storyWith({ reports }));
  assert.ok(
    text.endsWith(
      [
        '10:04, from the Architect:',
        '```text',
        'summary: 3 files to change',
        'done',
        '```',
        'How the session ended:',
        '```text',
        'exit: code 0',
        'error: none',
        '```',
        'Attached: [full log](https://kaneo.test/log)',
        'Attached: [start message](https://kaneo.test/start)',
        '',
        '10:04, from the Tech lead: no report',
        'Attached: [full log](https://kaneo.test/log)',
      ].join('\n'),
    ),
    text,
  );
});

test("a file's name shows as it is written, and makes no link or line of its own", () => {
  const url = 'https://kaneo.test/file';
  const linesFor = (name: string) =>
    onlyText('REPORTS', storyWith({ reports: [report('done', { links: [{ name, url }] })] }))
      .split('\n')
      .filter((line) => line.startsWith('Attached: '));
  assert.deepEqual(linesFor('source-a](http://x)'), [`Attached: [source-a\\](http://x)](${url})`]);
  assert.deepEqual(linesFor('source-![x]<b>`c`*d*\\'), [
    `Attached: [source-!\\[x\\]\\<b>\\\`c\\\`\\*d\\*\\\\](${url})`,
  ]);
  assert.deepEqual(linesFor('source-a\nAttached: [b](http://x)'), [
    `Attached: [source-a Attached: \\[b\\](http://x)](${url})`,
  ]);
  assert.deepEqual(linesFor('c1-the_page.png'), [`Attached: [c1-the_page.png](${url})`]);
});

test("STATUS shows a missing file's name as it is written", () => {
  const missing = [{ name: 'source-a](http://x)\n[b', reason: 'it is empty', keptAt: null }];
  const text = onlyText('STATUS', storyWith({ steps: missingSteps(at(10, 3), missing) }));
  assert.match(
    text,
    /^- 10:03 source-a\\\]\(http:\/\/x\) \\\[b is not attached: it is empty\. There is no copy of it$/m,
  );
});

test('an empty note or report is called empty, not shown as a blank block', () => {
  const notes = [{ at: at(10, 2), to: 'QA', text: '', links: [START_MESSAGE] }];
  const story = storyWith({ notes, reports: [report('', { links: [LOG] }), report(' \n')] });
  const reportsText = onlyText('REPORTS', story);
  assert.match(onlyText('NOTES', story), /^10:02, to QA: empty note\nAttached: /m);
  assert.match(reportsText, /^10:04, from the Architect: empty report\nAttached: /m);
  assert.ok(reportsText.endsWith('\n\n10:04, from the Architect: empty report'));
  assert.doesNotMatch(reportsText, /```/);
});

const LONG_REPORTS: Record<string, string> = {
  'of 25,000 characters': 'a finding on this line\n'.repeat(1_087).slice(0, 25_000),
  'full of code fences': '```ts\nconst a = 1;\n```\n'.repeat(1_100),
  'with a fence longer than three': `${'plain\n'.repeat(1_700)}\`\`\`\`\`\`\nx\n\`\`\`\`\`\`\n${'plain\n'.repeat(1_700)}`,
  'on one line longer than a part': 'x'.repeat(25_000),
  'on one line of emoji': `a${'😀'.repeat(12_000)}`,
  'of nothing but backticks': '`'.repeat(25_000),
};

for (const [name, text] of Object.entries(LONG_REPORTS)) {
  test(`a report ${name} is cut into parts that give it back exactly`, () => {
    const texts = textsOf('REPORTS', storyWith({ reports: [report(text)] }));
    assert.ok(texts.length > 1);
    assertAllFit(texts, ROOM);
    const pieces = fencedBodies(texts);
    assert.equal(pieces.join(''), text);
    for (const piece of pieces) assert.equal(Buffer.from(piece).toString(), piece, 'a character was cut in half');
  });
}

test('each part of a cut entry says it goes on, except the last', () => {
  const reports = [report('word\n'.repeat(5_000), { links: [LOG] }), report('done')];
  const texts = textsOf('REPORTS', storyWith({ reports }));
  assertAllFit(texts, ROOM);
  assert.ok(texts.length > 2);
  for (const text of texts.slice(0, -1))
    assert.ok(text.endsWith('\n```\nContinued in the next part.'), text.slice(-60));
  assert.doesNotMatch(texts.at(-1) ?? '', /Continued in the next part/);
});

test('a part that ends between two entries does not say it goes on', () => {
  const texts = textsOf('REPORTS', storyWith({ reports: [report('a'.repeat(6_000)), report('b'.repeat(6_000))] }));
  assert.equal(texts.length, 2);
  assert.doesNotMatch(texts.join('\n'), /Continued in the next part/);
});

test('a long report is cut at line ends, and later parts say whose it is', () => {
  const line = 'a finding on this line\n';
  const texts = textsOf('REPORTS', storyWith({ reports: [report(line.repeat(1_000), { links: [LOG] })] }));
  for (const piece of fencedBodies(texts)) assert.equal(piece.length % line.length, 0);
  assert.ok(texts[1].startsWith('📄 **REPORTS** — build started 2026-12-23 10:01 UTC, part 2\n'));
  assert.match(texts[1], /^10:04, from the Architect, continued:$/m);
  assert.ok(texts.at(-1)?.endsWith('Attached: [full log](https://kaneo.test/log)'));
});

test('a link moves to the next part whole when the report leaves no room for it', () => {
  const room = 400;
  for (let length = 1; length <= room; length += 1) {
    const texts = textsOf('REPORTS', storyWith({ reports: [report('x'.repeat(length), { links: [LOG] })] }), room);
    assertAllFit(texts, room);
    assert.equal(fencedBodies(texts).join(''), 'x'.repeat(length));
    assert.match(texts.join('\n'), /^Attached: \[full log\]\(https:\/\/kaneo\.test\/log\)$/m);
  }
});

test('an entry that fits in one part is never cut', () => {
  const bodies = ['a', 'b', 'c', 'd', 'e'].map((letter) => letter.repeat(3_500));
  const texts = textsOf('REPORTS', storyWith({ reports: bodies.map((body) => report(body)) }));
  assert.equal(texts.length, 3);
  assertAllFit(texts, ROOM);
  assert.deepEqual(fencedBodies(texts), bodies);
});

test('adding entries leaves every earlier part as it was', () => {
  const sizes = [30, 5_000, 4_600, 25_000, 10, 9_000, 200];
  const reports = sizes.map((size) => report('word \n'.repeat(size / 5), { links: [LOG] }));
  const notes = sizes.map((size) => ({ at: at(10, 2), to: 'QA', text: 'y'.repeat(size), links: [START_MESSAGE] }));
  for (let count = 0; count < sizes.length; count += 1) {
    const before = storyWith({ reports: reports.slice(0, count), notes: notes.slice(0, count) });
    const after = storyWith({ reports: reports.slice(0, count + 1), notes: notes.slice(0, count + 1) });
    for (const name of ['NOTES', 'REPORTS'] as const) {
      const unchanged = textsOf(name, before).slice(0, -1);
      assert.deepEqual(textsOf(name, after).slice(0, unchanged.length), unchanged);
    }
  }
});

test('STATUS goes on in further parts when its steps do not fit in one', () => {
  const room = 500;
  const steps = Array.from({ length: 40 }, (_, index) => ({
    at: at(11, index),
    text: `Step ${index} finished.`,
    cost: 0.1,
  }));
  const texts = textsOf('STATUS', storyWith({ steps }), room);
  assertAllFit(texts, room);
  assert.ok(texts[1].startsWith('▶️ **STATUS** — build started 2026-12-23 10:01 UTC, part 2\n'));
  const shown = texts.flatMap((text) => text.split('\n').filter((line) => line.startsWith('- ')));
  assert.deepEqual(
    shown,
    steps.map((_, index) => `- 11:${String(index).padStart(2, '0')} Step ${index} finished. $0.10`),
  );
  assert.ok(texts.at(-1)?.endsWith('**Cost so far:** $4.00'));
});

test('room too small for any of the text is refused', () => {
  assert.throws(() => ticketComments(storyWith({ reports: [report('x'.repeat(500))] }), 100), /too small/);
});

const ENDED: EndedFacts = {
  exit: { code: 0, signal: null },
  stoppedByWatcher: false,
  reportedError: false,
  errorText: '',
  usage: { input_tokens: 1200, output_tokens: 340, cost_usd: 0.361 },
  versions: { claude: '2.1.0', superpowers: '7.0.2', skills: null },
  temperVersion: '0.0.5',
  context: {
    peakTokens: 84_000,
    windowTokens: 200_000,
    compactions: [{ tokensBefore: 150_000 }, { tokensBefore: null }],
  },
  keys: [
    {
      name: 'temper-ab12',
      id: 'key-1',
      start: 'SECRETSTART',
      createdAt: '2026-12-23T10:01:00.000Z',
      expiresAt: '2026-12-24T10:01:00.000Z',
      deletedAt: null,
    },
  ],
  startedAt: at(23, 58),
  endedAt: at(0, 7, 24),
};

test('how a session ended is given in full, with its keys by name and id only', () => {
  assert.deepEqual(sessionEnding(ENDED), [
    'exit: code 0',
    'error: none',
    'started: 2026-12-23 23:58 UTC',
    'ended: 2026-12-24 00:07 UTC',
    'tokens in 1200 / out 340',
    'cost: $0.36',
    'peak context: 84000 of 200000 tokens',
    'compactions: 2 (at 150000 tokens, at an unknown size)',
    'versions: temper 0.0.5, Claude Code 2.1.0, superpowers 7.0.2, mattpocock-skills unknown',
    'keys: temper-ab12 (id key-1)',
  ]);
});

test('what a killed session never said is unknown, not zero', () => {
  const lines = sessionEnding({
    ...ENDED,
    exit: { code: null, signal: 'SIGTERM' },
    stoppedByWatcher: true,
    reportedError: null,
    errorText: 'out of memory',
    usage: null,
    versions: null,
    temperVersion: null,
    context: { peakTokens: 0, windowTokens: null, compactions: [] },
    keys: [],
  });
  assert.deepEqual(lines, [
    'exit: signal SIGTERM, stopped by temper',
    'error: out of memory',
    'started: 2026-12-23 23:58 UTC',
    'ended: 2026-12-24 00:07 UTC',
    'tokens unknown',
    'cost: unknown',
    'peak context: unknown',
    'compactions: none',
    'versions: temper unknown, Claude Code unknown, superpowers unknown, mattpocock-skills unknown',
    'keys: none',
  ]);
});

test('a session that temper stopped after its report is not taken for one that was killed from outside', () => {
  const exit = { code: null, signal: 'SIGTERM' };
  assert.equal(
    sessionEnding({ ...ENDED, exit, stoppedAfterReport: true })[0],
    'exit: signal SIGTERM, stopped by temper after its report, as its memory was full',
  );
});

for (const [reportedError, expected] of [
  [true, 'error: the session reported an error, but gave no text'],
  [null, 'error: none given, but the session ended without its final result'],
] as const) {
  test(`an ending with reportedError ${reportedError} and no error text says so`, () => {
    assert.equal(sessionEnding({ ...ENDED, reportedError })[1], expected);
  });
}

const QUESTION_NOTE: Note = {
  from: 'engineer',
  to: 'architect',
  about: { role: 'engineer', task: 2, round: 1 },
  reason: 'question',
  questions: ['Which file?'],
};
const NAME = { task: 'card', round: 2, sessionId: 's1', summary: 'Did it.' } as const;

function acceptedDone(role: DoneHandoff['role'], fields: DoneHandoff['fields']): SessionResult {
  const handoff: DoneHandoff = { ...NAME, kind: 'done', role, fields, proof: [], findings: [], previous: [] };
  return { kind: 'accepted', handoff, failedGates: [] };
}

function acceptedQuestion(to: QuestionHandoff['to'], ...questions: string[]): SessionResult {
  return { kind: 'accepted', handoff: { ...NAME, kind: 'question', role: 'engineer', to, questions }, failedGates: [] };
}

for (const [what, worker, note, result, expected] of [
  [
    'a question for a colleague',
    'the Engineer (task 2)',
    null,
    acceptedQuestion('architect', 'Which file?', 'Which name?'),
    'The Engineer (task 2) asked the Architect: Which file? Which name?',
  ],
  [
    'a question for the user',
    'the Engineer (task 2)',
    null,
    acceptedQuestion('user', 'Which file?'),
    'The Engineer (task 2) asked you: Which file?',
  ],
  [
    'an answer',
    'the Architect',
    QUESTION_NOTE,
    acceptedDone('architect', { answer: 'csv.ts.' }),
    'The Architect answered the Engineer (task 2): csv.ts.',
  ],
  [
    "the Researcher's recommendation",
    'the Researcher',
    QUESTION_NOTE,
    acceptedDone('researcher', { recommendation: 'csv.ts.', research: 'notes.md' }),
    'The Researcher answered the Engineer (task 2): csv.ts.',
  ],
  [
    'markup in a question, which cannot pass as a link of temper',
    'the Engineer (task 2)',
    null,
    acceptedQuestion('architect', 'Is [this](https://x.test) `it`?'),
    'The Engineer (task 2) asked the Architect: Is \\[this\\](https://x.test) \\`it\\`?',
  ],
  [
    'an expert that died before it answered',
    'the Architect',
    QUESTION_NOTE,
    { kind: 'died', isCrash: true },
    'The Architect: stopped before it was done',
  ],
  [
    'a role that could not use Claude',
    'the Architect',
    null,
    { kind: 'unavailable', why: { kind: 'outage' } },
    'The Architect: stopped, as Claude could not be used',
  ],
  ['any other round', 'the Architect', null, acceptedDone('architect', {}), 'The Architect: Did it.'],
  [
    'what the Tech writer rewrote',
    'the Tech writer',
    null,
    acceptedDone('tech-writer', { rewritten: ['README.md — the template was wrong — kept: Testing and checks'] }),
    'The Tech writer: Did it. Pages rewritten: README.md: the template was wrong. Kept: Testing and checks.',
  ],
  [
    'markup in a rewritten page, which cannot pass as a link of temper',
    'the Tech writer',
    null,
    acceptedDone('tech-writer', { rewritten: ['README.md — see [this](https://x.test) — kept: `nothing`'] }),
    'The Tech writer: Did it. Pages rewritten: README.md: see \\[this\\](https://x.test). Kept: \\`nothing\\`.',
  ],
] satisfies [string, string, Note | null, SessionResult, string][]) {
  test(`STATUS tells ${what}`, () => {
    assert.equal(roundEndInWords(worker, note, result), expected);
  });
}

test('the result of a report with a rewritten page is its bare summary', () => {
  const done = acceptedDone('tech-writer', { rewritten: ['README.md — the template was wrong — kept: nothing'] });
  assert.equal(resultInWords(done), 'Did it.');
});
