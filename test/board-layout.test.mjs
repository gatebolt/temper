import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { COLUMNS } from '../lib/workflow.mjs';
import { BOT_RIGHTS, BOT_ROLE } from '../lib/rights.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'temper-board');
const TOKEN = 'tok-SECRET-123';

let fake, home;

async function boot() {
  fake = await startFakeKaneo({ token: TOKEN });
  home = await mkdtemp(join(tmpdir(), 'temper-board-layout-'));
}

afterEach(async () => { await fake?.close(); fake = undefined; });

function run(verb, { flags = ['--workspace', 'ws1'], env = {} } = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [BIN, verb, ...flags], {
      env: { PATH: process.env.PATH, HOME: home, TEMPER_KANEO_URL: fake.url, TEMPER_KANEO_TOKEN: TOKEN, ...env },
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

const fix = (ids, { workspace = 'ws1', env } = {}) => run('columns-fix', {
  flags: ['--workspace', workspace, '--json', JSON.stringify({ projects: ids })], env,
});
const fixed = async (...ids) => {
  const r = await fix(ids);
  assert.equal(r.code, 0, r.stderr);
  return r.json;
};
const namesOf = (board) => fake.state.columns.filter((c) => c.projectId === board.id)
  .sort((a, b) => a.position - b.position).map((c) => c.name);
const onlyGets = (since) => fake.requests.slice(since).every((r) => r.method === 'GET');

test('columns-fix arranges a default board and reports what was off', async () => {
  await boot();
  const board = fake.state.addProject({ name: 'Fresh' });
  fake.state.addTask({ projectId: board.id, column: 'To Do' });
  const todo = fake.state.columns.find((c) => c.projectId === board.id && c.name === 'To Do');
  const before = await entryOf(board);
  const card = structuredClone(fake.state.tasks.find((t) => t.projectId === board.id));
  const [result] = await fixed(board.id);
  assert.deepEqual(result, { ...before, changed: true });
  assert.deepEqual(namesOf(board), COLUMNS);
  const final = fake.state.columns.filter((c) => c.projectId === board.id && c.isFinal).map((c) => c.name);
  assert.deepEqual(final, ['Done']);
  const kept = fake.state.columns.find((c) => c.id === todo.id);
  assert.equal(kept.name, 'Backlog');
  assert.deepEqual(fake.state.tasks.find((t) => t.projectId === board.id), card);
});

test('after a fix, check finds the board right and a second fix writes nothing', async () => {
  await boot();
  const boards = [
    fake.state.addProject({ name: 'Default' }),
    boardWith([...COLUMNS].reverse(), { project: { name: 'Reversed' } }),
    boardWith([...COLUMNS, 'blocked '], { project: { name: 'Dupe' } }),
  ];
  const first = await fixed(...boards.map((b) => b.id));
  assert.equal(first[0].changed, true);
  for (const board of boards) assert.equal((await entryOf(board)).ok, true, board.name);
  assert.deepEqual(namesOf(boards[2]), [...COLUMNS, 'blocked ']);
  const seen = fake.requests.length;
  const again = await fixed(...boards.map((b) => b.id));
  assert.deepEqual(again.map((r) => r.changed), [false, false, false]);
  assert.ok(onlyGets(seen));
});

test('a gap in the positions is not a wrong order', async () => {
  await boot();
  const board = boardWith([...COLUMNS, 'Doing'], { positions: [...COLUMNS.map((_, i) => i), 9] });
  assert.equal((await entryOf(board)).ok, true);
  const seen = fake.requests.length;
  const [result] = await fixed(board.id);
  assert.equal(result.changed, false);
  assert.ok(onlyGets(seen));
});

test('a fix touches nothing but columns', async () => {
  await boot();
  const board = fake.state.addProject({ name: 'Fresh' });
  fake.state.addTask({ projectId: board.id, column: 'To Do' });
  const keys = ['tasks', 'comments', 'activity', 'labels', 'taskLabels', 'projects', 'members', 'roles', 'invitations'];
  const before = structuredClone(Object.fromEntries(keys.map((k) => [k, fake.state[k]])));
  const seen = fake.requests.length;
  await fixed(board.id);
  for (const k of keys) assert.deepEqual(fake.state[k], before[k], k);
  const writes = fake.requests.slice(seen).filter((r) => r.method !== 'GET');
  assert.ok(writes.length > 0);
  assert.ok(writes.every((r) => r.path.startsWith('/api/column/') && r.method !== 'DELETE'), JSON.stringify(writes));
});

test("the user's columns stay after temper's", async () => {
  await boot();
  const board = boardWith(['Doing', 'To Do', 'QA', 'Done']);
  await fixed(board.id);
  assert.deepEqual(namesOf(board), [...COLUMNS, 'Doing', 'QA']);
});

test('an empty To Do beside a Backlog is kept', async () => {
  await boot();
  const board = boardWith([...COLUMNS, 'To Do']);
  const [result] = await fixed(board.id);
  assert.deepEqual(result.todo, { cards: 0 });
  assert.ok(namesOf(board).includes('To Do'));
});

test("one failing board doesn't stop the others, and a second run finishes it", async () => {
  await boot();
  const first = fake.state.addProject({ name: 'First' });
  const second = fake.state.addProject({ name: 'Second' });
  fake.state.addTask({ projectId: first.id, column: 'To Do' });
  fake.state.addTask({ projectId: second.id, column: 'To Do' });
  const cards = structuredClone(fake.state.tasks);
  // The rename and the first new column go through; the second new column is refused.
  let posts = 0;
  fake.state.refuseColumns = (method, projectId) => method === 'POST' && projectId === first.id && ++posts === 2;
  const results = await fixed(first.id, second.id);
  assert.equal(typeof results[0].error, 'string');
  assert.equal(results[0].id, first.id);
  assert.equal(results[0].name, 'First');
  assert.equal(results[1].changed, true);
  const half = namesOf(first);
  assert.ok(half.includes('Backlog') && half.includes('Grilling'), half.join());
  assert.ok(!half.includes('Ready'), half.join());
  assert.equal((await entryOf(first)).ok, false);
  assert.equal((await entryOf(second)).ok, true);
  fake.state.refuseColumns = undefined;
  await fixed(first.id, second.id);
  assert.equal((await entryOf(first)).ok, true);
  assert.equal((await entryOf(second)).ok, true);
  assert.deepEqual(fake.state.tasks, cards);
});

test('a board outside the workspace is refused before any write', async () => {
  await boot();
  fake.state.workspaces.push({ id: 'ws2', name: 'Other' });
  fake.state.addMember('ws2', 'u_owner', 'owner');
  const mine = fake.state.addProject({ name: 'Mine' });
  const other = fake.state.addProject({ workspaceId: 'ws2' });
  const seen = fake.requests.length;
  const r = await fix([mine.id, other.id]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, new RegExp(other.id));
  assert.ok(onlyGets(seen));
});

test('columns-fix needs a list of projects', async () => {
  await boot();
  const seen = fake.requests.length;
  assert.equal((await run('columns-fix')).code, 2);
  assert.equal((await fix([])).code, 2);
  const text = await run('columns-fix', { flags: ['--workspace', 'ws1', '--json', '{"projects":"x"}'] });
  assert.equal(text.code, 2);
  assert.ok(onlyGets(seen));
});

test('AI Snr Dev is refused', async () => {
  await boot();
  const board = fake.state.addProject({ name: 'Fresh' });
  fake.state.addMember('ws1', 'u_bot', BOT_ROLE);
  for (const [resource, actions] of Object.entries(BOT_RIGHTS)) {
    for (const action of actions) fake.state.setRole('ws1', BOT_ROLE, `${resource}:${action}`);
  }
  fake.state.sessions.set('bot-session-tok', 'u_bot');
  const before = JSON.stringify(fake.state.columns);
  const r = await fix([board.id], { env: { TEMPER_KANEO_TOKEN: 'bot-session-tok' } });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.json[0].error, /permission/);
  assert.equal(JSON.stringify(fake.state.columns), before);
});
