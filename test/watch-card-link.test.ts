import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardLink } from '../lib/watch/card-link.ts';

const BOARD = { url: 'https://kaneo.test', workspaceId: 'w1', projectId: 'p1' };
const CARD = { id: 'c1', ticket: 'KAN-12', title: 'The export comes out empty' };
const ADDRESS = 'https://kaneo.test/dashboard/workspace/w1/project/p1/task/c1';

test('a card is shown as its number and title, with a link to it on the board', () => {
  assert.equal(cardLink(CARD, BOARD), `[KAN-12: The export comes out empty](${ADDRESS})`);
});

test('markup and line breaks in a title do not break the link', () => {
  const title = 'Quote a[0]\n](https://elsewhere.test) `now`';
  assert.equal(
    cardLink({ ...CARD, title }, BOARD),
    `[KAN-12: Quote a\\[0\\] \\](https://elsewhere.test) \\\`now\\\`](${ADDRESS})`,
  );
});

for (const [what, board] of [
  ['workspace', { ...BOARD, workspaceId: '' }],
  ['address of the board', { ...BOARD, url: '' }],
] as const) {
  test(`without the ${what} there is the number and the title alone`, () => {
    assert.equal(cardLink(CARD, board), 'KAN-12: The export comes out empty');
  });
}

test('a very long title is cut, and never through a character', () => {
  const title = '📦'.repeat(500);
  assert.equal(cardLink({ ...CARD, title }, BOARD), `[KAN-12: ${'📦'.repeat(200)}…](${ADDRESS})`);
});
