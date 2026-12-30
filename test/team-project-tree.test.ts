import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Card } from '../lib/board.ts';
import { JOURNEYS_EXAMPLE } from '../lib/team/core/project/journeys.ts';
import { epicRollUp, firstStarted } from '../lib/team/core/project/roll-up.ts';
import { questionAbout } from '../lib/team/core/project/tree-questions.ts';
import { isProjectOver, lacksQaCard, qaCardOf, treeProblems, type Mistake } from '../lib/team/core/project/tree.ts';
import { needsYouText, type Choice } from '../lib/team/core/ticket/needs-you.ts';

function card(number: number, type: string | null, over: Partial<Card> = {}): Card {
  return {
    id: `id-${number}`,
    number,
    ticket: `KAN-${number}`,
    title: `Card ${number}`,
    description: '',
    column: 'Ready',
    position: number,
    labels: [],
    type,
    blockedBy: [],
    parentId: null,
    assigneeId: null,
    ...over,
  };
}

const testsOf = (...tickets: string[]) => JOURNEYS_EXAMPLE.replace(/^Cards: .*$/m, `Cards: ${tickets.join(', ')}`);

// KAN-1 is the Initiative, KAN-2 its Epic with the tickets 3 and 4 and the QA card 5, and KAN-6 the last QA card.
function project(changes: Record<number, Partial<Card>> = {}): Card[] {
  const underEpic = { parentId: 'id-2' };
  return [
    card(1, 'initiative', { column: 'In Progress' }),
    card(2, 'epic', { parentId: 'id-1' }),
    card(3, 'story', underEpic),
    card(4, 'story', underEpic),
    card(5, 'qa', { ...underEpic, blockedBy: ['id-3', 'id-4'], description: testsOf('KAN-3', 'KAN-4') }),
    card(6, 'qa', { parentId: 'id-1', blockedBy: ['id-2'] }),
  ].map((one) => ({ ...one, ...changes[one.number] }));
}

const without = (cards: Card[], ...numbers: number[]) => cards.filter(({ number }) => !numbers.includes(number));
const problem = (cardId: string, holdsId: string, ...mistakes: Mistake[]) => ({ cardId, holdsId, mistakes });
const NO_SECTION: Mistake = { kind: 'wrong-tests', why: 'the card has no "## Journeys" section' };
const TICKETS_DONE = { 3: { column: 'Done' }, 4: { column: 'Done' } };
const ALL_DONE = { ...TICKETS_DONE, 5: { column: 'Done' } };
const NO_LAST = problem('id-1', 'id-1', { kind: 'no-last-qa-card' });

test('a project with all its QA cards, links and tests has no problem', () => {
  assert.deepEqual(treeProblems(project()), []);
});

test('an Epic with two tickets and no QA card holds up the project, and the Initiative says which Epic', () => {
  const cards = without(project({ 6: { description: testsOf('KAN-3') } }), 5);
  assert.deepEqual(treeProblems(cards), [problem('id-1', 'id-1', { kind: 'no-qa-card', epicId: 'id-2' })]);
});

test('an Epic with one ticket needs no QA card', () => {
  const cards = without(project({ 6: { description: testsOf('KAN-3') } }), 4, 5);
  assert.deepEqual(treeProblems(cards), []);
});

test('no last QA card: the project waits', () => {
  assert.deepEqual(treeProblems(without(project(), 6)), [NO_LAST]);
});

test('a project of one ticket needs a last QA card too', () => {
  const cards = [card(1, 'initiative', { column: 'In Progress' }), card(3, 'story', { parentId: 'id-1' })];
  assert.deepEqual(treeProblems(cards), [NO_LAST]);
});

test("a mistake in one Epic's tests holds up that Epic only, and the question is on its QA card", () => {
  assert.deepEqual(treeProblems(project({ 5: { description: '' } })), [problem('id-5', 'id-2', NO_SECTION)]);
});

test("a QA card without the links to its Epic's tickets names the tickets", () => {
  assert.deepEqual(treeProblems(project({ 5: { blockedBy: ['id-3'] } })), [
    problem('id-5', 'id-2', { kind: 'not-linked', cardIds: ['id-4'] }),
  ]);
});

