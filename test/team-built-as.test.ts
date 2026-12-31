import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  builderIn,
  builtAs,
  builtAsIn,
  eventsAtStart,
  hasLeftDocsOnly,
  ofThisRoute,
  routeIn,
  routeStartedAt,
} from '../lib/team/core/decisions/built-as.ts';
import type { CardEvent } from '../lib/team/core/decisions/history.ts';
import { A_BUG, DOCS_ONLY, follow, LEFT, oneTask, SECOND_TRY } from './helpers/follow-card.ts';

const labelled = (type: string | null, ...labels: string[]) => ({ type, labels, description: '' });
const ASKED = 'Asked on: pull request 44 (comment-1)';
const ofComment = (type: string | null, description = ASKED) => ({ ...labelled(type, 'docs-only'), description });

for (const [what, card, expected] of [
  ['a Story', labelled('story'), { type: 'story', docsOnly: false }],
  ['an Improvement', labelled('improvement'), { type: 'improvement', docsOnly: false }],
  ['a Bug', labelled('bug'), { type: 'bug', docsOnly: false }],
  ['a Chore', labelled('chore'), { type: 'chore', docsOnly: false }],
  ['a Chore with docs-only', labelled('chore', 'type:chore', 'docs-only'), { type: 'chore', docsOnly: true }],
  ['a Chore with the label Docs-Only', labelled('chore', 'Docs-Only'), { type: 'chore', docsOnly: false }],
  ['an Improvement with docs-only', labelled('improvement', 'docs-only'), { type: 'improvement', docsOnly: false }],
  ['an Initiative', labelled('initiative'), { type: 'project', docsOnly: false }],
  ['a QA card', labelled('qa'), { type: 'e2e', docsOnly: false }],
  ['a card made of a comment', ofComment('improvement'), { type: 'comment', docsOnly: false }],
  ['one with criteria', ofComment('bug', `${ASKED}\n\n## Acceptance criteria\n`), { type: 'bug', docsOnly: false }],
  ['one without a type', ofComment(null), null],
  ['a QA card with the line of such a card', ofComment('qa'), { type: 'e2e', docsOnly: false }],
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

test('only a Bug card that is the second try at a failed test starts with the fix that did not help', () => {
  const madeFor = (attempt: number) => `Found by: KAN-14: Test it (run ${attempt}, J1)\n\nTry: ${attempt} of 2`;
  assert.deepEqual(eventsAtStart({ ...labelled('bug'), description: madeFor(2) }), SECOND_TRY);
  assert.deepEqual(eventsAtStart({ ...labelled('bug'), description: madeFor(1) }), [A_BUG]);
  assert.deepEqual(eventsAtStart({ ...labelled('bug'), description: 'Try: 2 of 2' }), [A_BUG]);
  const docs = { ...labelled('chore', 'docs-only'), description: madeFor(2) };
  assert.deepEqual(eventsAtStart(docs), [DOCS_ONLY]);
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

test('a Bug, a docs-only Chore and an Initiative take another route than a Story', () => {
  assert.equal(routeIn(eventsAtStart(labelled('chore', 'docs-only'))), 'docs-only');
  assert.equal(routeIn(eventsAtStart(labelled('bug'))), 'bug');
  assert.equal(routeIn(eventsAtStart(labelled('initiative'))), 'project-design');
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

const WROTE_DOCS = follow([], {}, [DOCS_ONLY]).events.slice(0, 2);

test('the route starts at the newest event, and before the first step without one', () => {
  assert.equal(routeStartedAt(follow(oneTask).events), -1);
  assert.equal(routeStartedAt(WROTE_DOCS), 0);
  assert.equal(routeStartedAt([...WROTE_DOCS, LEFT, ...WROTE_DOCS.slice(1)]), 2);
});

test('only a card that was docs-only first has left it', () => {
  for (const events of [[], [A_BUG], [LEFT], WROTE_DOCS]) assert.equal(hasLeftDocsOnly(events), false);
  assert.equal(hasLeftDocsOnly([...WROTE_DOCS, LEFT]), true);
});

test('what happened before the label came off is not of this route', () => {
  const events = [...WROTE_DOCS, LEFT];
  assert.equal(ofThisRoute(events, null), null);
  assert.equal(ofThisRoute(events, { at: 1 }), null);
  assert.deepEqual(ofThisRoute(events, { at: 3 }), { at: 3 });
  assert.deepEqual(ofThisRoute(follow(oneTask).events, { at: 0 }), { at: 0 });
});
