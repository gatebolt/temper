import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { newStory } from '../lib/team/core/ticket/story.ts';
import { placeOnCard } from '../lib/team/progress-on-card.ts';
import { memoOf } from '../lib/watch/options.ts';
import { BRANCH } from './helpers/build-rig.mjs';
import { poll } from './helpers/full-memory.mjs';
import { addSubTicket } from './helpers/sub-tickets-on-board.mjs';
import { kill, stopWatchers } from './helpers/team-watcher.mjs';
import { count, setup, story } from './helpers/watch-setup.mjs';

const TOO_LATE = 'You brought KAN-3 back too late, as the docs of this card have begun. temper goes on without it';
const WITHOUT_IMPORT = [
  { kind: 'split-made', tickets: ['KAN-2', 'KAN-3'] },
  { kind: 'piece-moved', ticket: 'KAN-3', to: 'left-out', wasBeingPlanned: false },
];
const BROUGHT_BACK = [...WITHOUT_IMPORT, { kind: 'piece-moved', ticket: 'KAN-3', to: 'back', wasBeingPlanned: false }];

afterEach(stopWatchers);

// The parent's own story file, as its build left it. Export (KAN-2) is built, and Import (KAN-3) was taken out.
function leaveStory(t, events = WITHOUT_IMPORT, now = { kind: 'done', tip: 'abc1234abc12' }) {
  const o = { ...t.opts, secrets: () => [] };
  const place = placeOnCard({ o, card: { ticket: 'KAN-1' }, branch: BRANCH }, { progress: { plan: null, events }, now, next: null });
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.story.json'), JSON.stringify({ ...newStory(0), ...place }));
}

// The user moved the sub-tickets to these columns.
async function parentIn(column, columns = {}) {
  const t = await setup({ cards: [story({ column })] });
  addSubTicket(t, 'first', 'Done');
  addSubTicket(t, 'second', 'Backlog', { n: 2 });
  for (const [key, to] of Object.entries({ second: 'Ready', ...columns })) await t.move(key, to);
  return t;
}

const timesSaid = (t) => t.comments('s').reduce((times, text) => times + count(text, TOO_LATE), 0);
const buildAtWork = (t, card) => ({
  card, claimedOn: { projectId: t.kan.project.id }, isRunning: () => true, isFinished: () => false, isOver: () => false, hasWorktree: () => true, waitsFor: () => null,
  async backUp() {}, async moveSubTickets() {}, tick: async () => 'working',
  current: () => ({ ticket: card.ticket, phase: 'a role is at work', startedAt: new Date().toISOString(), doing: 'QA' }),
});
const saidAfterPolls = async (t, polls = 2) => {
  for (let n = 0; n < polls; n += 1) await poll(t);
  return timesSaid(t);
};

for (const column of ['Ready', 'In Progress']) {
  test(`one that is back in ${column} while the parent waits for its pull request is told once, also after a new start`, async () => {
    const t = await parentIn('In Review', { second: column });
    leaveStory(t);
    assert.equal(await saidAfterPolls(t), 1);
    await kill(t);
    assert.deepEqual([await saidAfterPolls(t), t.columnNow('second')], [1, column]);
  });
}

for (const [what, rig, prepare] of [
  ['a finished one that is dragged to Ready', () => parentIn('In Review', { first: 'Ready', second: 'Backlog' }), leaveStory],
  ['one that stays out', () => parentIn('In Review', { second: 'Backlog' }), leaveStory],
  ['one that came back in time', () => parentIn('In Review'), (t) => leaveStory(t, BROUGHT_BACK)],
  ['one of a parent in Done', () => parentIn('Done'), leaveStory],
  ['one of a parent in Backlog', () => parentIn('Backlog'), leaveStory],
  ['one of a parent that is not finished', () => parentIn('In Review'), (t) => leaveStory(t, WITHOUT_IMPORT, { kind: 'stopped', tip: null, answersBefore: null })],
  ['one of a parent that temper knows nothing of', () => parentIn('In Review'), () => {}],
]) {
  test(`${what} is not told`, async () => {
    const t = await rig();
    prepare(t);
    assert.equal(await saidAfterPolls(t), 0);
  });
}

test('one of a parent that is being built is left to its build', async () => {
  const t = await parentIn('In Review');
  leaveStory(t);
  memoOf(t.opts).build = buildAtWork(t, await t.card('s'));
  assert.equal(await saidAfterPolls(t), 0);
  memoOf(t.opts).build = null;
  assert.equal(await saidAfterPolls(t), 1);
});