test('an Epic in an Epic is refused', () => {
  const cards = [
    ...project(),
    card(7, 'epic', { parentId: 'id-2' }),
    card(8, 'story', { parentId: 'id-7' }),
    card(9, 'story', { parentId: 'id-7' }),
  ];
  assert.deepEqual(treeProblems(cards), [problem('id-7', 'id-7', { kind: 'epic-in-epic' })]);
});

test('a test that names a card outside the Epic is refused by that number', () => {
  const cards = [...project({ 5: { description: testsOf('KAN-3', 'KAN-99', 'KAN-6') } }), card(99, 'story')];
  assert.deepEqual(treeProblems(cards), [
    problem('id-5', 'id-2', { kind: 'names-from-elsewhere', names: ['KAN-99', 'KAN-6'] }),
  ]);
});

test('the problems stay the same once the card that is asked on is in Blocked', () => {
  const noLast = without(project({ 1: { column: 'Blocked' } }), 6);
  assert.deepEqual(treeProblems(noLast), [NO_LAST]);
  const wrongTests = project({ 5: { column: 'Blocked', description: '' } });
  assert.deepEqual(treeProblems(wrongTests), [problem('id-5', 'id-2', NO_SECTION)]);
});

for (const column of ['Grilling', 'Backlog', 'Done']) {
  test(`an Initiative in ${column} has no problems`, () => {
    assert.deepEqual(treeProblems(without(project({ 1: { column }, 5: { description: '' } }), 6)), []);
  });
}

test('a project with nothing left to build has no problems, and one with a QA card left to run has', () => {
  const allDone = { 3: { column: 'Done' }, 4: { column: 'In Review' } };
  assert.deepEqual(treeProblems(without(project(allDone), 5, 6)), []);
  assert.deepEqual(treeProblems(without(project(allDone), 6)), [NO_LAST]);
});

describe('a project that temper designed, with nothing left to build', () => {
  const LAST_DONE = { ...ALL_DONE, 2: { column: 'Done' }, 6: { column: 'Done' } };
  const DESIGNED = { 1: { column: 'In Progress', labels: ['designed'] } };

  test('is asked about when its last QA card is gone, as it would never end', () => {
    assert.deepEqual(treeProblems(without(project({ ...LAST_DONE, ...DESIGNED }), 6)), [NO_LAST]);
    assert.deepEqual(treeProblems(without(project(LAST_DONE), 6)), []);
  });

  test('is asked about when it has two last QA cards', () => {
    const cards = [...project({ ...LAST_DONE, ...DESIGNED }), card(7, 'qa', { parentId: 'id-1', column: 'Done' })];
    const mistake: Mistake = { kind: 'several-qa-cards', parentId: 'id-1', cardIds: ['id-6', 'id-7'] };
    assert.deepEqual(treeProblems(cards), [problem('id-1', 'id-1', mistake)]);
  });

  const EPIC_OPEN = { ...LAST_DONE, ...DESIGNED, 2: { column: 'In Progress' } };

  for (const column of ['Ready', 'Blocked']) {
    test(`is asked about on an Epic without cards in ${column}, as that is never Done`, () => {
      const cards = [...project({ ...LAST_DONE, ...DESIGNED }), card(7, 'epic', { parentId: 'id-1', column })];
      assert.deepEqual(treeProblems(cards), [problem('id-7', 'id-7', { kind: 'empty-epic' })]);
    });
  }

  test('is asked about when an Epic with two tickets has no QA card', () => {
    const mistake: Mistake = { kind: 'no-qa-card', epicId: 'id-2' };
    assert.deepEqual(treeProblems(without(project(EPIC_OPEN), 5)), [problem('id-1', 'id-1', mistake)]);
    assert.deepEqual(treeProblems(without(project({ ...EPIC_OPEN, 1: { column: 'In Progress' } }), 5)), []);
  });

  test('has no problem with an Epic that goes to Done by itself', () => {
    assert.deepEqual(treeProblems(project(EPIC_OPEN)), []);
  });

  test('has no problem with its one last QA card, or without any ticket', () => {
    assert.deepEqual(treeProblems(project({ ...LAST_DONE, ...DESIGNED })), []);
    assert.deepEqual(treeProblems([card(1, 'initiative', DESIGNED[1])]), []);
  });
});

