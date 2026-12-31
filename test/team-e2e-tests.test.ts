import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Card } from '../lib/board.ts';
import { changedTests, journeysToRun, testsText } from '../lib/team/core/project/e2e-tests.ts';
import type { Journey } from '../lib/team/core/project/journeys.ts';

function card(number: number, type: string, parent: number | null, description = ''): Card {
  return {
    id: `id-${number}`,
    number,
    ticket: `KAN-${number}`,
    title: `Card ${number}`,
    description,
    column: 'Ready',
    position: number,
    labels: [],
    type,
    blockedBy: [],
    parentId: parent === null ? null : `id-${parent}`,
    assigneeId: null,
  };
}

const testsOn = (...titles: string[]): string =>
  [
    '## Journeys',
    ...titles.flatMap((title, index) => [
      `### J${index + 1}: ${title}`,
      'Cards: KAN-3',
      'Start: nothing runs',
      '| Step | Do | Expect |',
      '|---|---|---|',
      '| 1 | Run `list \\| sort` | It ends |',
      '| 2 | Open it | A page |',
    ]),
  ].join('\n');

const INITIATIVE = card(1, 'initiative', null);
const LINKS = card(2, 'epic', 1);
const PEOPLE = card(4, 'epic', 1);
const LINKS_QA = card(14, 'qa', 2, testsOn('A click', 'A deleted link'));
const PEOPLE_QA = card(9, 'qa', 4, testsOn('A person'));
const LAST_QA = card(20, 'qa', 1, testsOn('Both together'));
const CARDS = [INITIATIVE, LINKS, LINKS_QA, PEOPLE, PEOPLE_QA, LAST_QA, card(3, 'story', 2)];

function toRun(qaCard: Card, cards = CARDS): Journey[] {
  const journeys = journeysToRun(qaCard, cards);
  assert.ok(!('refused' in journeys), JSON.stringify(journeys));
  return journeys;
}
const idsToRun = (...args: Parameters<typeof toRun>) => toRun(...args).map(({ id }) => id);

test("an Epic's QA card runs its own tests", () => {
  assert.deepEqual(idsToRun(LINKS_QA), ['J1', 'J2']);
});

test("the last QA card runs every Epic's tests in the order of the cards, then its own", () => {
  assert.deepEqual(idsToRun(LAST_QA), ['KAN-9.J1', 'KAN-14.J1', 'KAN-14.J2', 'J1']);
  const [first] = toRun(LAST_QA);
  assert.deepEqual(
    first.steps.map(({ id }) => id),
    ['KAN-9.J1.1', 'KAN-9.J1.2'],
  );
});

test('the last QA card may have no tests of its own', () => {
  const last = { ...LAST_QA, description: 'It runs them all again.' };
  assert.deepEqual(idsToRun(last), ['KAN-9.J1', 'KAN-14.J1', 'KAN-14.J2']);
});

test('both QA cards of an Epic count', () => {
  const second = card(15, 'qa', 2, testsOn('A second card'));
  assert.deepEqual(idsToRun(LAST_QA, [...CARDS, second]), ['KAN-9.J1', 'KAN-14.J1', 'KAN-14.J2', 'KAN-15.J1', 'J1']);
});

test('a card whose tests cannot be read is named, and nothing is left out without a word', () => {
  const wrong = { ...LINKS_QA, description: '## Journeys\n### J2: A click' };
  const cards = CARDS.map((each) => (each.id === wrong.id ? wrong : each));
  assert.deepEqual(journeysToRun(LAST_QA, cards), {
    refused: 'the tests are numbered in order from J1: expected "### J1: <title>", got "### J2: A click"',
    card: wrong,
  });
  const empty = { ...LINKS_QA, description: '' };
  assert.deepEqual(journeysToRun(empty, CARDS), { refused: 'the card has no "## Journeys" section', card: empty });
  const unread = { ...LAST_QA, description: '## Journeys\n' };
  const found = journeysToRun(unread, CARDS);
  assert.ok('refused' in found && found.card === unread);
});

test('a last QA card with no tests at all is refused', () => {
  const last = { ...LAST_QA, description: '' };
  assert.deepEqual(journeysToRun(last, [INITIATIVE, LINKS, last]), {
    refused: 'the card has no "## Journeys" section',
    card: last,
  });
});

test('the file for QA has each test with its start, and the whole id of each step', () => {
  const [journey] = toRun({ ...LAST_QA, description: '' }, [INITIATIVE, PEOPLE, PEOPLE_QA]);
  assert.equal(
    testsText([journey, { ...journey, id: 'J1', title: 'Another', steps: journey.steps.slice(1) }]),
    [
      '### KAN-9.J1: A person',
      '',
      'Start: nothing runs',
      '',
      '| Step | Do | Expect |',
      '|---|---|---|',
      '| KAN-9.J1.1 | Run `list \\| sort` | It ends |',
      '| KAN-9.J1.2 | Open it | A page |',
      '',
      '### J1: Another',
      '',
      'Start: nothing runs',
      '',
      '| Step | Do | Expect |',
      '|---|---|---|',
      '| KAN-9.J1.2 | Open it | A page |',
      '',
    ].join('\n'),
  );
});

test('a test is changed when it differs, is new or is gone, and all are when they cannot be read', () => {
  const started = toRun(LINKS_QA);
  const [first, second] = started;
  assert.deepEqual(changedTests(started, toRun(LINKS_QA)), []);
  assert.deepEqual(changedTests(started, [{ ...first, start: 'it runs' }, second]), ['J1']);
  assert.deepEqual(changedTests(started, [first]), ['J2']);
  assert.deepEqual(changedTests([first], started), ['J2']);
  const [step] = second.steps;
  assert.deepEqual(changedTests(started, [first, { ...second, steps: [{ ...step, expect: 'It fails' }] }]), ['J2']);
  assert.deepEqual(changedTests(started, [{ ...first, cards: ['KAN-99'] }, second]), [], 'QA is not told of these');
  assert.deepEqual(changedTests(started, { refused: 'no section' }), ['all']);
});
