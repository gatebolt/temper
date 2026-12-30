import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JOURNEYS_EXAMPLE, journeysOf } from '../lib/team/core/project/journeys.ts';

const HEADER = ['| Step | Do | Expect |', '|---|---|---|'];
const STEP_1 = '| 1 | Run `linkctl add https://example.com` | It prints a short code |';
const STEP_2 = '| 2 | Run `linkctl stats <code>` | It prints `clicks: 1` |';
const CARDS = 'Cards: KAN-11, KAN-12';
const START = 'Start: the app is running, with no links in it';
const J1 = ['### J1: A click is counted', '', CARDS, START, '', ...HEADER, STEP_1, STEP_2];

const section = (...lines: string[]) => ['## Journeys', '', ...lines].join('\n');
const underJ1 = (...lines: string[]) => section('### J1: A click is counted', '', ...lines);

function read(description: string) {
  const journeys = journeysOf(description);
  assert.ok(!('refused' in journeys), JSON.stringify(journeys));
  return journeys;
}

const onlyStep = (row: string) => read(underJ1(CARDS, START, '', ...HEADER, row))[0].steps[0];

test('it reads each test with its cards, its start and its steps', () => {
  const second = J1.map((line) => line.replace('### J1: A click is counted', '### J2: A deleted link is gone'));
  const [first, last] = read(section(...J1, '', ...second));
  assert.deepEqual(first, {
    id: 'J1',
    title: 'A click is counted',
    cards: ['KAN-11', 'KAN-12'],
    start: 'the app is running, with no links in it',
    steps: [
      { id: 'J1.1', do: 'Run `linkctl add https://example.com`', expect: 'It prints a short code' },
      { id: 'J1.2', do: 'Run `linkctl stats <code>`', expect: 'It prints `clicks: 1`' },
    ],
  });
  assert.deepEqual([last.id, last.title, last.steps[1].id], ['J2', 'A deleted link is gone', 'J2.2']);
});

test('the example that temper shows is read', () => {
  const [journey] = read(JOURNEYS_EXAMPLE);
  assert.deepEqual(journey.cards, ['KAN-11', 'KAN-12', 'KAN-13']);
  assert.equal(journey.steps.length, 3);
});

test('text before the first test and other sections of the card are left alone', () => {
  const [journey] = read(
    ['Tests of the Epic.', section('All on Linux.', '', ...J1), '## Notes', 'Ask Sam.'].join('\n'),
  );
  assert.equal(journey.steps.length, 2);
});

test('a `\\|` in a cell belongs to the cell', () => {
  assert.equal(onlyStep('| 1 | Run `links \\| wc -l` | It prints 1 |').do, 'Run `links | wc -l`');
});

test('a row without its last `|` is read whole', () => {
  assert.equal(onlyStep('| 1 | Run it | It prints 1').expect, 'It prints 1');
});

test('a last row whose cells are all empty is skipped', () => {
  assert.equal(read(section(...J1, '|  |  |  |'))[0].steps.length, 2);
});

test('a `\\` or spaces at the end of a line, and Windows line ends, are taken off', () => {
  const description = section(...J1.map((line) => (line === CARDS || line === START ? `${line}\\  ` : line)));
  const [journey] = read(description.replaceAll('\n', '\r\n'));
  assert.deepEqual(journey.cards, ['KAN-11', 'KAN-12']);
  assert.equal(journey.start, 'the app is running, with no links in it');
});

test('the names of tickets are read in upper case', () => {
  assert.deepEqual(read(section(...J1).replace('KAN-11', 'kan-11'))[0].cards, ['KAN-11', 'KAN-12']);
});

test('the key of a board can have hyphens in it and start with a digit', () => {
  const description = section(...J1).replace(CARDS, 'Cards: LINK-SHORTENER-12, 2APP-5');
  assert.deepEqual(read(description)[0].cards, ['LINK-SHORTENER-12', '2APP-5']);
});

