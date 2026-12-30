import assert from 'node:assert/strict';
import { test } from 'node:test';
import { builderIn, builtAs, builtAsIn, eventsAtStart, routeIn } from '../lib/team/core/decisions/built-as.ts';
import type { CardEvent } from '../lib/team/core/decisions/history.ts';
import { A_BUG, DOCS_ONLY, follow, oneTask } from './helpers/follow-card.ts';

const labelled = (type: string | null, ...labels: string[]) => ({ type, labels });

for (const [what, card, expected] of [
  ['a Story', labelled('story'), { type: 'story', docsOnly: false }],
  ['an Improvement', labelled('improvement'), { type: 'improvement', docsOnly: false }],
  ['a Bug', labelled('bug'), { type: 'bug', docsOnly: false }],
  ['a Chore', labelled('chore'), { type: 'chore', docsOnly: false }],
  ['a Chore with docs-only', labelled('chore', 'type:chore', 'docs-only'), { type: 'chore', docsOnly: true }],
  ['a Chore with the label Docs-Only', labelled('chore', 'Docs-Only'), { type: 'chore', docsOnly: false }],
  ['an Improvement with docs-only', labelled('improvement', 'docs-only'), { type: 'improvement', docsOnly: false }],
  ['a Spike', labelled('spike'), null],
  ['an Epic', labelled('epic'), null],
  ['a card with an unknown type', labelled('task'), null],
  ['a card without a type', labelled(null), null],
] as const) {
  test(`what temper builds from its labels: ${what}`, () => {
    assert.deepEqual(builtAs(card), expected);
  });
}

test('a Story starts with no event, and a Chore with one that says what it is', () => {
  assert.deepEqual(eventsAtStart(labelled('story')), []);
  assert.deepEqual(eventsAtStart(labelled('chore')), [{ kind: 'built-as', type: 'chore', docsOnly: false }]);
});

test('a card without the event is built as a Story', () => {
  assert.deepEqual(builtAsIn(follow(oneTask).events), { type: 'story', docsOnly: false });
});

test('the newest of two events wins, though rounds stand between them', () => {
  const docsOnly: CardEvent = { kind: 'built-as', type: 'chore', docsOnly: true };
  const withCode: CardEvent = { kind: 'built-as', type: 'chore', docsOnly: false };
  const rounds = follow(oneTask).events.slice(0, 2);
  assert.deepEqual(builtAsIn([docsOnly, ...rounds]), { type: 'chore', docsOnly: true });
  assert.deepEqual(builtAsIn([docsOnly, ...rounds, withCode, ...rounds]), { type: 'chore', docsOnly: false });
});

test('a Bug and a docs-only Chore take another route than a Story', () => {
  assert.equal(routeIn(eventsAtStart(labelled('chore', 'docs-only'))), 'docs-only');
  assert.equal(routeIn(eventsAtStart(labelled('bug'))), 'bug');
  assert.equal(routeIn(eventsAtStart(labelled('chore'))), 'team');
  assert.equal(routeIn(eventsAtStart(labelled('story'))), 'team');
});

test('the newest of two events says which route the card takes', () => {
  const withCode: CardEvent = { ...DOCS_ONLY, docsOnly: false };
  assert.equal(routeIn([withCode, DOCS_ONLY]), 'docs-only');
  assert.equal(routeIn([DOCS_ONLY, withCode]), 'team');
});

test('the Tech writer builds a docs-only Chore, and the Engineer every other card', () => {
  assert.equal(builderIn([DOCS_ONLY]), 'tech-writer');
  assert.equal(builderIn([A_BUG]), 'engineer');
  assert.equal(builderIn([]), 'engineer');
});