describe('a project is over', () => {
  const EVERY_CARD_DONE = { ...ALL_DONE, 2: { column: 'Done' }, 6: { column: 'Done' } };
  const isOver = (cards: Card[]) => isProjectOver(cards[0], cards);

  test('once every card below it is Done', () => {
    assert.equal(isOver(project(EVERY_CARD_DONE)), true);
  });

  for (const [what, cards] of [
    ['a ticket is Blocked', project({ ...EVERY_CARD_DONE, 4: { column: 'Blocked' } })],
    ['an Epic is not Done', project({ ...EVERY_CARD_DONE, 2: { column: 'In Progress' } })],
    ['the last QA card is not Done', project({ ...EVERY_CARD_DONE, 6: { column: 'Ready' } })],
    ['the last QA card is gone', without(project(EVERY_CARD_DONE), 6)],
    ['a card without a type is not Done', [...project(EVERY_CARD_DONE), card(7, null, { parentId: 'id-1' })]],
    ['there are two last QA cards', [...project(EVERY_CARD_DONE), card(7, 'qa', { parentId: 'id-1', column: 'Done' })]],
  ] as const) {
    test(`not while ${what}`, () => {
      assert.equal(isOver([...cards]), false);
    });
  }
});

test('an Epic or a QA card that is Done is not checked', () => {
  assert.deepEqual(treeProblems(without(project({ 2: { column: 'Done' } }), 5)), [problem('id-6', 'id-6', NO_SECTION)]);
  assert.deepEqual(treeProblems(project({ 5: { column: 'Done', description: '' } })), []);
});

test('a deleted ticket that the tests still name counts only until the Epic has started', () => {
  const named = problem('id-5', 'id-2', { kind: 'names-from-elsewhere', names: ['KAN-4'] });
  assert.deepEqual(treeProblems(without(project(), 4)), [named]);
  assert.deepEqual(treeProblems(without(project({ 3: { column: 'In Progress' } }), 4)), []);
});

test('a new ticket without a link is no problem once the Epic has started', () => {
  const newTicket = card(7, 'story', { parentId: 'id-2' });
  assert.deepEqual(treeProblems([...project({ 3: { column: 'Done' } }), newTicket]), []);
});

test('the tests of an Epic that has started must still be readable', () => {
  const cards = project({ 3: { column: 'Done' }, 5: { description: '' } });
  assert.deepEqual(treeProblems(cards), [problem('id-5', 'id-2', NO_SECTION)]);
});

test('the last QA card needs tests of its own only when no Epic has a QA card, and holds only itself', () => {
  assert.deepEqual(treeProblems(without(project(), 4, 5)), [problem('id-6', 'id-6', NO_SECTION)]);
});

test('tests on the last QA card are read when it has them', () => {
  const noTest = { kind: 'wrong-tests', why: 'the "## Journeys" section has no "### J1: <title>" line' } as const;
  assert.deepEqual(treeProblems(project({ 6: { description: '## Journeys' } })), [problem('id-6', 'id-6', noTest)]);
  assert.deepEqual(treeProblems(project({ 6: { description: testsOf('KAN-3', 'KAN-4') } })), []);
});

test('the last QA card waits for each Epic and each ticket directly under the Initiative', () => {
  const alone = card(7, 'chore', { parentId: 'id-1' });
  const missing = problem('id-6', 'id-6', { kind: 'not-linked', cardIds: ['id-2', 'id-7'] });
  assert.deepEqual(treeProblems([...project({ 6: { blockedBy: [] } }), alone]), [missing]);
  assert.deepEqual(treeProblems([...project({ 3: { column: 'Done' }, 6: { blockedBy: [] } }), alone]), []);
});

test('an Epic without an Initiative is refused, and one whose Initiative is not in go yet is not', () => {
  const [, epic, ...others] = without(project(), 6);
  const lost = problem('id-2', 'id-2', { kind: 'epic-without-initiative' });
  assert.deepEqual(treeProblems([{ ...epic, parentId: null }, ...others]), [lost]);
  assert.deepEqual(treeProblems([card(1, 'story'), epic, ...others]), [lost]);
  assert.deepEqual(treeProblems([card(1, 'initiative', { column: 'Backlog' }), epic, ...others]), []);
});

test('an Epic without an Initiative that has nothing left to build is not asked about', () => {
  assert.deepEqual(treeProblems(without(project(ALL_DONE), 1, 6)), []);
});

