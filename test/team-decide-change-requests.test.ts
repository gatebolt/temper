import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCS_ONLY } from '../lib/team/core/decisions/pipeline.ts';
import type { ActionOf, CardFacts, ChangeRequest, Counters, Event } from '../lib/team/core/decisions/types.ts';
import { BIG_CARD_CRITERIA, COUNTERS, done, PLANNED, TASK_3, TESTED } from './helpers/team-cards.ts';
import { answered, assertBlocks, kinds, MOVED_TO_READY, PARKED } from './helpers/team-decision.ts';
import {
  asks,
  change,
  crash,
  finish,
  getsStuck,
  openScene,
  play,
  readBy,
  reports,
  workerIn,
  writes,
  type Scene,
} from './helpers/team-scene.ts';

const RENAME: ChangeRequest = { id: 'r1', text: 'rename "Export" to "Download"' };
const SORT: ChangeRequest = { id: 'r2', text: 'sort the columns' };
const CHANGES: Event = { kind: 'changes-requested', requests: [RENAME, SORT] };
const CHANGE_LINES = [`- ${RENAME.text}`, `- ${SORT.text}`];
const CHECKED = [...TESTED, done('check', 'card', 1)];
const REVIEWED: Counters = { ...COUNTERS, taskStarts: [] };
const DOCS_CHORE: Partial<CardFacts> = {
  type: 'chore',
  labels: [DOCS_ONLY],
  handoffs: [done('tech-writer', 'card', 1), done('check', 'card', 1)],
};
const TWO_PIECES = ['3 points — Import — C3', '5 points — Merge — C4'];

const AFTER_LANDING_DECISION: Counters = {
  ...REVIEWED,
  landingFailures: 2,
  loopDecisions: [{ loop: 'landing', answer: { from: 'tech-lead', questions: ['CI?'], answer: 'pin it' } }],
};

const engineerAtWork = (): Scene => openScene({ handoffs: CHECKED }, REVIEWED, CHANGES);
const techWriterAtWork = (plan: CardFacts['plan']): Scene =>
  play(openScene({ ...DOCS_CHORE, plan }, REVIEWED, CHANGES), MOVED_TO_READY);

function splitIn({ last }: Scene): ActionOf<'split'> | undefined {
  return last.actions.find((action) => action.kind === 'split');
}

function changesReadIn(scene: Scene): string[] {
  return readBy(scene).filter((line) => CHANGE_LINES.includes(line));
}

function assertOpenAgain({ last }: Scene): void {
  assert.deepEqual(last.counters.handledChangeRequests, []);
  const sentAgain = openScene({ handoffs: CHECKED }, { ...last.counters, running: null }, CHANGES);
  assert.equal(workerIn(sentAgain), 'engineer card r1');
  assert.deepEqual(changesReadIn(sentAgain), CHANGE_LINES);
}

test('change requests are open again when their Tech writer is dropped with the docs-only label', () => {
  const blocked = crash(crash(techWriterAtWork(null)));
  assert.deepEqual(blocked.last.counters.handledChangeRequests, ['r1', 'r2']);
  const again = play(change(blocked, { labels: [] }), MOVED_TO_READY);
  assert.equal(workerIn(again), 'architect card r1');
  assertOpenAgain(again);
});

test('change requests are open again when their Tech writer gives way to the fix of a fault', () => {
  const investigating = finish(techWriterAtWork([TASK_3]), getsStuck);
  const fixing = finish(change(investigating, { labels: [] }), reports('B', 'the port is never read'));
  assert.equal(workerIn(fixing), 'engineer card r1');
  assertOpenAgain(fixing);
});

test('change requests whose Engineer is dropped by a split go with the split, with their text', () => {
  const asked = finish(engineerAtWork(), asks('tech-lead', 'Is it all one card?'));
  const bigger = change(asked, { criteria: BIG_CARD_CRITERIA });
  const split = finish(bigger, writes({ points: '8', split: TWO_PIECES, answer: 'no, two' }));
  assert.deepEqual(splitIn(split)?.changeRequests, [RENAME, SORT]);
  assert.deepEqual(split.last.counters.handledChangeRequests, []);
});

