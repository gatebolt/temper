import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_CONTEXT, withCompaction, withPrompt, type ContextSize } from '../lib/team/core/context-size.ts';
import type { CardEvent } from '../lib/team/core/decisions/history.ts';
import { newStory, type CardStory } from '../lib/team/core/ticket/story.ts';
import type { PlanTask } from '../lib/team/core/plan.ts';
import { estimatesFor, nearlyFull } from '../lib/team/memory-on-card.ts';
import type { OnTeam, RoleWork } from '../lib/team/role-steps.ts';

const LIMIT = 200_000;
const WARNING = 'The Engineer (task 2) has filled 62% of its memory: 124000 of 200000 tokens';

function warned(
  story: CardStory,
  tokens: number,
  { sessionId = 'one', at = 7, context = NO_CONTEXT as ContextSize } = {},
) {
  const session = { at, worker: 'the Engineer (task 2)', sessionId, limit: LIMIT };
  return { ...story, ...nearlyFull(story, { ...session, context: withPrompt(context, tokens) }) };
}

test('a session is warned of once, at 60% of the limit', () => {
  const under = warned(newStory(0), 119_999);
  assert.deepEqual(under.steps, []);
  const reached = warned(under, 124_000);
  assert.deepEqual(reached.steps, [{ at: 7, text: WARNING, cost: 'none', nearlyFull: 'one' }]);
  assert.equal(warned(reached, 180_000, { at: 9 }).steps, reached.steps);
});

test('the next session of the same role is warned of too', () => {
  const both = warned(warned(newStory(0), 124_000), 124_000, { sessionId: 'two' });
  assert.deepEqual(
    both.steps.map(({ nearlyFull }) => nearlyFull),
    ['one', 'two'],
  );
});

test('a memory that was full already gets no warning', () => {
  assert.deepEqual(warned(newStory(0), 0, { context: withCompaction(NO_CONTEXT, 210_000) }).steps, []);
});

const PLAN: PlanTask[] = [
  { n: 1, name: 'Export', model: 'Sonnet', reason: 'ordinary', files: ['lib/a.ts'], tests: [], criteria: ['C1'] },
];

function estimatesWith(
  fileSizesAt: () => Map<string, number>,
  plan: readonly PlanTask[] | undefined,
  events: readonly CardEvent[] = [],
) {
  const posts: string[] = [];
  const o = { post: (line: string) => posts.push(line), limits: { contextTokens: LIMIT }, secrets: () => [] };
  const work = { o, card: { ticket: 'KAN-1' } } as unknown as RoleWork;
  const notFull = { full: null, compactionsSeen: 0 };
  const team = { progress: { plan: null, events }, worktree: { fileSizesAt }, ...notFull } as unknown as OnTeam;
  return { estimates: estimatesFor(work, team, plan), posts };
}

test('a new plan gets an estimate by the sizes of its files, and any other report gets none', () => {
  const sizes = () => new Map([['lib/a.ts', 12_000]]);
  assert.match(estimatesWith(sizes, PLAN).estimates ?? '', /\n {2}- Task 1: ~48k, 24%$/);
  assert.equal(estimatesWith(sizes, undefined).estimates, null);
});

test('a task that was dropped gets no estimate', () => {
  const second = { ...PLAN[0], n: 2, name: 'Import' };
  const dropped: CardEvent = { kind: 'piece-dropped', ticket: 'KAN-2', tasks: [1], undone: null };
  const { estimates } = estimatesWith(() => new Map([['lib/a.ts', 12_000]]), [...PLAN, second], [dropped]);
  assert.match(estimates ?? '', /- Task 2: /);
  assert.doesNotMatch(estimates ?? '', /- Task 1: /);
});

test('sizes that can not be read give no estimate and a note, and stop nothing', () => {
  const fails = () => {
    throw new Error('fatal: not a tree object');
  };
  assert.deepEqual(estimatesWith(fails, PLAN), {
    estimates: null,
    posts: ['KAN-1 watch: note — the size of its tasks is not on the card: fatal: not a tree object'],
  });
});