test('a last QA card that is Done is not checked', () => {
  assert.deepEqual(treeProblems(project({ 6: { column: 'Done', description: '## Journeys', blockedBy: [] } })), []);
});

test('a wrong name in the second test is found too', () => {
  const second = testsOf('KAN-99').replace('## Journeys\n', '').replace('### J1:', '### J2:');
  const cards = project({ 5: { description: `${testsOf('KAN-3', 'KAN-4')}\n${second}` } });
  assert.deepEqual(treeProblems(cards), [problem('id-5', 'id-2', { kind: 'names-from-elsewhere', names: ['KAN-99'] })]);
});

test('an Epic without cards is a problem of that Epic', () => {
  const cards = [...project(), card(7, 'epic', { parentId: 'id-1' })];
  const linked = cards.map((one) => (one.number === 6 ? { ...one, blockedBy: ['id-2', 'id-7'] } : one));
  assert.deepEqual(treeProblems(linked), [problem('id-7', 'id-7', { kind: 'empty-epic' })]);
});

test('two QA cards under one parent are a problem of the Initiative', () => {
  const cards = [...project(), card(7, 'qa', { parentId: 'id-2' }), card(8, 'qa', { parentId: 'id-1' })];
  assert.deepEqual(treeProblems(cards), [
    problem(
      'id-1',
      'id-1',
      { kind: 'several-qa-cards', parentId: 'id-2', cardIds: ['id-5', 'id-7'] },
      { kind: 'several-qa-cards', parentId: 'id-1', cardIds: ['id-6', 'id-8'] },
    ),
  ]);
});

test('two mistakes on one card are one problem', () => {
  assert.deepEqual(treeProblems(project({ 5: { description: '', blockedBy: ['id-4'] } })), [
    problem('id-5', 'id-2', NO_SECTION, { kind: 'not-linked', cardIds: ['id-3'] }),
  ]);
});

test('Epics that form a circle are refused', () => {
  const cards = [card(1, 'epic', { parentId: 'id-2' }), card(2, 'epic', { parentId: 'id-1' })];
  const inCircle = card(3, 'story', { parentId: 'id-1' });
  assert.deepEqual(
    treeProblems([...cards, inCircle]).map(({ cardId, mistakes }) => [cardId, mistakes[0].kind]),
    [
      ['id-1', 'epic-in-epic'],
      ['id-2', 'epic-in-epic'],
    ],
  );
});

test('the QA card of a parent is the only one directly under it', () => {
  const cards = project();
  assert.equal(qaCardOf(cards[1], cards)?.id, 'id-5');
  assert.equal(qaCardOf(cards[0], cards)?.id, 'id-6');
  assert.equal(qaCardOf(cards[1], without(cards, 5)), null);
  assert.equal(qaCardOf(cards[1], [...cards, card(7, 'qa', { parentId: 'id-2' })]), null);
});

test('only an Epic of an Initiative with more than one ticket lacks a QA card', () => {
  const lacks = (cards: Card[]) =>
    lacksQaCard(
      cards.find(({ type }) => type === 'epic')!,
      cards,
    );
  assert.equal(lacks(without(project(), 5)), true);
  assert.equal(lacks(project()), false);
  assert.equal(lacks(without(project(), 4, 5)), false);
  assert.equal(lacks(without(project(), 1, 5)), false);
});

const rollUpOf = (cards: Card[]) =>
  epicRollUp(
    cards.find(({ type }) => type === 'epic')!,
    cards,
  );

test('an Epic is Done when all its cards are, its QA card included', () => {
  for (const column of ['Backlog', 'Ready', 'In Progress', 'Testing']) {
    assert.equal(rollUpOf(project({ ...ALL_DONE, 2: { column } })), 'Done', column);
  }
  assert.equal(rollUpOf(project({ ...TICKETS_DONE, 2: { column: 'In Progress' } })), null);
  assert.equal(rollUpOf(without(project({ 3: { column: 'Done' } }), 4, 5)), 'Done');
});

test('an Epic that lacks its QA card is not Done', () => {
  assert.equal(rollUpOf(without(project({ ...TICKETS_DONE, 2: { column: 'In Progress' } }), 5)), null);
  assert.equal(rollUpOf(without(project({ ...TICKETS_DONE, 2: { column: 'Testing' } }), 5)), 'In Progress');
});

