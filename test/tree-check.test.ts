import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import type { Card } from '../lib/board.ts';
import { JOURNEYS_EXAMPLE } from '../lib/team/core/project/journeys.ts';
import { checkTree } from '../lib/tree-check.ts';

const PROJECT_COMMAND = readFileSync(join(import.meta.dirname, '..', 'commands', 'project.md'), 'utf8');
const SHOWN_TREE = shownTreeIn(PROJECT_COMMAND);
const CARD_LINE = /^( *)KAN-(\d+) (.+) \(([^()]+)\)(?: after (.+))?$/;
const WHAT_YOU_GET = '## What you get\n\n- Short links that count their clicks';
const CRITERIA = '## Acceptance criteria\n\n- [ ] C1: `linkctl add <url>` prints the short code';
const LINKS_TESTS = JOURNEYS_EXAMPLE.replace(/^Cards: .*$/m, 'Cards: KAN-6, KAN-7');

function shownTreeIn(text: string): string {
  const [, indent, tree] = /^( *)```\n( *KAN-1 [\s\S]*?)^\1```/m.exec(text) ?? assert.fail('the command shows no tree');
  return tree.replaceAll(new RegExp(`^${indent}`, 'gm'), '');
}

const toldAbout = (key: string): string =>
  new RegExp(`^- \`${key}\`[\\s\\S]*?(?=^- |^$)`, 'm').exec(PROJECT_COMMAND)?.[0] ?? assert.fail(`nothing on ${key}`);

const idOf = (ticket: string): string => ticket.replace('KAN-', 'id-');

function describedAs(number: number, type: string): string {
  if (type === 'initiative') return WHAT_YOU_GET;
  if (type === 'qa') return number === 8 ? LINKS_TESTS : '';
  return type === 'epic' ? '' : CRITERIA;
}

function cardOnLine(line: string, above: readonly Card[]): Card {
  const [, indent, number, title, kind, after] = CARD_LINE.exec(line) ?? assert.fail(`not a card: "${line}"`);
  const [type, ...labels] = kind.toLowerCase().split(', ');
  return {
    id: `id-${number}`,
    number: Number(number),
    ticket: `KAN-${number}`,
    title,
    description: describedAs(Number(number), type),
    column: type === 'initiative' ? 'Grilling' : 'Backlog',
    position: Number(number),
    labels,
    type,
    blockedBy: after?.split(', ').map(idOf) ?? [],
    parentId: above[indent.length / 2 - 1]?.id ?? null,
    assigneeId: null,
  };
}

// Two spaces for each level, as the command shows a tree to the user.
function cardsShownIn(tree: string): Card[] {
  const cards: Card[] = [];
  const above: Card[] = [];
  for (const line of tree.trim().split('\n')) {
    const card = cardOnLine(line, above);
    above.splice(card.parentId === null ? 0 : above.findIndex(({ id }) => id === card.parentId) + 1);
    above.push(card);
    cards.push(card);
  }
  return cards;
}

function planned(changes: Record<number, Partial<Card>> = {}): Card[] {
  return cardsShownIn(SHOWN_TREE).map((card) => ({ ...card, ...changes[card.number] }));
}

const without = (cards: Card[], number: number) => cards.filter((card) => card.number !== number);
const check = (cards: Card[]) => checkTree(cards, cards[0]);
const ticketsIn = (names: string[]) => names.map((name) => name.split(':')[0]);
const IN_ORDER = ['KAN-2', 'KAN-4', 'KAN-6', 'KAN-7', 'KAN-8', 'KAN-9', 'KAN-10'];

test('the tree that the command shows has no problem, and is built in that order', () => {
  const { problems, order, neverStart } = check(planned());
  assert.deepEqual(problems, []);
  assert.deepEqual(neverStart, []);
  assert.deepEqual(ticketsIn(order), IN_ORDER);
  assert.equal(order[0], 'KAN-2: Say how to start and try the app');
});

