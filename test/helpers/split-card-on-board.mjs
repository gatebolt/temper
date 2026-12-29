import { afterEach, before } from 'node:test';
import { createBoard } from '../../lib/board.ts';
import { createClient } from '../../lib/kaneo.ts';
import { statePaths } from '../../lib/paths.ts';
import { BOT_RIGHTS, BOT_ROLE } from '../../lib/rights.ts';
import { cardTicket, savedStory } from '../../lib/team/card-ticket.ts';
import { newStory } from '../../lib/team/core/ticket/story.ts';
import { cardsOn } from '../../lib/watch/sub-tickets.ts';
import { startFakeKaneo } from './fake-kaneo.mjs';
import { sealProcessEnv } from './hermetic.mjs';
import { tempDir } from './temp-dir.ts';

const [USERS_KEY, BOTS_KEY] = ['tok-owner', 'kan_bot-key'];
const open = [];

before(sealProcessEnv);
afterEach(() => Promise.all(open.splice(0).map((fake) => fake.close())));

export const isListing = (request) => request.includes('/task/tasks/');
export const isMoveOf = ({ id }, request) => request === `PUT /api/task/status/${id}`;

// A split card in In Progress, with its sub-tickets KAN-2, KAN-3 and on in these columns. No watcher runs.
export async function splitCardOnBoard({ progress, columns, build = {} }) {
  const fake = await startFakeKaneo({ token: USERS_KEY, keyRequestsPerMinute: Infinity });
  open.push(fake);
  for (const [resource, actions] of Object.entries(BOT_RIGHTS)) {
    for (const action of actions) fake.state.setRole('ws1', BOT_ROLE, `${resource}:${action}`);
  }
  fake.state.addMember('ws1', 'u_bot', BOT_ROLE);
  const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
  fake.state.keys.push({ id: 'k_bot', userId: 'u_bot', name: 'bot', key: BOTS_KEY, expiresAt });
  const project = fake.state.addProject({ slug: 'kan' });
  const boardWith = (token, fetch) => createBoard({
    client: createClient({ url: fake.url, token, perMinute: Infinity, fetch }), projectId: project.id, workspaceId: 'ws1',
  });
  const usersBoard = boardWith(USERS_KEY);
  await usersBoard.ensureColumns();
  const add = (title, column, labels) => fake.state.addTask({ projectId: project.id, title, column, labels });
  add('Export and import', 'In Progress', ['type:story']);
  const pieces = columns.map((column) => add(`Piece in ${column}`, column, ['sub-ticket', 'type:story']));
  const [first, second] = pieces;
  const notes = [];
  const note = (line) => notes.push(line);
  const o = {
    now: Date.now, secrets: () => [], paths: statePaths(tempDir('temper-sub-ticket-columns-')), post: note, noteOnce: note,
    keys: { botUser: () => ({ id: 'u_bot', name: 'AI Snr Dev' }) },
  };
  const t = {
    o, fake, pieces, first, second, notes, usersBoard, requests: [], fetch: globalThis.fetch,
    async readBoard() {
      t.ctx = { board: t.board, ...(await cardsOn(t.board)) };
      t.requests = [];
    },
    // As a new start of temper: only what is on the disk and on the board is left.
    async start() {
      t.m = { takenOutByUser: new Set() };
      t.board = boardWith(BOTS_KEY, (url, init = {}) => {
        const request = `${init.method ?? 'GET'} ${new URL(url).pathname}`;
        t.requests.push(request);
        return t.fetch(url, init, request);
      });
      await t.readBoard();
      const card = t.ctx.cards.find(({ ticket }) => ticket === 'KAN-1');
      const ticket = cardTicket(o, t.board, card, savedStory(o, 'KAN-1') ?? newStory(0));
      t.build = { o, m: t.m, card, progress, phase: { kind: 'between' }, ending: null, ticket, ...build };
    },
    listings: () => t.requests.filter(isListing).length,
    columns: async () => (await usersBoard.listCards()).filter(({ ticket }) => ticket !== 'KAN-1').map(({ column }) => column),
    timesSaid: (text) => fake.state.comments.map(({ content }) => content.split(text).length - 1).reduce((sum, times) => sum + times, 0),
    // So many of the next listings leave the sub-ticket out, as when it falls between two pages.
    missInListings({ id }, times) {
      let left = times;
      t.fetch = async (url, init, request) => {
        const res = await globalThis.fetch(url, init);
        if (!isListing(request) || left === 0) return res;
        left -= 1;
        const page = await res.json();
        for (const column of page.data.columns) column.tasks = column.tasks.filter((task) => task.id !== id);
        return Response.json(page);
      };
    },
  };
  await t.start();
  return t;
}