const NO_SECTION = 'the card has no "## Journeys" section';
const NO_TEST = 'the "## Journeys" section has no "### J1: <title>" line';
const NO_HEADER = 'J1 has no table that starts with "| Step | Do | Expect |"';
const NAMES = 'a "Cards:" line names tickets with commas between them, such as "Cards: KAN-11, KAN-12": got';
const CELLS = 'a step has three cells, and a "|" inside a cell is written "\\|": got';
const outOfOrder = (expected: string, line: string) =>
  `the tests are numbered in order from J1: expected "### ${expected}: <title>", got "${line}"`;
const strayLine = (line: string) => `J1 has a line that is not part of a test: "${line}"`;

for (const [what, description, refused] of [
  ['no section', 'Test the Epic.', NO_SECTION],
  ['a section that is inside a code block', ['```', section(...J1), '```'].join('\n'), NO_SECTION],
  ['no test', section('We test it by hand.'), NO_TEST],
  ['a test that is inside a code block', section('```', ...J1, '```'), NO_TEST],
  ['J1 and then J3', section(...J1, '### J3: Later'), outOfOrder('J2', '### J3: Later')],
  ['two tests J1', section(...J1, '### J1: Again'), outOfOrder('J2', '### J1: Again')],
  ['two sections that both start at J1', [section(...J1), section(...J1)].join('\n'), outOfOrder('J2', J1[0])],
  ['a test without a title', section('### J1:'), outOfOrder('J1', '### J1:')],
  ['another heading', section(...J1, '### Notes'), outOfOrder('J2', '### Notes')],
  ['no Cards', underJ1(START, ...HEADER, STEP_1), 'J1 has no "Cards: <ticket>, <ticket>" line'],
  ['Cards without commas', underJ1('Cards: KAN-11 KAN-12', START), `${NAMES} "Cards: KAN-11 KAN-12"`],
  ['Cards with nothing after it', underJ1('Cards:', START), `${NAMES} "Cards:"`],
  ['no Start', underJ1(CARDS, ...HEADER, STEP_1), 'J1 has no "Start: <what is there before step 1>" line'],
  ['an empty Start', underJ1(CARDS, 'Start:', ...HEADER), 'J1 has no "Start: <what is there before step 1>" line'],
  ['no table', underJ1(CARDS, START), NO_HEADER],
  ['a table without its header', underJ1(CARDS, START, STEP_1), NO_HEADER],
  ['no step', underJ1(CARDS, START, ...HEADER, '| | | |'), 'J1 has no steps in its table'],
  ['a step of two cells', underJ1(CARDS, START, ...HEADER, '| 1 | Run it |'), `${CELLS} "| 1 | Run it |"`],
  [
    'a `|` in a cell without a `\\`',
    underJ1(CARDS, START, ...HEADER, '| 1 | Run `a | b` | It works |'),
    `${CELLS} "| 1 | Run \`a | b\` | It works |"`,
  ],
  [
    'steps out of order',
    underJ1(CARDS, START, ...HEADER, STEP_1, '| 3 | Run it | It works |'),
    'the steps under J1 are numbered in order from 1: expected step 2, got "| 3 | Run it | It works |"',
  ],
  [
    'an empty Expect',
    underJ1(CARDS, START, ...HEADER, STEP_1, '| 2 | Run it | |'),
    'step 2 under J1 has nothing under "Expect": "| 2 | Run it | |"',
  ],
  [
    'an empty Do',
    underJ1(CARDS, START, ...HEADER, '| 1 | | It works |'),
    'step 1 under J1 has nothing under "Do": "| 1 | | It works |"',
  ],
  [
    'a code block under a test',
    section(...J1, '```', 'linkctl', '```'),
    'J1 has a code block, and a test has only its lines and its table',
  ],
  ['a code block that is never closed', section('```', ...J1), 'the code block opened on line 3 is never closed'],
  ['a step written as a sentence', section(...J1, 'Then open the link.'), strayLine('Then open the link.')],
  ['a second Cards line', section(...J1, 'Cards: KAN-13'), strayLine('Cards: KAN-13')],
  ['a second Start line', section(...J1, 'Start: logged in'), strayLine('Start: logged in')],
] satisfies [string, string, string][]) {
  test(`${what} is refused`, () => assert.deepEqual(journeysOf(description), { refused }));
}