describe('a mistake with the QA cards is named on its card, with what puts it right', () => {
  test('no last QA card', () => {
    const { problems } = check(without(planned(), 10));
    assert.equal(problems.length, 1);
    assert.equal(problems[0].card, 'KAN-1: Short links');
    assert.match(problems[0].happened, /no last QA card/);
    assert.match(problems[0].putRight[0], /directly under this Initiative/);
  });

  test('the card to make goes in Backlog before the go, though the words for a running project say Ready', () => {
    const { problems } = check(without(planned(), 10));
    assert.match(problems[0].putRight[0], /in Ready/);
    assert.match(toldAbout('problems'), /in Backlog/);
  });

  test('an Epic of two tickets without one, and so no tests in the whole project', () => {
    const { problems } = check(without(planned(), 8));
    assert.deepEqual(
      problems.map(({ card }) => card),
      ['KAN-1: Short links', 'KAN-10: QA: e2e test of the whole project'],
    );
    assert.match(problems[0].happened, /^The Epic KAN-5: Links has more than one ticket and no QA card/);
    assert.match(problems[0].putRight[0], /under KAN-5: Links/);
    assert.match(problems[1].happened, /has no "## Journeys" section/);
  });

  test('the last one waits for nothing', () => {
    const { problems } = check(planned({ 10: { blockedBy: [] } }));
    assert.equal(problems.length, 1);
    assert.equal(problems[0].card, 'KAN-10: QA: e2e test of the whole project');
    assert.deepEqual(problems[0].putRight, [
      'Link these cards to this one as blockers: KAN-2: Say how to start and try the app, KAN-3: Foundations, ' +
        'KAN-5: Links, KAN-9: Record the architecture',
    ]);
  });
});

describe('cards that would wait for ever are named', () => {
  const waitForEachOther: [string, Record<number, Partial<Card>>][] = [
    ['a card that blocks its own Epic', { 5: { blockedBy: ['id-6'] } }],
    ["a ticket that waits for its Epic's QA card", { 6: { blockedBy: ['id-8'] } }],
  ];
  for (const [what, changes] of waitForEachOther) {
    test(what, () => {
      const { problems, order, neverStart } = check(planned(changes));
      assert.deepEqual(problems, []);
      assert.deepEqual(ticketsIn(order), ['KAN-2', 'KAN-4']);
      assert.deepEqual(ticketsIn(neverStart), ['KAN-9', 'KAN-10', 'KAN-6', 'KAN-7', 'KAN-8']);
    });
  }
});

describe('what else holds cards up is named, and the command tells of that cause', () => {
  const noType = { type: null, blockedBy: [], id: 'id-20', number: 20, ticket: 'KAN-20' };
  const besideQaCard = planned()
    .map((card) => ({ ...card, ...noType }))
    .filter(({ title }) => title === 'Add a link');
  const causes: [string, Card[], string[], RegExp][] = [
    ['Paused on the Initiative', planned({ 1: { labels: ['Paused'] } }), IN_ORDER, /`Paused`/],
    ['Paused on a ticket', planned({ 7: { labels: ['Paused'] } }), ['KAN-7', 'KAN-8', 'KAN-9', 'KAN-10'], /`Paused`/],
    ['a card without a type', [...planned(), ...besideQaCard], ['KAN-8', 'KAN-9', 'KAN-10'], /without a type/],
    ['a ticket in Grilling', planned({ 7: { column: 'Grilling' } }), ['KAN-7', 'KAN-8', 'KAN-9', 'KAN-10'], /Grilling/],
    [
      'a ticket in In Review',
      planned({ 7: { column: 'In Review' } }),
      ['KAN-7', 'KAN-8', 'KAN-9', 'KAN-10'],
      /In Review/,
    ],
  ];
  for (const [what, cards, held, told] of causes) {
    test(what, () => {
      const { problems, neverStart } = check(cards);
      assert.deepEqual(problems, []);
      assert.deepEqual(ticketsIn(neverStart).sort(), [...held].sort());
      assert.match(toldAbout('neverStart'), told);
    });
  }
});

