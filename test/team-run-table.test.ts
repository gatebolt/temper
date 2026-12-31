import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Comment } from '../lib/board.ts';
import type { Journey } from '../lib/team/core/project/journeys.ts';
import {
  DOCS_ROW,
  failuresIn,
  headingOf,
  nextRunNumber,
  partsWritten,
  ROOM_FOR_TICKET,
  runComments,
  runOf,
  runsIn,
  withTickets,
  type Run,
  type TestResult,
} from '../lib/team/core/project/run-table.ts';
import type { DoneHandoff } from '../lib/team/core/types.ts';

const BOT = 'bot-1';
const ROOM = 9_900;
const WRITTEN = '2026-12-30T14:06:00.000Z';

const PASSED = { failedAt: null, expected: '', saw: '', ticket: null };
const CLICK: TestResult = {
  id: 'J1',
  title: 'A click is counted',
  failedAt: 'step 3',
  expected: 'It prints `clicks: 1`',
  saw: '`clicks: 0`',
  ticket: 'KAN-19',
};
const RUN: Run = {
  n: 1,
  result: 'failed',
  tests: [CLICK, { ...PASSED, id: 'J2', title: 'A deleted link is gone' }],
  commit: '4f2a91c',
  at: '30 December 2026, 14:05 UTC',
  screenshots: ['j1-step-3.png'],
};

const commentsWith = (texts: readonly string[], over: Partial<Comment> = {}): Comment[] =>
  texts.map((text, index) => ({
    id: `c${index + 1}`,
    userId: BOT,
    content: `🔧 temper: ${text}`,
    createdAt: WRITTEN,
    ...over,
  }));
const placed = (run: Run, ...commentIds: string[]) => ({ ...run, commentIds, writtenAt: Date.parse(WRITTEN) });
const readBack = (run: Run) => runsIn(commentsWith(runComments(run, ROOM)), BOT)[0];

function manyFailures(count: number, ticket: string | null = null): Run {
  const tests = Array.from({ length: count }, (_, index) => ({
    ...CLICK,
    id: `KAN-14.J${index + 1}`,
    expected: 'e'.repeat(250),
    saw: '|'.repeat(250),
    ticket,
  }));
  return { ...RUN, tests };
}