test('change requests whose round is finished do not go with a later split', () => {
  const reviewing = finish(engineerAtWork(), writes());
  const asked = finish(change(reviewing, { criteria: BIG_CARD_CRITERIA }), asks('tech-lead', 'Is it all one card?'));
  const split = finish(asked, writes({ points: '8', split: TWO_PIECES, answer: 'no, two' }));
  assert.deepEqual(splitIn(split)?.changeRequests, []);
  assert.deepEqual(split.last.counters.handledChangeRequests, ['r1', 'r2']);
});

test('a round of change requests that crashes is tried again with them, and they stay handled', () => {
  const second = crash(engineerAtWork());
  const third = play(crash(second), MOVED_TO_READY);
  for (const scene of [second, third]) {
    assert.equal(workerIn(scene), 'engineer card r1');
    assert.deepEqual(changesReadIn(scene), CHANGE_LINES);
    assert.deepEqual(scene.last.counters.handledChangeRequests, ['r1', 'r2']);
    assert.deepEqual(kinds(play(scene, CHANGES).last), ['wait']);
  }
});

test('a change request that is twice in one event is taken once', () => {
  const requests: [ChangeRequest, ...ChangeRequest[]] = [RENAME, RENAME, SORT];
  const fixing = openScene({ handoffs: CHECKED }, REVIEWED, { kind: 'changes-requested', requests });
  assert.deepEqual(changesReadIn(fixing), CHANGE_LINES);
  assert.deepEqual(fixing.last.counters.handledChangeRequests, ['r1', 'r2']);
});

test('all the work of a card fix is in the review of the first piece, when a task was started after it', () => {
  const asked = finish(engineerAtWork(), asks('tech-lead', 'Is importing in this card?'));
  const plan = [...(asked.facts.plan ?? []), { ...TASK_3, criteria: ['C3', 'C4'] }];
  const planned = change(asked, { criteria: BIG_CARD_CRITERIA, plan });
  const fixing = finish(planned, writes({ ...PLANNED[1].fields, answer: 'yes, as task 3' }));
  const building = finish(change(fixing, { headCommit: 'h2' }), writes());
  assert.equal(workerIn(building), 'engineer 3 r1');
  const askedAgain = finish(change(building, { headCommit: 'h3' }), asks('tech-lead', 'Is it all one card?'));
  const split = finish(askedAgain, writes({ points: '8', split: TWO_PIECES, answer: 'no, two' }));
  assert.equal(splitIn(split)?.reviewFrom, 'head999');
});

test('a round of change requests starts without the decision on an earlier landing', () => {
  const fixing = openScene({ handoffs: CHECKED }, AFTER_LANDING_DECISION, CHANGES);
  const reviewing = finish(fixing, writes());
  for (const scene of [fixing, reviewing]) assert.ok(!readBy(scene).includes('answer: pin it'));
  assert.equal(reviewing.last.counters.landingFailures, 2);
  const waited = openScene({ handoffs: CHECKED }, { ...AFTER_LANDING_DECISION, onHold: true }, CHANGES);
  assert.deepEqual(waited.last.counters.loopDecisions, AFTER_LANDING_DECISION.loopDecisions);
});

test('change requests on a docs-only Chore start without the decision on an earlier landing', () => {
  const asked = openScene({ ...DOCS_CHORE, plan: null }, AFTER_LANDING_DECISION, CHANGES);
  const writing = play(asked, MOVED_TO_READY);
  assert.equal(workerIn(writing), 'tech-writer card r2');
  assert.deepEqual(changesReadIn(writing), CHANGE_LINES);
  assert.ok(!readBy(writing).includes('answer: pin it'));
});

test('an answer during a round of change requests is not kept as the decision on an earlier landing', () => {
  const conflict: Event = { kind: 'conflict', files: ['a.ts'] };
  const asked = openScene({ handoffs: CHECKED }, { ...REVIEWED, landingFailures: 2 }, conflict);
  assertBlocks(asked.last, /^You need to decide, because the card failed to land again/m);
  const merging = finish(finish(play(asked, MOVED_TO_READY), writes()), writes());
  assert.equal(kinds(merging.last).at(-1), 'merge-base');
  const parked = play(play(merging, CHANGES), PARKED);
  assert.deepEqual(play(parked, answered('sort by name')).last.counters.loopDecisions, []);
});