test('a Docker Story that blocks the gates Story, both before every Epic, is built first', () => {
  const [initiative, ...cards] = planned({
    3: { blockedBy: ['id-2', 'id-20', 'id-21'] },
    5: { blockedBy: ['id-2', 'id-3', 'id-20', 'id-21'] },
    9: { blockedBy: ['id-2', 'id-3', 'id-5', 'id-20', 'id-21'] },
    10: { blockedBy: ['id-2', 'id-3', 'id-5', 'id-9', 'id-20', 'id-21'] },
  });
  const story = { ...cards[0], type: 'story', labels: [] };
  const gates = { ...story, id: 'id-20', number: 20, position: 20, ticket: 'KAN-20', blockedBy: ['id-2', 'id-21'] };
  const docker = { ...story, id: 'id-21', number: 21, position: 21, ticket: 'KAN-21', blockedBy: ['id-2'] };
  const { problems, order, neverStart } = checkTree([initiative, ...cards, gates, docker], initiative);
  assert.deepEqual(problems, []);
  assert.deepEqual(neverStart, []);
  assert.deepEqual(ticketsIn(order), ['KAN-2', 'KAN-21', 'KAN-20', ...IN_ORDER.slice(1)]);
});

describe('what a card says is read as it will be when its turn comes', () => {
  test('a ticket without criteria', () => {
    const { problems } = check(planned({ 7: { description: 'Opens a link.' } }));
    assert.deepEqual(problems, [
      {
        card: 'KAN-7: Open a link',
        happened: 'the card has no "## Acceptance criteria" section',
        putRight: ['Put that right on the card'],
      },
    ]);
  });

  test('a Story with the label docs-only', () => {
    const { problems } = check(planned({ 6: { labels: ['docs-only'] } }));
    assert.deepEqual(
      problems.map(({ card }) => card),
      ['KAN-6: Add a link'],
    );
    assert.match(problems[0].happened, /two labels that don't go together/);
  });

  test('an Initiative that does not say what the user gets', () => {
    const { problems } = check(planned({ 1: { description: 'Make short links.' } }));
    assert.deepEqual(problems, [
      {
        card: 'KAN-1: Short links',
        happened: 'The Initiative has no "## What you get" section.',
        putRight: ['Add it, with one line for each thing that the user gets'],
      },
    ]);
  });

  test('a Spike needs no criteria', () => {
    const { problems, order } = check(planned({ 7: { type: 'spike', description: 'Which database?' } }));
    assert.deepEqual(problems, []);
    assert.deepEqual(ticketsIn(order), IN_ORDER);
  });
});

test("a card of the user's outside the project holds nothing up here, and temper's own is built first", () => {
  const outside = { parentId: null, blockedBy: [], column: 'Backlog', labels: [] };
  const [initiative, ...cards] = planned({ 6: { blockedBy: ['id-20', 'id-21'] } });
  const usersCard = { ...cards[0], ...outside, id: 'id-20', number: 20, ticket: 'KAN-20', type: null };
  const chore = { ...cards[0], ...outside, id: 'id-21', number: 21, position: 21, ticket: 'KAN-21', type: 'chore' };
  const { problems, order, neverStart } = checkTree([initiative, ...cards, usersCard, chore], initiative);
  assert.deepEqual(problems, []);
  assert.deepEqual(neverStart, []);
  assert.deepEqual(ticketsIn(order), ['KAN-2', 'KAN-4', 'KAN-21', 'KAN-6', 'KAN-7', 'KAN-8', 'KAN-9', 'KAN-10']);
});

test('the cards that are looked at stay as they are', () => {
  const cards = planned();
  check(cards);
  assert.deepEqual(cards, planned());
});