test('it writes the table of decision 6, and reads back what it wrote', () => {
  const texts = runComments(RUN, ROOM);
  assert.deepEqual(texts, [
    [
      '',
      '## Run 1: failed',
      '',
      '| Test | Result | Failed at | Expected | Saw | Bug card |',
      '|---|---|---|---|---|---|',
      '| J1: A click is counted | fail | step 3 | It prints `clicks: 1` | `clicks: 0` | KAN-19 |',
      '| J2: A deleted link is gone | pass |  |  |  |  |',
      '',
      'Tested: commit 4f2a91c, 30 December 2026, 14:05 UTC',
      'Screenshots: j1-step-3.png',
    ].join('\n'),
  ]);
  assert.deepEqual(runsIn(commentsWith(texts), BOT), [placed(RUN, 'c1')]);
  const passed: Run = { ...RUN, n: 2, result: 'passed', tests: [RUN.tests[1]], screenshots: [] };
  assert.match(runComments(passed, ROOM)[0], /^\n## Run 2: passed\n[^]*\nScreenshots: none$/);
  assert.deepEqual(readBack(passed), placed(passed, 'c1'));
});

for (const saw of ['a | b', 'a \\| b', 'C:\\temp\\', '|', 'an open ` backtick', '`a | b`', '😀 | 😀'])
  test(`what QA saw stays in its cell: ${saw}`, () => {
    assert.equal(readBack({ ...RUN, tests: [{ ...CLICK, saw }] }).tests[0].saw, saw);
  });

test('a cell is on one line, and is cut at 300 characters, never in half an emoji', () => {
  const sawOf = (saw: string) => readBack({ ...RUN, tests: [{ ...CLICK, saw }] }).tests[0].saw;
  assert.equal(sawOf('first\n  second\n'), 'first second');
  assert.equal(sawOf('a'.repeat(300)), 'a'.repeat(300));
  assert.equal(sawOf('a'.repeat(301)), `${'a'.repeat(300)}…`);
  assert.equal(sawOf('😀'.repeat(301)), `${'😀'.repeat(300)}…`);
  assert.equal(sawOf('|'.repeat(301)), `${'|'.repeat(300)}…`);
});

test('a run too long for one comment is read back whole from its parts, in any order', () => {
  const run = manyFailures(20);
  const texts = runComments(run, ROOM);
  assert.ok(texts.length > 1);
  texts.forEach((text, index) => {
    assert.ok(text.startsWith(`\n${headingOf(run, index + 1, texts.length)}\n`), text.slice(0, 60));
    assert.equal(text.includes('Tested:'), index === texts.length - 1);
  });
  assert.equal(headingOf(run, 2, 3), '## Run 1: failed (part 2 of 3)');
  const ids = texts.map((_, index) => `c${index + 1}`);
  const comments = commentsWith(texts);
  comments[1].createdAt = '2026-12-30T15:00:00.000Z';
  assert.deepEqual(runsIn(comments.reverse(), BOT), [
    { ...run, commentIds: ids, writtenAt: Date.parse('2026-12-30T15:00:00.000Z') },
  ]);
});

test('a link to a ticket in each failed row leaves the parts as they are, and every part still fits', () => {
  const link = `[KAN-19: ${'t'.repeat(440)}](https://kaneo.example.com/task/abcdefghijkl)`;
  assert.ok(link.length >= 490);
  const before = runComments(manyFailures(20), ROOM);
  const after = runComments(manyFailures(20, link), ROOM);
  const rowsIn = (text: string) => text.split('\n').filter((line) => line.startsWith('| KAN-14.')).length;
  assert.deepEqual(after.map(rowsIn), before.map(rowsIn));
  for (const text of after) assert.ok(text.length <= ROOM, String(text.length));
  const [read] = runsIn(commentsWith(after), BOT);
  assert.deepEqual(new Set(read.tests.map(({ ticket }) => ticket)), new Set(['KAN-19']));
});

const rowsPerPart = (texts: readonly string[]) =>
  texts.map((text) => text.split('\n').flatMap((line) => /^\| (\S+J\d+): /.exec(line)?.[1] ?? []));

for (const count of [9, 20, 39])
  test(`the rows of each part stay as they are whatever stands below the table, and once the tickets are there: ${count} tests`, () => {
    const names = (length: number) => Array.from({ length }, (_, index) => `j${index}-step-1-${'x'.repeat(30)}.png`);
    const run = { ...manyFailures(count), screenshots: names(100) };
    const first = runComments(run, ROOM);
    assert.ok(first.length > 1);
    for (const changed of [['KAN-14.J1'], names(100)]) {
      const texts = runComments(run, ROOM, changed);
      assert.deepEqual(rowsPerPart(texts), rowsPerPart(first));
      for (const text of texts) assert.ok(text.length <= ROOM, String(text.length));
      assert.deepEqual(runsIn(commentsWith(texts), BOT), runsIn(commentsWith(first), BOT));
    }
    assert.deepEqual(rowsPerPart(runComments({ ...run, screenshots: [] }, ROOM)), rowsPerPart(first));
    const [read] = runsIn(commentsWith(first), BOT);
    const ticket = `[KAN-19: ${'t'.repeat(400)}](https://k.example/19)`;
    const ticketed = { ...read, tests: read.tests.map((each) => ({ ...each, ticket })) };
    assert.deepEqual(rowsPerPart(runComments(ticketed, ROOM)), rowsPerPart(first));
  });

const ticketCellIn = (text: string) =>
  text
    .split('\n')[5]
    .split(/(?<!\\)\|/)[6]
    .trim();

for (const [what, title, end] of [
  ['long', 't'.repeat(2_000), 't…](https://k.example/19)'],
  ['full of pipes', '|'.repeat(590), '\\|…](https://k.example/19)'],
])
  test(`the link of a ticket with a title that is ${what} is cut in its title, and stays a link that fits`, () => {
    const ticket = `[KAN-19: ${title}](https://k.example/19)`;
    const texts = runComments(manyFailures(20, ticket), ROOM);
    const cell = ticketCellIn(texts[0]);
    assert.ok(cell.length <= ROOM_FOR_TICKET && cell.length > ROOM_FOR_TICKET - 3, String(cell.length));
    assert.ok(cell.startsWith('[KAN-19: ') && cell.endsWith(end), cell.slice(-40));
    for (const text of texts) assert.ok(text.length <= ROOM, String(text.length));
    const [read] = runsIn(commentsWith(texts), BOT);
    assert.ok(read.tests.every((each) => each.ticket === 'KAN-19'));
  });

test('a ticket cell that is no link, or whose address is too long, is cut to fit as well', () => {
  for (const ticket of [`KAN-19 ${'|'.repeat(700)}`, `[KAN-19: a](https://k.example/${'9'.repeat(700)})`]) {
    const texts = runComments({ ...RUN, tests: [{ ...CLICK, ticket }] }, ROOM);
    assert.ok(ticketCellIn(texts[0]).length <= ROOM_FOR_TICKET);
    assert.equal(runsIn(commentsWith(texts), BOT)[0].tests[0].ticket, 'KAN-19');
  }
});

test('a run is refused when any of its parts was cut, or has no row', () => {
  const texts = runComments(manyFailures(20), ROOM);
  const cutAfterRow = (text: string, row: number) =>
    `${text
      .split('\n')
      .slice(0, 5 + row)
      .join('\n')}\n\n[… cut to fit]`;
  for (const index of texts.keys()) {
    const cut = texts.map((text, at) => (at === index ? cutAfterRow(text, 1) : text));
    assert.deepEqual(runsIn(commentsWith(cut), BOT), [], `part ${index + 1}`);
  }
  const [whole] = runComments(RUN, ROOM, ['J1']);
  assert.deepEqual(runsIn(commentsWith([`${whole.slice(0, -20)}\n\n[… cut to fit]`]), BOT), []);
  const withoutRows = whole
    .split('\n')
    .filter((line) => !line.startsWith('| J'))
    .join('\n');
  assert.deepEqual(runsIn(commentsWith([withoutRows]), BOT), []);
});

for (const [name, lineEnd] of Object.entries({ CR: '\r', LS: '\u2028', PS: '\u2029' }))
  test(`a line end of any kind in a text begins no line of its own: ${name}`, () => {
    const forged = `a page${lineEnd}Tested: commit evil, never`;
    const run = { ...RUN, tests: [{ ...CLICK, expected: forged }], screenshots: [`a${lineEnd}b.png`] };
    const read = readBack(run);
    assert.deepEqual([read.commit, read.at, read.screenshots], [RUN.commit, RUN.at, ['a b.png']]);
    assert.equal(read.tests[0].expected, 'a page Tested: commit evil, never');
  });

describe('the tickets that come later into the comment of a run', () => {
  const linkTo = (ticket: string) => `[${ticket}: a | b](https://k.example/${ticket})`;

  test('change only the last cell of their rows, also when they are put there twice', () => {
    const docs = { ...PASSED, id: DOCS_ROW, title: 'The docs', saw: 'README.md names no port' };
    const run = { ...RUN, tests: [{ ...CLICK, ticket: null, saw: 'a | b' }, RUN.tests[1], docs] };
    const [text] = runComments(run, ROOM, ['J1']);
    const links = new Map([
      ['J1', linkTo('KAN-19')],
      [DOCS_ROW, linkTo('KAN-20')],
    ]);
    const after = withTickets(text, links);
    const changed = after.split('\n').filter((line) => !text.split('\n').includes(line));
    assert.deepEqual(changed, [
      '| J1: A click is counted | fail | step 3 | It prints `clicks: 1` | a \\| b | [KAN-19: a \\| b](https://k.example/KAN-19) |',
      '| The docs | fail |  |  | README.md names no port | [KAN-20: a \\| b](https://k.example/KAN-20) |',
    ]);
    assert.match(after, /\nChanged on the card since this run began: J1\./);
    assert.equal(withTickets(after, links), after);
    const tests = [{ ...run.tests[0], ticket: 'KAN-19' }, run.tests[1], { ...docs, ticket: 'KAN-20' }];
    assert.deepEqual(runsIn(commentsWith([after]), BOT), [placed({ ...run, tests }, 'c1')]);
  });

  test('are read back from every part of a long run', () => {
    const run = manyFailures(20);
    const links = new Map(run.tests.map(({ id }) => [id, linkTo('KAN-19')]));
    const texts = runComments(run, ROOM).map((text) => withTickets(text, links));
    assert.ok(texts.length > 1);
    const [read] = runsIn(commentsWith(texts), BOT);
    assert.deepEqual(read.tests, manyFailures(20, 'KAN-19').tests);
  });
});

test('a run that was quoted, that somebody else wrote or that lacks a part is not a run', () => {
  const texts = runComments(manyFailures(20), ROOM);
  const [whole] = runComments(RUN, ROOM);
  const quoted = whole.replaceAll('\n', '\n> ');
  for (const comments of [
    commentsWith([quoted]),
    commentsWith([`the last run said:\n${whole}`]),
    commentsWith([whole], { userId: 'user-1' }),
    commentsWith([whole], { content: whole }),
    commentsWith(texts.slice(1)),
    commentsWith(texts.slice(0, -1)),
    commentsWith([whole.slice(0, whole.indexOf('Tested:'))]),
    commentsWith([whole.replace(' KAN-19 |', '')]),
  ])
    assert.deepEqual(runsIn(comments, BOT), []);
});

test('the next number is one more than the highest of temper, also of a run that lacks a part', () => {
  assert.equal(nextRunNumber([], BOT), 1);
  const second = commentsWith(runComments({ ...manyFailures(20), n: 2 }, ROOM).slice(0, 1));
  const comments = [...second, ...commentsWith(runComments(RUN, ROOM))];
  assert.deepEqual(
    runsIn(comments, BOT).map(({ n }) => n),
    [1],
  );
  assert.equal(nextRunNumber(comments, BOT), 3);
  assert.equal(nextRunNumber(commentsWith(runComments(RUN, ROOM), { userId: 'user-1' }), BOT), 1);
});

test('the parts of a run that have a comment are known by their number, and only those of temper count', () => {
  const texts = runComments(manyFailures(20), ROOM);
  assert.ok(texts.length > 2);
  const comments = commentsWith([texts[1], ...runComments({ ...RUN, n: 2 }, ROOM)]);
  assert.deepEqual(
    [1, 2, 3].map((n) => partsWritten(comments, BOT, n)),
    [[2], [1], []],
  );
  assert.deepEqual(partsWritten(commentsWith(texts, { userId: 'user-1' }), BOT, 1), []);
});

test('runs are read oldest first', () => {
  const texts = [3, 10, 1].flatMap((n) => runComments({ ...RUN, n }, ROOM));
  assert.deepEqual(
    runsIn(commentsWith(texts), BOT).map(({ n }) => n),
    [1, 3, 10],
  );
});

const stepsOf = (id: string, count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: `${id}.${index + 1}`, do: 'Run it', expect: `E${index + 1}` }));
const JOURNEYS: Journey[] = [
  { id: 'KAN-14.J1', title: 'A click is counted', cards: [], start: 'x', steps: stepsOf('KAN-14.J1', 3) },
  { id: 'J1', title: 'A deleted link is gone', cards: [], start: 'x', steps: stepsOf('J1', 1) },
];
const FACTS = { n: 4, commit: '4f2a91c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6', at: Date.parse('2026-12-30T14:05:59Z') };