test('an Epic goes to In Progress with its first card, but not for a QA card in Blocked', () => {
  assert.equal(rollUpOf(project({ 3: { column: 'In Progress' } })), 'In Progress');
  assert.equal(rollUpOf(project({ 3: { column: 'Blocked' } })), 'In Progress');
  assert.equal(rollUpOf(project({ 5: { column: 'Blocked' } })), null);
  assert.equal(firstStarted(project({ 4: { column: 'Done' }, 5: { column: 'Blocked' } }).slice(2, 5))?.id, 'id-4');
});

test('an Epic without cards, and one that is Done, Blocked or in Grilling, stays where it is', () => {
  assert.equal(rollUpOf(without(project(), 3, 4, 5)), null);
  for (const column of ['Done', 'Blocked', 'Grilling']) {
    assert.equal(rollUpOf(project({ ...ALL_DONE, 2: { column } })), null, column);
  }
});

const linkTo = ({ ticket, title }: Card) => `[${ticket}: ${title}]`;
const GOES_ON = 'temper goes on with this project by itself.';
const EXAMPLE = `A test looks like this:\n\`\`\`text\n${JOURNEYS_EXAMPLE}\n\`\`\``;
const putRight = (...steps: [string, ...string[]]): Choice => ({ want: 'Put it right', steps, then: GOES_ON });
const LATER: Choice = {
  want: 'Leave the project for later',
  steps: ['Move this card to Backlog'],
  then: 'temper builds nothing in this project until you move this card to Ready.',
};
const WITHOUT_EPIC: Choice = {
  want: 'Go on without this Epic',
  steps: ['Move this card to Done'],
  then: 'temper goes on with the rest of the project.',
};
const ONE_BY_ONE: Choice = {
  want: 'Build its cards one by one',
  steps: ['Take the cards out of this Epic'],
  then: 'temper builds each card on its own, with its own pull request.',
};
const NO_LAST_HAPPENED = 'This project has no last QA card, which tests the whole app once all Epics are Done.';
const NO_LAST_STEP =
  'Make a card in Ready with the label `type:qa` directly under this Initiative, and link each Epic, and each ticket ' +
  'directly under the Initiative, to it as a blocker. It needs tests of its own only when no Epic has a QA card';

function questionOn(cards: Card[]) {
  const [first, ...others] = treeProblems(cards);
  assert.deepEqual(others, []);
  return questionAbout(first, cards, linkTo);
}

test('a project with thirty mistakes names ten of them, says how many more there are, and keeps both choices', () => {
  const epics = Array.from({ length: 30 }, (_, at) => card(100 + at, 'epic', { parentId: 'id-1' }));
  const tickets = epics.flatMap((epic) =>
    [100, 200].map((more) => card(epic.number + more, 'story', { parentId: epic.id })),
  );
  const last = card(6, 'qa', {
    parentId: 'id-1',
    blockedBy: epics.map(({ id }) => id),
    description: testsOf('KAN-200'),
  });
  const question = questionOn([card(1, 'initiative', { column: 'In Progress' }), ...epics, ...tickets, last]);
  const text = needsYouText(question, { card: 'KAN-1', builtSoFar: question.built ?? '' });
  assert.equal(question.choices[0].steps.length, 11);
  assert.match(question.happened, /And 20 more\.$/);
  assert.match(text, /Then come 20 more, which temper names once these are right/);
  assert.match(text, /\*\*B: Leave the project for later\*\*/);
  assert.ok(text.length < 9_900, `${text.length} characters`);
});

