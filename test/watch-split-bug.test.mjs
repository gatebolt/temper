import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FINDS_CAUSE } from './helpers/fix-sessions.mjs';
import { TWO_PIECES } from './helpers/split-card-work.mjs';
import { cardOfType, inReview, timesRan } from './helpers/typed-cards.mjs';

const INVESTIGATOR = 'investigator card';

test('a Bug of 8 points is split into sub-tickets that are Bugs, and its cause is looked for once', async () => {
  const t = await cardOfType('bug', { ...TWO_PIECES, [INVESTIGATOR]: FINDS_CAUSE });
  await inReview(t);
  const cards = await t.kan.board.listCards();
  const subTickets = cards.filter(({ id }) => id !== t.tasks.s.id);
  assert.deepEqual(subTickets.map(({ labels }) => labels), [['sub-ticket', 'type:bug'], ['sub-ticket', 'type:bug']]);
  assert.equal(timesRan(t, INVESTIGATOR), 1);
  assert.equal(timesRan(t, 'tech-lead card'), 2);
  assert.deepEqual(t.needsYou('s'), []);
});