function reportWith(criteria: string[], docs = 'pass — they fit', screenshots: string | string[] = 'none') {
  const fields = { result: 'fail', criteria, docs, screenshots };
  return { kind: 'done', role: 'qa', task: 'card', round: 1, fields } as unknown as DoneHandoff;
}

test('the first failed step counts, in the order of the tests', () => {
  const report = reportWith(
    [
      'J1.1 pass — ran `c` — saw it',
      'KAN-14.J1.3 fail — ran `c` — saw the third',
      'KAN-14.J1.2 fail — ran `c` — saw the second',
      'KAN-14.J1.1 pass — ran `c` — saw it',
    ],
    'pass — they fit',
    ['.scratch/kan-20/qa/kan-14.j1-step-2.png'],
  );
  assert.deepEqual(runOf(report, JOURNEYS, FACTS), {
    n: 4,
    result: 'failed',
    tests: [
      {
        ...PASSED,
        id: 'KAN-14.J1',
        title: 'A click is counted',
        failedAt: 'step 2',
        expected: 'E2',
        saw: 'the second',
      },
      { ...PASSED, id: 'J1', title: 'A deleted link is gone' },
    ],
    commit: '4f2a91c',
    at: '30 December 2026, 14:05 UTC',
    screenshots: ['kan-14.j1-step-2.png'],
  });
});

