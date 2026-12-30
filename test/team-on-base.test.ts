import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Card } from '../lib/board.ts';
import { prStore, type KindOfTicketPr } from '../lib/prs.ts';
import { onBase } from '../lib/team/on-base.ts';
import { baseOf } from '../lib/watch/project-branch.ts';
import type { Ctx, CycleOptions } from '../lib/watch/types.ts';
// @ts-expect-error plain JavaScript
import { cardRepo, git } from './helpers/card-repo.mjs';

const PROJECT = 'project/KAN-1-ship-it';
const OTHER_PROJECT = 'project/KAN-5-other';

const cardOf = (number: number, over: Partial<Card> = {}): Card => ({
  id: `c${number}`,
  number,
  ticket: `KAN-${number}`,
  title: 'Export csv',
  description: '',
  column: 'Ready',
  position: number,
  labels: [],
  type: 'story',
  blockedBy: [],
  parentId: null,
  assigneeId: null,
  ...over,
});
const INITIATIVE = cardOf(1, { type: 'initiative', title: 'Ship it', column: 'In Progress' });
const EPIC = cardOf(2, { type: 'epic', parentId: INITIATIVE.id });
const TICKET = cardOf(3, { parentId: EPIC.id });
const OTHER_INITIATIVE = cardOf(5, { type: 'initiative', title: 'Other', column: 'In Progress' });

// `listed` is what the last list of the board has, and `onBoard` what is really there.
function projectRig({ listed, onBoard = listed }: { listed: Card[]; onBoard?: Card[] }) {
  const { base, clone, host, pushFiles } = cardRepo();
  const o = {
    paths: { prs: join(base, 'prs.json') },
    post: () => {},
    noteOnce: () => {},
  } as unknown as CycleOptions;
  const board = {
    findCard: (id: string) => Promise.resolve(onBoard.find((card) => card.id === id) ?? null),
    listCards: () => Promise.resolve(onBoard),
  };
  const known = { clone, host, board, main: 'main', projectId: 'p1', cards: listed, subTickets: [] };
  const ctx = known as unknown as Ctx;
  const record = (kind: KindOfTicketPr) =>
    prStore(o.paths.prs).track({
      cardId: TICKET.id,
      projectId: 'p1',
      repo: 'o/r',
      number: 7,
      url: 'https://github.com/o/r/pull/7',
      branch: 'feat/KAN-3-export-csv',
      phase: 'building',
      ...kind,
    });
  const pushBranch = (branch: string) => {
    pushFiles({ 'project.txt': branch }, branch);
    host.fetch();
  };
  const projectBranches = () =>
    git(host.remote, 'for-each-ref', '--format=%(refname:lstrip=2)', 'refs/heads/project/').split('\n').filter(Boolean);
  return { o, ctx, record, pushBranch, projectBranches };
}

test('a card of an Initiative stands on the project branch, a card on its own on main', async () => {
  const alone = cardOf(4);
  const { o, ctx } = projectRig({ listed: [INITIATIVE, EPIC, TICKET, alone] });
  const inProject = onBase(ctx, await baseOf(o, ctx, TICKET));
  assert.deepEqual([inProject.base, inProject.isInProject], [PROJECT, true]);
  const onMain = onBase(ctx, await baseOf(o, ctx, alone));
  assert.deepEqual([onMain.base, onMain.isInProject], ['main', false]);
});

for (const [missing, listed] of [
  ['the Initiative', [EPIC, TICKET]],
  ['the Epic and the Initiative', [TICKET]],
] satisfies [string, Card[]][]) {
  test(`a list that lacks ${missing} does not put the card on main`, async () => {
    const { o, ctx } = projectRig({ listed, onBoard: [INITIATIVE, EPIC, TICKET] });
    assert.equal(await baseOf(o, ctx, TICKET), PROJECT);
  });
}

test('a card whose parent is gone stands on main, and no project branch is made', async () => {
  const { o, ctx, projectBranches } = projectRig({ listed: [TICKET] });
  assert.equal(await baseOf(o, ctx, TICKET), 'main');
  assert.deepEqual(projectBranches(), []);
});

test('a card that is moved to another project keeps the base it started on', async () => {
  const moved = { ...TICKET, parentId: OTHER_INITIATIVE.id };
  const { o, ctx, record, pushBranch, projectBranches } = projectRig({ listed: [INITIATIVE, OTHER_INITIATIVE, moved] });
  pushBranch(PROJECT);
  record({ kind: 'project-ticket', base: PROJECT });
  assert.equal(await baseOf(o, ctx, moved), PROJECT);
  assert.deepEqual(projectBranches(), [PROJECT]);
});

test('a card goes by the board once the project it started on is Done', async () => {
  const done = { ...INITIATIVE, column: 'Done' };
  const moved = { ...TICKET, parentId: OTHER_INITIATIVE.id };
  const { o, ctx, record, pushBranch } = projectRig({ listed: [done, OTHER_INITIATIVE, moved] });
  pushBranch(PROJECT);
  record({ kind: 'project-ticket', base: PROJECT });
  assert.equal(await baseOf(o, ctx, moved), OTHER_PROJECT);
});

for (const [what, onBoard, base] of [
  ['open, keeps its base', [INITIATIVE], PROJECT],
  ['Done, goes by the board', [{ ...INITIATIVE, column: 'Done' }], OTHER_PROJECT],
  ['gone, goes by the board', [], OTHER_PROJECT],
] satisfies [string, Card[], string][]) {
  test(`a moved card whose first Initiative is not listed, and is ${what}`, async () => {
    const moved = { ...TICKET, parentId: OTHER_INITIATIVE.id };
    const listed = [OTHER_INITIATIVE, moved];
    const { o, ctx, record, pushBranch } = projectRig({ listed, onBoard: [...onBoard, ...listed] });
    pushBranch(PROJECT);
    record({ kind: 'project-ticket', base: PROJECT });
    assert.equal(await baseOf(o, ctx, moved), base);
  });
}

test('a card goes by the board once the branch it started on is gone', async () => {
  const moved = { ...TICKET, parentId: null };
  const { o, ctx, record } = projectRig({ listed: [INITIATIVE, moved] });
  record({ kind: 'project-ticket', base: PROJECT });
  assert.equal(await baseOf(o, ctx, moved), 'main');
});

test('a card that started on main stays there when it is put in an Initiative', async () => {
  const { o, ctx, record, projectBranches } = projectRig({ listed: [INITIATIVE, EPIC, TICKET] });
  record({ kind: 'ticket' });
  assert.equal(await baseOf(o, ctx, TICKET), 'main');
  assert.deepEqual(projectBranches(), []);
});