for (const [what, cards, happened, choices, also] of [
  [
    'an Epic without its QA card',
    without(project({ 6: { description: testsOf('KAN-3') } }), 5),
    'The Epic [KAN-2: Card 2] has more than one ticket and no QA card, and temper builds a project only when its ' +
      'Epics are tested.',
    [
      putRight(
        'Make a card in Ready with the label `type:qa` under [KAN-2: Card 2], with its tests under `## Journeys`, and link ' +
          'each ticket of the Epic to it as a blocker',
      ),
      LATER,
    ],
    [EXAMPLE],
  ],
  ['no last QA card', without(project(), 6), NO_LAST_HAPPENED, [putRight(NO_LAST_STEP), LATER], [EXAMPLE]],
  [
    'two QA cards',
    [...project(), card(7, 'qa', { parentId: 'id-2' })],
    '[KAN-2: Card 2] has more than one QA card: [KAN-5: Card 5], [KAN-7: Card 7]. It can have only one.',
    [
      putRight('Put the tests of these cards on one of them, and delete the others: [KAN-5: Card 5], [KAN-7: Card 7]'),
      LATER,
    ],
    [],
  ],
  [
    'tests that cannot be read',
    project({ 5: { description: '' } }),
    'temper cannot read the tests on this QA card:\n```text\nthe card has no "## Journeys" section\n```',
    [putRight('On this card, put right what the lines above name')],
    [EXAMPLE],
  ],
  [
    'a QA card that waits for nothing',
    project({ 5: { blockedBy: [] } }),
    "This QA card doesn't wait for all the cards that it tests.",
    [putRight('Link these cards to this one as blockers: [KAN-3: Card 3], [KAN-4: Card 4]')],
    [],
  ],
  [
    'a test of an Epic that names another card',
    project({ 5: { description: testsOf('KAN-3', 'KAN-99') } }),
    'A test on this card names cards that are not tickets of this Epic: KAN-99.',
    [putRight('Put the right tickets in the `Cards:` lines, in place of KAN-99')],
    [],
  ],
  [
    'a test of the project that names other cards',
    project({ 6: { description: testsOf('KAN-98', 'KAN-99') } }),
    'A test on this card names cards that are not tickets of this project: KAN-98, KAN-99.',
    [putRight('Put the right tickets in the `Cards:` lines, in place of KAN-98, KAN-99')],
    [],
  ],
  [
    'an Epic without cards',
    [...project({ 6: { blockedBy: ['id-2', 'id-7'] } }), card(7, 'epic', { parentId: 'id-1' })],
    'This Epic has no cards, so there is nothing to build in it, and it can never be Done by itself.',
    [putRight('Put a ticket under this Epic'), WITHOUT_EPIC],
    [],
  ],
  [
    'an Epic in an Epic',
    [...project(), card(7, 'epic', { parentId: 'id-2' }), card(8, 'story', { parentId: 'id-7', column: 'Ready' })],
    'This Epic is inside another Epic, and temper builds an Epic only directly under an Initiative.',
    [putRight('Move this Epic out of the other Epic, to directly under the Initiative')],
    [],
  ],
  [
    'an Epic without an Initiative',
    without(project(), 1, 6),
    'This Epic is in no Initiative, and temper builds an Epic only as part of one.',
    [putRight('Put this Epic under an Initiative'), ONE_BY_ONE],
    [],
  ],
] satisfies [string, Card[], string, Choice[], string[]][]) {
  test(`the question about ${what}`, () => {
    const question = questionOn(cards);
    assert.equal(question.happened, happened);
    assert.deepEqual(question.choices, choices);
    assert.deepEqual(question.also, also);
    assert.equal(question.wayOn, 'none');
  });
}

test('a question about two mistakes has a paragraph and a step for each', () => {
  const { happened, choices } = questionOn(without(project(), 5, 6));
  assert.equal(happened.split('\n\n').length, 2);
  assert.ok(happened.endsWith(NO_LAST_HAPPENED));
  assert.equal(choices[0].steps.length, 2);
  assert.equal(choices[0].steps[1], NO_LAST_STEP);
});

test('a question says how many tickets of the project, or of an Epic without one, are Done', () => {
  const loose = card(7, 'chore', { parentId: 'id-1' });
  const inProject = [...without(project({ 3: { column: 'Done' } }), 6), loose];
  assert.equal(questionOn(inProject).built, '1 of 3 tickets of this project are Done.');
  const lostEpic = without(project({ 3: { column: 'Done' } }), 1, 6);
  assert.equal(questionOn(lostEpic).built, '1 of 2 tickets of this Epic are Done.');
});

test('a question with the example goes on the card whole', () => {
  const question = questionOn(without(project(), 5, 6));
  const text = needsYouText(question, { card: 'KAN-1', builtSoFar: question.built ?? '' });
  assert.doesNotMatch(text, /cut to fit/);
  for (const part of [question.happened, EXAMPLE, ...question.choices.flatMap(({ steps }) => steps)]) {
    assert.ok(text.includes(part), part);
  }
});