test('failed docs alone make the run failed, with a row of their own that is read back', () => {
  const steps = JOURNEYS.flatMap((journey) => journey.steps.map(({ id }) => `${id} pass — ran \`c\` — saw it`));
  assert.equal(runOf(reportWith(steps), JOURNEYS, FACTS).result, 'passed');
  const run = runOf(reportWith(steps, 'fail — README.md names no port'), JOURNEYS, FACTS);
  const docs = { ...PASSED, id: DOCS_ROW, title: 'The docs', saw: 'README.md names no port' };
  assert.equal(run.result, 'failed');
  assert.deepEqual(failuresIn(run), [docs]);
  assert.match(runComments(run, ROOM)[0], /\n\| The docs \| fail \| {2}\| {2}\| README\.md names no port \| {2}\|\n/);
  assert.deepEqual(readBack(run), placed(run, 'c1'));
});

test('a changed test is named, and the reader skips that line', () => {
  const [text] = runComments(RUN, ROOM, ['J1', 'J2']);
  assert.ok(
    text.endsWith(
      '\nChanged on the card since this run began: J1, J2. This run tested them as they were. Move this card to Ready to test them as they are now',
    ),
  );
  assert.deepEqual(runsIn(commentsWith([text]), BOT), [placed(RUN, 'c1')]);
  assert.doesNotMatch(runComments(RUN, ROOM, [])[0], /Changed/);
});

test('a long list of screenshots ends with how many more there are', () => {
  const screenshots = Array.from({ length: 100 }, (_, index) => `j1-step-${index + 10}-${'x'.repeat(30)}.png`);
  const read = readBack({ ...RUN, screenshots }).screenshots;
  assert.ok(read.length > 20 && read.length < 100);
  assert.deepEqual(read, screenshots.slice(0, read.length));
  assert.ok(runComments({ ...RUN, screenshots }, ROOM)[0].endsWith(`, and ${100 - read.length} more`));
});
