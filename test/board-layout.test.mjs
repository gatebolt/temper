import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { COLUMNS } from '../lib/workflow.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'temper-board');
const TOKEN = 'tok-SECRET-123';

let fake, home;

async function boot() {
  fake = await startFakeKaneo({ token: TOKEN });
  home = await mkdtemp(join(tmpdir(), 'temper-board-layout-'));
}

afterEach(async () => { await fake?.close(); fake = undefined; });

function run(verb, { flags = ['--workspace', 'ws1'] } = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [BIN, verb, ...flags], {
      env: { PATH: process.env.PATH, HOME: home, TEMPER_KANEO_URL: fake.url, TEMPER_KANEO_TOKEN: TOKEN },
    }, (error, stdout, stderr) => {
      let json;
      try { json = JSON.parse(stdout); } catch { /* not JSON */ }
      resolve({ code: error ? error.code : 0, stdout, stderr, json });
    });
  });
}
const ok = async (...args) => {
  const r = await run(...args);
  assert.equal(r.code, 0, r.stderr);
  return r.json;
};

// A project whose columns are exactly these names, in this order unless positions says otherwise.
function boardWith(names, { final = ['Done'], positions, project = {} } = {}) {
  const board = fake.state.addProject(project);
  fake.state.columns = fake.state.columns.filter((c) => c.projectId !== board.id);
  names.forEach((name, i) => fake.state.columns.push({
    id: `${board.id}-c${i}`, projectId: board.id, name, slug: name.trim().toLowerCase().replace(/\s+/g, '-'),
    isFinal: final.includes(name), position: positions?.[i] ?? i,
  }));
  return board;
}
const entryOf = async (board) => (await ok('columns-check')).find((e) => e.id === board.id);

test("a board with Kaneo's default columns", async () => {
  await boot();
  const board = fake.state.addProject({ name: 'Fresh' });
  fake.state.addTask({ projectId: board.id, column: 'To Do' });
  fake.state.addTask({ projectId: board.id, column: 'To Do' });
  const entry = await entryOf(board);
  assert.equal(entry.name, 'Fresh');
  assert.equal(entry.github, null);
  assert.deepEqual(entry.renameTodo, { cards: 2 });
  assert.deepEqual(entry.missing, ['Grilling', 'Ready', 'Testing', 'Blocked']);
  assert.equal(entry.wrongOrder, false);
  assert.deepEqual(entry.wrongFinal, []);
  assert.equal(entry.todo, null);
  assert.equal(entry.needsFix, true);
  assert.equal(entry.ok, false);
});

test('the github repo comes from the project description', async () => {
  await boot();
  const board = boardWith(COLUMNS, { project: { description: 'GitHub: acme/widgets' } });
  assert.equal((await entryOf(board)).github, 'acme/widgets');
});

test('the right columns in an old order', async () => {
  await boot();
  const entry = await entryOf(boardWith([...COLUMNS].reverse()));
  assert.deepEqual(entry.missing, []);
  assert.equal(entry.wrongOrder, true);
  assert.equal(entry.needsFix, true);
});

test('an empty To Do beside a Backlog', async () => {
  await boot();
  const board = boardWith([...COLUMNS, 'To Do']);
  const empty = await entryOf(board);
  assert.deepEqual(empty.todo, { cards: 0 });
  assert.equal(empty.needsFix, false);
  assert.equal(empty.ok, false);
  fake.state.addTask({ projectId: board.id, column: 'To Do' });
  const held = await entryOf(board);
  assert.deepEqual(held.todo, { cards: 1 });
  assert.equal(held.ok, true);
});

test("the user's own columns", async () => {
  await boot();
  const own = boardWith([...COLUMNS, 'Doing', 'Shipped'], { final: ['Done', 'Shipped'] });
  const entry = await entryOf(own);
  assert.equal(entry.ok, true);
  assert.deepEqual(entry.ownFinal, ['Shipped']);
  const first = boardWith(['Doing', ...COLUMNS]);
  assert.equal((await entryOf(first)).wrongOrder, true);
});

test('a wrong final flag', async () => {
  await boot();
  const extra = boardWith(COLUMNS, { final: ['Done', 'Ready'] });
  assert.deepEqual((await entryOf(extra)).wrongFinal, ['Ready']);
  const none = boardWith(COLUMNS, { final: [] });
  const entry = await entryOf(none);
  assert.deepEqual(entry.wrongFinal, ['Done']);
  assert.equal(entry.needsFix, true);
});

test("a column in another case is temper's", async () => {
  await boot();
  const names = COLUMNS.map((n) => (n === 'In Progress' ? 'in progress ' : n));
  const entry = await entryOf(boardWith(names));
  assert.equal(entry.ok, true);
  assert.deepEqual(entry.missing, []);
});

test('a board with no columns', async () => {
  await boot();
  const entry = await entryOf(boardWith([]));
  assert.deepEqual(entry.missing, COLUMNS);
  assert.equal(entry.wrongOrder, false);
});

test('a workspace with no boards', async () => {
  await boot();
  const r = await run('columns-check');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout.trim(), '[]');
});

test('one unreadable board', async () => {
  await boot();
  const bad = boardWith(COLUMNS, { project: { name: 'Bad' } });
  const good = boardWith(COLUMNS, { project: { name: 'Good' } });
  fake.state.refuseColumns = (method, projectId) => projectId === bad.id;
  const r = await run('columns-check');
  assert.equal(r.code, 0, r.stderr);
  const badEntry = r.json.find((e) => e.id === bad.id);
  assert.deepEqual(Object.keys(badEntry).sort(), ['error', 'github', 'id', 'name']);
  assert.match(badEntry.error, /columns are down/);
  assert.equal(r.json.find((e) => e.id === good.id).ok, true);
});

test('check only reads, and only the workspace it is given', async () => {
  await boot();
  fake.state.workspaces.push({ id: 'ws2', name: 'Other' });
  fake.state.addMember('ws2', 'u_owner', 'owner');
  const other = fake.state.addProject({ workspaceId: 'ws2' });
  fake.state.addProject({ name: 'Default' });
  fake.state.addTask({ projectId: fake.state.projects.find((p) => p.name === 'Default').id, column: 'To Do' });
  const before = JSON.stringify(fake.state.columns);
  const seen = fake.requests.length;
  await ok('columns-check');
  const made = fake.requests.slice(seen);
  assert.ok(made.length > 0);
  assert.ok(made.every((r) => r.method === 'GET'), JSON.stringify(made));
  assert.ok(made.every((r) => !r.path.includes(other.id)));
  assert.equal(JSON.stringify(fake.state.columns), before);
});

test('columns-check needs --workspace', async () => {
  await boot();
  const r = await run('columns-check', { flags: [] });
  assert.equal(r.code, 2);
});
