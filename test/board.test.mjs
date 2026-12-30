import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { unstamp } from './helpers/events.mjs';
import { createClient, KaneoError } from '../lib/kaneo.ts';
import { BOT_RIGHTS, BOT_ROLE } from '../lib/rights.ts';
import { addBot, createBoard, workspaceOwner, githubRepoOf, isTemperComment, movedTo, whoSaidGo } from '../lib/board.ts';
import { tempDir } from './helpers/temp-dir.ts';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'temper-board');
const COLUMNS = ['Grilling', 'Backlog', 'Ready', 'In Progress', 'Testing', 'In Review', 'Done', 'Blocked'];

let fake, home, project, token;

async function boot(opts = {}) {
  token = opts.token ?? 'tok-SECRET-123';
  fake = await startFakeKaneo({
    token, pageSize: opts.pageSize, deferAbove: opts.deferAbove, relatedPageSize: opts.relatedPageSize,
    descriptionPageSize: opts.descriptionPageSize });
  home = tempDir('temper-board-');
  project = fake.state.addProject({});
}

afterEach(async () => { await fake?.close(); fake = undefined; });

function run(verb, json, { flags = ['--project', project.id, '--workspace', 'ws1'], env = {} } = {}) {
  const args = [BIN, verb, ...flags];
  if (json !== undefined) args.push('--json', JSON.stringify(json));
  return new Promise((resolve) => {
    execFile(process.execPath, args, {
      env: { PATH: process.env.PATH, HOME: home, TEMPER_KANEO_URL: fake.url, TEMPER_KANEO_TOKEN: token, ...env },
    }, (error, stdout, stderr) => {
      resolve({ code: error ? error.code : 0, stdout, stderr, json: stdout ? safeParse(stdout) : undefined });
    });
  });
}
const safeParse = (s) => { try { return JSON.parse(s); } catch { return undefined; } };
const ok = async (...args) => {
  const r = await run(...args);
  assert.equal(r.code, 0, r.stderr);
  return r.json;
};
const eventLog = async () => unstamp(await readFile(join(home, '.local', 'state', 'temper-watch', 'events.log'), 'utf8'));
const columnNames = () =>
  fake.state.columns.filter((c) => c.projectId === project.id).sort((a, b) => a.position - b.position)
    .map((c) => c.name);

test('columns-ensure creates the eight columns in order', async () => {
  await boot();
  const slugs = await ok('columns-ensure');
  assert.deepEqual(columnNames(), COLUMNS);
  assert.deepEqual(Object.keys(slugs).sort(), [...COLUMNS].sort());
  const finals = fake.state.columns.filter((c) => c.projectId === project.id && c.isFinal).map((c) => c.name);
  assert.deepEqual(finals, ['Done']);
  assert.equal(slugs.Backlog, 'to-do');
});

test('card-create labels the type and links the parent', async () => {
  await boot();
  await ok('columns-ensure');
  const parent = await ok('card-create', { type: 'epic', title: 'Parent' });
  const child = await ok('card-create', { type: 'story', title: 'Child', description: 'd', parent: parent.id });
  const label = fake.requests.find((r) => r.method === 'POST' && r.path === '/api/label'
    && r.body.name === 'type:story');
  assert.equal(label.body.taskId, child.id);
  assert.equal(label.body.workspaceId, 'ws1');
  const rel = fake.requests.find((r) => r.method === 'POST' && r.path === '/api/task-relation');
  assert.deepEqual(rel.body, { sourceTaskId: parent.id, targetTaskId: child.id, relationType: 'subtask' });
  assert.equal(child.type, 'story');
  assert.equal(child.ticket, 'KAN-2');
  const got = await ok('card-get', { ref: '#2' });
  assert.equal(got.parentId, parent.id);
  assert.equal(got.column, 'Backlog');
});

test('card-create refuses an unknown or missing type, names the valid ones, and creates nothing', async () => {
  await boot();
  await ok('columns-ensure');
  const sent = fake.requests.length;
  for (const type of ['stroy', undefined]) {
    const r = await run('card-create', { type, title: 'T' });
    assert.equal(r.code, 1);
    assert.match(r.stderr,
      /unknown card type .*: use one of initiative, epic, story, bug, spike, chore, improvement, qa$/m);
  }
  assert.deepEqual(fake.requests.slice(sent), []);
  assert.equal(fake.state.tasks.length, 0);
});

test('a write by task id reads that one card, never the whole board', async () => {
  await boot();
  await ok('columns-ensure');
  const a = await ok('card-create', { type: 'story', title: 'A' });
  const b = await ok('card-create', { type: 'story', title: 'B' });
  const elsewhere = fake.state.addProject({ slug: 'oth' });
  const stranger = fake.state.addTask({ projectId: elsewhere.id, column: 'To Do' });
  const sent = fake.requests.length;
  await ok('card-move', { ref: a.id, column: 'Ready' });
  await ok('card-label', { ref: a.id, name: 'wrapped' });
  await ok('card-label', { ref: a.id, name: 'wrapped' });
  await ok('card-unlabel', { ref: a.id, name: 'wrapped' });
  await ok('card-label', { ref: a.id, name: 'kept' });
  await ok('card-comment', { ref: a.id, markdown: 'hi' });
  await ok('card-update', { ref: a.id, title: 'A2' });
  await ok('card-link', { source: a.id, target: b.id, type: 'blocks' });
  await ok('card-comments', { ref: a.id });
  for (const r of fake.requests.slice(sent))
    assert.doesNotMatch(r.path, /^\/api\/(task\/tasks|task-relation\/project)\//, r.path);
  assert.equal(fake.requests.slice(sent).filter((r) => r.method === 'POST' && r.body?.name === 'wrapped').length, 1);
  assert.match(await eventLog(), /^KAN-1 board: column — Backlog → Ready$/m);
  assert.match(await eventLog(), /^KAN-1 board: link — blocks KAN-2$/m);
  const got = await ok('card-get', { ref: a.id });
  assert.equal(got.column, 'Ready');
  assert.equal(got.title, 'A2');
  assert.deepEqual(got.labels.sort(), ['kept', 'type:story']);
  assert.deepEqual((await ok('card-get', { ref: b.id })).blockedBy, [a.id]);
  for (const ref of [stranger.id, 'no-such-id']) {
    const r = await run('card-comment', { ref, markdown: 'x' });
    assert.equal(r.code, 1);
    assert.match(r.stderr, new RegExp(`no card matches ${ref}`));
  }
});

test('card-move emits a column event and a milestone comment', async () => {
  await boot();
  await ok('columns-ensure');
  for (let i = 0; i < 3; i++) await ok('card-create', { type: 'story', title: `c${i}`, column: 'Ready' });
  await ok('card-move', { ref: '#3', column: 'In Progress' });
  assert.match(await eventLog(), /^KAN-3 board: column — Ready → In Progress$/m);
  const posted = fake.requests.find((r) => r.method === 'POST' && r.path.startsWith('/api/comment/'));
  assert.match(posted.body.content, /Moved to In Progress/);
  assert.equal((await ok('card-get', { ref: 'KAN-3' })).column, 'In Progress');
});

test('a card already in the column is neither moved nor logged, and a note is still said', async () => {
  await boot();
  await ok('columns-ensure');
  await ok('card-create', { type: 'story', title: 'c', column: 'In Progress' });
  const logged = await eventLog();
  const sent = fake.requests.length;
  await ok('card-move', { ref: '#1', column: 'In Progress' });
  await ok('card-move', { ref: '#1', column: 'in progress', note: 'Merging main conflicts' });
  const made = fake.requests.slice(sent).filter((r) => r.method !== 'GET');
  assert.deepEqual(made.map((r) => [r.method, r.path.split('/').slice(0, 3).join('/')]), [['POST', '/api/comment']]);
  assert.equal(made[0].body.content, '🔧 temper: Merging main conflicts');
  assert.equal(await eventLog(), logged);
  assert.equal((await ok('card-get', { ref: '#1' })).column, 'In Progress');
});

test("log lines name the card by its ticket, so one board's #1 isn't another's", async () => {
  await boot();
  const other = fake.state.addProject({ slug: 'oth' });
  for (const p of [project, other]) {
    await ok('columns-ensure', undefined, { flags: ['--project', p.id, '--workspace', 'ws1'] });
    await ok('card-create', { type: 'story', title: 'c', column: 'Ready' }, { flags: ['--project', p.id, '--workspace', 'ws1'] });
  }
  await ok('card-move', { ref: '#1', column: 'In Progress' }, { flags: ['--project', other.id, '--workspace', 'ws1'] });
  const lines = (await eventLog()).trim().split('\n');
  assert.deepEqual(lines, ['KAN-1 board: created — story: c', 'OTH-1 board: created — story: c',
    'OTH-1 board: column — Ready → In Progress']);
});

test('every card write appends one event line, never a description or comment body', async () => {
  await boot();
  await ok('columns-ensure');
  await ok('card-create', { type: 'story', title: 'c', column: 'Ready' });
  await ok('card-update', { ref: '#1', description: 'a long secret-ish description' });
  await ok('card-update', { ref: '#1', title: 't2', description: 'again' });
  await ok('card-comment', { ref: '#1', markdown: 'a comment body' });
  await ok('card-label', { ref: '#1', name: 'ready-to-land' });
  await ok('card-label', { ref: '#1', name: 'ready-to-land' });
  await ok('card-unlabel', { ref: '#1', name: 'ready-to-land' });
  await ok('card-unlabel', { ref: '#1', name: 'ready-to-land' });
  await ok('card-move', { ref: '#1', column: 'In Progress', note: 'a move note' });
  const lines = (await eventLog()).trim().split('\n');
  assert.deepEqual(lines, [
    'KAN-1 board: created — story: c',
    'KAN-1 board: updated — description',
    'KAN-1 board: updated — title, description',
    'KAN-1 board: commented',
    'KAN-1 board: labelled — ready-to-land',
    'KAN-1 board: unlabelled — ready-to-land',
    'KAN-1 board: column — Ready → In Progress',
  ]);
});

async function seedColumns() {
  await boot();
  await ok('columns-ensure');
}
const cols = () =>
  Object.fromEntries(fake.state.columns.filter((c) => c.projectId === project.id).map((c) => [c.name, c.slug]));
const seed = (column, labels = ['type:story']) =>
  fake.state.addTask({ projectId: project.id, column, labels });

test('next picks lowest Ready card whose blockers are Done', async () => {
  await seedColumns();
  const t1 = seed('Backlog');
  const t2 = seed('Ready');
  seed('Backlog');
  const t4 = seed('Ready');
  const t5 = seed('Ready');
  fake.state.addRelation(t5.id, t2.id, 'blocks');
  assert.equal((await ok('next')).number, t4.number);
  t5.status = cols().Done;
  assert.equal((await ok('next')).number, t2.number);
  assert.ok(t1);
});

test('next skips ready-to-land cards', async () => {
  await seedColumns();
  seed('Ready', ['type:story', 'ready-to-land']);
  const t2 = seed('Ready');
  assert.equal((await ok('next')).number, t2.number);
});

test('next passes over a sub-ticket, which is built with its parent', async () => {
  await seedColumns();
  seed('Ready', ['type:story', 'sub-ticket']);
  const t2 = seed('Ready');
  assert.equal((await ok('next')).number, t2.number);
});

test('next prefers an interrupted In Progress card', async () => {
  await seedColumns();
  seed('Ready');
  const t2 = seed('In Progress');
  assert.equal((await ok('next')).number, t2.number);
});

test('next resumes In Progress before Ready and never picks In Review', async () => {
  await seedColumns();
  const t1 = seed('Ready');
  seed('In Review');
  seed('Testing', ['type:story', 'ready-to-land']);
  assert.equal((await ok('next')).number, t1.number);
  const t4 = seed('In Progress');
  assert.equal((await ok('next')).number, t4.number);
});

test('next treats a card as blocked while its epic has a blocker that is not Done', async () => {
  await seedColumns();
  const foundations = seed('Ready', ['type:chore']);
  const epic = seed('Ready', ['type:epic']);
  const story = seed('In Progress');
  fake.state.addRelation(epic.id, story.id, 'subtask');
  fake.state.addRelation(foundations.id, epic.id, 'blocks');
  assert.equal((await ok('next')).number, foundations.number);
  foundations.status = cols().Done;
  assert.equal((await ok('next')).number, story.number);
});

test('next never picks the Initiative or an Epic', async () => {
  await seedColumns();
  seed('In Progress', ['type:initiative']);
  for (const column of ['Ready', 'In Progress', 'Testing']) seed(column, ['type:epic']);
  const ticket = seed('Ready');
  assert.equal((await ok('next')).number, ticket.number);
  ticket.status = cols().Done;
  assert.equal(await ok('next'), null);
});

test('the workspace verbs take the workspace from --project when --workspace is left out', async () => {
  await boot();
  const other = fake.state.addProject({ workspaceId: 'ws2', slug: 'oth', description: 'GitHub: o/o' });
  const one = fake.state.addProject({ workspaceId: 'ws1', slug: 'one', description: 'GitHub: o/o' });
  for (const p of [other, one]) {
    fake.state.columns.push({
      id: `grilling-${p.id}`, projectId: p.id, name: 'Grilling', slug: 'grilling', isFinal: false, position: 4 });
    fake.state.addTask({ projectId: p.id, column: 'Grilling', labels: ['type:initiative'] });
  }
  const flags = ['--project', other.id];
  assert.deepEqual((await ok('project-find-grilling', undefined, { flags })).map((p) => p.id), [other.id]);
  assert.deepEqual((await ok('projects', {}, { flags })).map((p) => p.id), [other.id]);
  const bare = await run('projects', {}, { flags: [] });
  assert.notEqual(bare.code, 0);
  assert.match(bare.stderr, /projects needs --workspace/);
});

test('next is not stopped by a Paused initiative with no tree on the board', async () => {
  await seedColumns();
  seed('Backlog', ['type:initiative', 'Paused']);
  seed('Ready');
  assert.notEqual(await ok('next'), null);
});

test('cards follows pagination', async () => {
  await boot({ pageSize: 2 });
  await ok('columns-ensure');
  for (let i = 0; i < 5; i++) seed('Ready');
  const all = await ok('cards');
  assert.equal(all.length, 5);
  assert.ok(fake.requests.filter((r) => r.path.startsWith('/api/task/tasks/')).length >= 3);
});

test('retries after 429 using Retry-After', async () => {
  await boot();
  fake.state.rateLimitOnce = true;
  const r = await run('workspaces');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(fake.requests.filter((x) => x.path === '/api/workspace').length, 2);
});

test('a Kaneo that never answers, or stops mid-body, is a network error once the timeout passes', async () => {
  const hangs = [(req, res) => {},
    (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{"a":'); }];
  for (const handler of hangs) {
    const server = http.createServer(handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    // Without the timeout the request would wait for ever: cut it at 5 s so the test fails instead.
    const cut = setTimeout(() => server.closeAllConnections(), 5000);
    try {
      const client = createClient({
        url: `http://127.0.0.1:${server.address().port}`, token: 'tok-hang', timeoutMs: 200 });
      await assert.rejects(client.request('GET', '/workspace'), (err) => {
        assert.equal(err.status, 0);
        assert.equal(err.code, 'NETWORK');
        assert.equal(err.message, 'Kaneo did not answer GET /workspace within 0.2 s');
        return true;
      });
    } finally {
      clearTimeout(cut);
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }
});

test('card-comments lists a card\'s comments, ours and hand-written', async () => {
  await seedColumns();
  const t = seed('Done');
  fake.state.comments.push({ id: 'm_hand', taskId: t.id, content: 'by hand' });
  await ok('card-comment', { ref: `#${t.number}`, markdown: 'ours' });
  const listed = await ok('card-comments', { ref: `#${t.number}` });
  assert.deepEqual(listed.map((c) => c.content), ['by hand', '🔧 temper: ours']);
});

test('card-comment prints null', async () => {
  await seedColumns();
  const t = seed('Done');
  const r = await run('card-comment', { ref: `#${t.number}`, markdown: 'ours' });
  assert.equal(r.stdout, 'null\n');
});

function boardInProcess(events) {
  const client = createClient({ url: fake.url, token });
  return createBoard({ client, projectId: project.id, workspaceId: 'ws1', events: (line) => events.push(line) });
}

test('a comment can be edited by the id it was given, with its marker and no event line', async () => {
  await seedColumns();
  const t = seed('Ready');
  const events = [];
  const board = boardInProcess(events);
  await board.comment(t.id, 'another');
  const { id } = await board.comment(t.id, 'before');
  await board.editComment(id, 'after');
  assert.deepEqual(fake.state.comments.map((c) => c.content), ['🔧 temper: another', '🔧 temper: after']);
  assert.deepEqual(events, ['KAN-1 board: commented', 'KAN-1 board: commented']);
});

test('an edit longer than Kaneo allows is cut to fit', async () => {
  await seedColumns();
  const t = seed('Ready');
  const board = boardInProcess([]);
  const { id } = await board.comment(t.id, 'short');
  await board.editComment(id, 'x'.repeat(20_000));
  const { content } = fake.state.comments[0];
  assert.ok(content.length <= 10_000);
  assert.match(content, /cut to fit\]$/);
});

test('an upload that storage refuses says so with its status', async () => {
  await seedColumns();
  const t = seed('Ready');
  fake.state.storageRefusal = 413;
  await assert.rejects(boardInProcess([]).upload(t.id, { name: 'log.gz', bytes: Buffer.from('log') }),
    { message: 'the upload of log.gz was refused (413)', status: 413 });
  assert.deepEqual(fake.state.uploads, []);
});

test('401 exits 1 without printing the token', async () => {
  await boot();
  const r = await run('workspaces', undefined, { env: { TEMPER_KANEO_TOKEN: 'wrong-token-999' } });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /temper-board: Kaneo rejected the token \(401\)/);
  assert.ok(!r.stderr.includes('wrong-token-999'));
  assert.ok(!r.stdout.includes('wrong-token-999'));
});

test('the token never reaches events.log or request bodies', async () => {
  await boot();
  await ok('columns-ensure');
  const a = await ok('card-create', { type: 'story', title: 'a', column: 'Ready' });
  const b = await ok('card-create', { type: 'bug', title: 'b', parent: a.id });
  await ok('card-update', { ref: a.id, title: 'a2' });
  await ok('card-move', { ref: a.id, column: 'Testing', note: 'n' });
  await ok('card-comment', { ref: a.id, markdown: 'hi' });
  await ok('card-label', { ref: a.id, name: 'wrapped' });
  await ok('card-unlabel', { ref: a.id, name: 'wrapped' });
  await ok('card-link', { source: a.id, target: b.id, type: 'blocks' });
  await ok('cards');
  await ok('next');
  await ok('workspaces');
  await ok('project-create', { name: 'N', slug: 'nn' });
  await ok('project-rename', { name: 'M' });
  await ok('project-find-grilling');
  assert.ok(!(await eventLog()).includes(token));
  for (const r of fake.requests) assert.ok(!JSON.stringify(r.body ?? '').includes(token));
});

test('card-create never sends the token, even in a description or title', async () => {
  await boot();
  await ok('columns-ensure');
  await ok('card-create',
    { type: 'story', title: `t ${token}`, description: `the token is ${token}`, column: 'Ready' });
  await ok('card-comment', { ref: '#1', markdown: `again ${token}` });
  const created = fake.requests.find((r) => r.method === 'POST' && r.path === `/api/task/${project.id}`);
  assert.equal(created.body.description, 'the token is ***');
  assert.equal(created.body.title, 't ***');
  for (const r of fake.requests) assert.ok(!JSON.stringify(r.body ?? '').includes(token), `${r.method} ${r.path}`);
  assert.ok(fake.state.comments.some((c) => c.content.endsWith('again ***')));
});

test('a ticket whose project key has dashes is parsed by its trailing number', async () => {
  await boot();
  project = fake.state.addProject({ slug: 'link-shortener' });
  await ok('columns-ensure');
  for (let i = 1; i <= 12; i++) await ok('card-create', { type: 'story', title: `c${i}`, column: 'Ready' });
  const got = await ok('card-get', { ref: 'LINK-SHORTENER-12' });
  assert.equal(got.ticket, 'LINK-SHORTENER-12');
  assert.equal(got.title, 'c12');
  assert.equal((await ok('card-get', { ref: 'link-shortener-2' })).title, 'c2');
});

test('a ticket whose project key has digits is found, and another project\'s ticket is not', async () => {
  await boot();
  project = fake.state.addProject({ slug: 'app2' });
  await ok('columns-ensure');
  for (let i = 1; i <= 5; i++) await ok('card-create', { type: 'story', title: `c${i}`, column: 'Ready' });
  const got = await ok('card-get', { ref: 'APP2-5' });
  assert.equal(got.ticket, 'APP2-5');
  assert.equal(got.title, 'c5');
  const other = await run('card-get', { ref: 'OTHER-5' });
  assert.equal(other.code, 1);
  assert.match(other.stderr, /no card matches OTHER-5/);
});

test('project-create and project-link refuse a key a ticket can\'t carry, and change nothing', async () => {
  await boot();
  const sent = fake.requests.length;
  for (const slug of ['my app', 'app_2', 'app--2', '-app', 'café', undefined]) {
    const r = await run('project-create', { name: 'N', slug });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /project key .* can't be used: a key is letters and digits/);
  }
  assert.deepEqual(fake.requests.slice(sent), []);
  const odd = fake.state.addProject({ name: 'Odd', slug: 'my app', description: 'notes' });
  const before = fake.requests.length;
  const r = await run('project-link', { github: 'o/mine' },
    { flags: ['--project', odd.id, '--workspace', 'ws1'] });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /project key "my app" can't be used/);
  assert.deepEqual(fake.requests.slice(before).filter((x) => x.method !== 'GET'), []);
  assert.equal((await ok('project-create', { name: 'A', slug: 'app2' })).slug, 'app2');
});

test('project-create adds the temper columns and the workspace labels, as project-link does', async () => {
  await boot();
  const made = await ok('project-create', { name: 'New', slug: 'nw', github: 'o/n' }, { flags: ['--workspace', 'ws1'] });
  const labels = fake.state.labels.filter((l) => l.workspaceId === 'ws1').map((l) => l.name);
  for (const name of ['Paused', 'type:story', 'type:initiative', 'type:improvement']) {
    assert.ok(labels.includes(name), `${name} in ${labels.join(', ')}`);
  }
  assert.ok(made.addedLabels.includes('type:story'), JSON.stringify(made));
  const columns = fake.state.columns.filter((c) => c.projectId === made.id).map((c) => c.name);
  for (const name of COLUMNS) {
    assert.ok(columns.includes(name), `${name} in ${columns.join(', ')}`);
  }
  assert.equal(made.description, 'GitHub: o/n');
});

test('project-rename keeps slug, icon and description', async () => {
  await boot();
  const flags = ['--workspace', 'ws1'];
  const a = await ok('project-create', { name: 'A', slug: 'aa', github: 'o/a' }, { flags });
  await ok('project-rename', { name: 'Renamed' }, { flags: ['--project', a.id] });
  const stored = fake.state.projects.find((p) => p.id === a.id);
  assert.equal(stored.name, 'Renamed');
  assert.equal(stored.slug, 'aa');
  assert.equal(stored.icon, a.icon);
  assert.equal(stored.description, 'GitHub: o/a');
});

test('project-find-grilling returns projects with an initiative in Grilling', async () => {
  await boot();
  await ok('columns-ensure');
  seed('Grilling', ['type:initiative']);
  const other = fake.state.addProject({ name: 'Other', slug: 'oth' });
  fake.state.addTask({ projectId: other.id, column: 'Done', labels: ['type:initiative'] });
  const found = await ok('project-find-grilling', undefined, { flags: ['--workspace', 'ws1'] });
  assert.deepEqual(found.map((p) => p.id), [project.id]);
});

test('every comment carries a temper marker, and only a move carries the move marker', async () => {
  await boot();
  await ok('columns-ensure');
  const a = await ok('card-create', { type: 'story', title: 'a', column: 'Ready' });
  await ok('card-move', { ref: a.id, column: 'Done', note: 'shipped' });
  await ok('card-comment', { ref: a.id, markdown: 'plain note' });
  await ok('card-comment', { ref: a.id, markdown: '🔀 temper: Moved to In Progress' });
  const comments = fake.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/api/comment/'))
    .map((r) => r.body.content);
  assert.equal(comments.length, 3);
  assert.ok(comments.every(isTemperComment), comments.join('\n'));
  assert.deepEqual(comments.map(movedTo), ['Done', null, null]);
});

function existingProject() {
  const p = fake.state.addProject(
    { name: 'Mine', slug: 'mine', description: 'Our team board.\nAsk Sam before archiving.' });
  fake.state.columns = fake.state.columns.filter((c) => c.projectId !== p.id);
  ['To Do', 'Doing', 'Done'].forEach((name, position) => fake.state.columns.push({
    id: `c_mine_${position}`, projectId: p.id, name, slug: name.toLowerCase().replace(/ /g, '-'),
    isFinal: name === 'Done', position,
  }));
  fake.state.addTask({ projectId: p.id, title: 'Fix login', column: 'To Do', description: 'by hand' });
  fake.state.addTask(
    { projectId: p.id, title: 'Dark mode', column: 'Doing', description: 'half done', labels: ['ui'] });
  fake.state.addTask({ projectId: p.id, title: 'Ship v1', column: 'Done' });
  return p;
}
const snapshot = (projectId) => ({
  columns: fake.state.columns.filter((c) => c.projectId === projectId).map((c) => ({ ...c })),
  tasks: fake.state.tasks.filter((t) => t.projectId === projectId)
    .map(({ id, status, title, description }) => ({ id, status, title, description })),
});

const namesByPosition = (projectId) => fake.state.columns.filter((c) => c.projectId === projectId)
  .sort((a, b) => a.position - b.position).map((c) => c.name);
const linkFlags = (p) => ['--project', p.id, '--workspace', 'ws1'];

test('project-link renames To Do to Backlog, adds temper\'s columns and orders them by flow', async () => {
  await boot();
  const mine = existingProject();
  const before = snapshot(mine.id);
  const flags = linkFlags(mine);
  const sent = fake.requests.length;
  const out = await ok('project-link', { github: 'o/mine' }, { flags });

  assert.deepEqual(out.renamedColumns, ['To Do → Backlog']);
  assert.equal(out.todo, null);
  assert.deepEqual(out.addedColumns, ['Grilling', 'Ready', 'In Progress', 'Testing', 'In Review', 'Blocked']);
  const after = snapshot(mine.id);
  assert.deepEqual(namesByPosition(mine.id), [...COLUMNS, 'Doing']);
  const backlog = after.columns.find((c) => c.name === 'Backlog');
  assert.equal(backlog.id, 'c_mine_0');
  assert.equal(backlog.slug, 'to-do');
  assert.equal((await ok('card-get', { ref: '#1' }, { flags })).column, 'Backlog');
  assert.deepEqual(after.columns.filter((c) => c.isFinal).map((c) => c.name), ['Done']);
  assert.deepEqual(after.tasks, before.tasks);

  const writes = fake.requests.slice(sent).filter((r) => ['PATCH', 'DELETE'].includes(r.method));
  assert.deepEqual(writes, []);
  assert.ok(!fake.requests.slice(sent).some((r) => r.method === 'POST'
    && (r.path.startsWith('/api/task') || r.path.startsWith('/api/comment'))));
  const sentWrites = fake.requests.slice(sent).filter((r) => r.method !== 'GET');
  assert.ok(sentWrites.length > 0);
  for (const r of sentWrites) assert.match(r.path, /^\/api\/(column|project|label)/, `${r.method} ${r.path}`);

  const stored = fake.state.projects.find((p) => p.id === mine.id);
  assert.match(stored.description, /^GitHub: o\/mine$/m);
  assert.match(stored.description, /^Our team board\.\nAsk Sam before archiving\.$/m);
  assert.equal(stored.name, 'Mine');
  assert.equal(stored.slug, 'mine');
  assert.equal(out.project.id, mine.id);

  const wsLabels = fake.state.labels.filter((l) => l.workspaceId === 'ws1').map((l) => l.name);
  for (const name of ['type:initiative', 'type:epic', 'type:story', 'type:bug', 'type:spike', 'type:chore',
    'type:improvement', 'type:qa', 'Paused', 'docs-only']) {
    assert.ok(wsLabels.includes(name), name);
  }
  assert.deepEqual(out.addedLabels.length, 10);
  assert.equal(wsLabels.filter((n) => n === 'ui').length, 1);
  assert.deepEqual(fake.state.taskLabels.map((l) => l.name), ['ui']);
});

test('a board already renamed renames nothing', async () => {
  await boot();
  const mine = existingProject();
  const flags = ['--project', mine.id, '--workspace', 'ws1'];
  await ok('project-link', { github: 'o/mine' }, { flags });
  const before = snapshot(mine.id);
  const labels = fake.state.labels.length;
  const description = fake.state.projects.find((p) => p.id === mine.id).description;
  const again = await ok('project-link', { github: 'o/mine' }, { flags });
  assert.deepEqual(again.addedColumns, []);
  assert.deepEqual(again.renamedColumns, []);
  assert.equal(again.reordered, false);
  assert.deepEqual(again.addedLabels, []);
  assert.deepEqual(snapshot(mine.id), before);
  assert.equal(fake.state.labels.length, labels);
  assert.equal(fake.state.projects.find((p) => p.id === mine.id).description, description);
});

test('project-link keeps a project whose icon is null, and keeps a temper column it already has', async () => {
  await boot();
  const mine = existingProject();
  fake.state.projects.find((p) => p.id === mine.id).icon = null;
  fake.state.columns.push(
    { id: 'c_mine_ready', projectId: mine.id, name: 'Ready', slug: 'ready', isFinal: true, position: 3 });
  const out = await ok('project-link', { github: 'o/mine' }, { flags: ['--project', mine.id] });
  assert.ok(!out.addedColumns.includes('Ready'));
  assert.equal(fake.state.columns.find((c) => c.id === 'c_mine_ready').isFinal, false);
  assert.match(fake.state.projects.find((p) => p.id === mine.id).description, /^GitHub: o\/mine$/m);
});

test('a project\'s own final column is left final and reported', async () => {
  await boot();
  const mine = existingProject();
  fake.state.columns.push({ id: 'c_shipped', projectId: mine.id, name: 'Shipped', slug: 'shipped', isFinal: true, position: 3 });
  const out = await ok('project-link', { github: 'o/mine' }, { flags: linkFlags(mine) });
  assert.equal(fake.state.columns.find((c) => c.id === 'c_shipped').isFinal, true);
  assert.deepEqual(out.otherFinalColumns, ['Shipped']);

  const plain = existingProject();
  assert.deepEqual((await ok('project-link', { github: 'o/p' }, { flags: linkFlags(plain) })).otherFinalColumns, []);
});

test('a duplicate-named user column marked final is left final and reported under its own name', async () => {
  await boot();
  const mine = existingProject();
  fake.state.columns.push(
    { id: 'c_blocked', projectId: mine.id, name: 'Blocked', slug: 'blocked', isFinal: false, position: 3 },
    { id: 'c_blocked2', projectId: mine.id, name: 'blocked ', slug: 'blocked-2', isFinal: true, position: 4 });
  const out = await ok('project-link', { github: 'o/mine' }, { flags: linkFlags(mine) });
  assert.equal(fake.state.columns.find((c) => c.id === 'c_blocked2').isFinal, true);
  assert.equal(fake.state.columns.find((c) => c.id === 'c_blocked').isFinal, false);
  assert.deepEqual(out.otherFinalColumns, ['blocked ']);
});

test('project-link with To Do and Backlog keeps To Do after temper\'s columns and reports it', async () => {
  await boot();
  const mine = existingProject();
  fake.state.columns.push({ id: 'c_backlog', projectId: mine.id, name: 'Backlog', slug: 'backlog', isFinal: false, position: 3 });
  const out = await ok('project-link', { github: 'o/mine' }, { flags: linkFlags(mine) });
  assert.deepEqual(out.renamedColumns, []);
  assert.deepEqual(namesByPosition(mine.id), [...COLUMNS, 'To Do', 'Doing']);
  assert.deepEqual(out.todo, { id: 'c_mine_0', tasks: 1 });

  const moved = existingProject();
  fake.state.columns.push({ id: 'c_backlog2', projectId: moved.id, name: 'Backlog', slug: 'backlog', isFinal: false, position: 3 });
  fake.state.tasks.find((t) => t.projectId === moved.id && t.title === 'Fix login').status = 'doing';
  const empty = await ok('project-link', { github: 'o/mine' }, { flags: linkFlags(moved) });
  assert.deepEqual(empty.todo, { id: 'c_mine_0', tasks: 0 });
});

function todoBeside(withCard) {
  const mine = existingProject();
  fake.state.columns.push({ id: 'c_backlog', projectId: mine.id, name: 'Backlog', slug: 'backlog', isFinal: false, position: 3 });
  if (!withCard) fake.state.tasks = fake.state.tasks.filter((t) => !(t.projectId === mine.id && t.status === 'to-do'));
  return mine;
}
const deletes = () => fake.requests.filter((r) => r.method === 'DELETE');

test('column-delete-todo deletes an empty To Do next to a Backlog', async () => {
  await boot();
  const mine = todoBeside(false);
  const flags = ['--project', mine.id, '--workspace', 'ws1'];
  const before = namesByPosition(mine.id);
  const out = await ok('column-delete-todo', undefined, { flags });
  assert.deepEqual(out, { deleted: 'To Do' });
  assert.deepEqual(namesByPosition(mine.id), before.filter((n) => n !== 'To Do'));
});

test('column-delete-todo refuses a To Do that holds cards', async () => {
  await boot();
  const mine = todoBeside(true);
  const r = await run('column-delete-todo', undefined, { flags: ['--project', mine.id, '--workspace', 'ws1'] });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /To Do holds 1 card/);
  assert.deepEqual(deletes(), []);
});

test('column-delete-todo refuses when there is no separate Backlog', async () => {
  await boot();
  await ok('columns-ensure');
  let r = await run('column-delete-todo');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /no To Do column/);

  const mine = existingProject();
  r = await run('column-delete-todo', undefined, { flags: ['--project', mine.id, '--workspace', 'ws1'] });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /no Backlog/);
  assert.deepEqual(deletes(), []);
});

// The column changes setup makes run with the user's own key: AI Snr Dev's role has no project:update, so Kaneo
// refuses the bot every column write.
function asBot() {
  fake.state.addMember('ws1', 'u_bot', BOT_ROLE);
  for (const [resource, actions] of Object.entries(BOT_RIGHTS)) {
    for (const action of actions) fake.state.setRole('ws1', BOT_ROLE, `${resource}:${action}`);
  }
  fake.state.sessions.set('bot-session-tok', 'u_bot');
  return { TEMPER_KANEO_TOKEN: 'bot-session-tok' };
}

test('AI Snr Dev cannot delete To Do, nor reorder or add columns', async () => {
  await boot();
  const mine = todoBeside(false);
  const flags = ['--project', mine.id, '--workspace', 'ws1'];
  const env = asBot();
  const before = JSON.stringify(fake.state.columns);
  let r = await run('column-delete-todo', undefined, { flags, env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /permission/);
  r = await run('columns-ensure', undefined, { flags, env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /permission/);
  assert.equal(JSON.stringify(fake.state.columns), before);
});

test('column-delete-todo reports Kaneo\'s 409', async () => {
  await boot();
  const mine = todoBeside(false);
  fake.state.deleteConflict = true;
  const r = await run('column-delete-todo', undefined, { flags: ['--project', mine.id, '--workspace', 'ws1'] });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Cannot delete column/);
  assert.ok(namesByPosition(mine.id).includes('To Do'));
});

test('user columns keep their order after temper\'s', async () => {
  await boot();
  const mine = existingProject();
  fake.state.columns = fake.state.columns.filter((c) => c.id !== 'c_mine_2' && c.id !== 'c_mine_0');
  fake.state.columns.find((c) => c.id === 'c_mine_1').position = 1;
  fake.state.columns.push({ id: 'c_qa', projectId: mine.id, name: 'QA', slug: 'qa', isFinal: false, position: 2 });
  await ok('project-link', { github: 'o/mine' }, { flags: linkFlags(mine) });
  assert.deepEqual(namesByPosition(mine.id), [...COLUMNS, 'Doing', 'QA']);
});

test('a column named in another case is temper\'s', async () => {
  await boot();
  const mine = existingProject();
  fake.state.columns.push({ id: 'c_ip', projectId: mine.id, name: 'in progress ', slug: 'in-progress', isFinal: false, position: 3 });
  const out = await ok('project-link', { github: 'o/mine' }, { flags: linkFlags(mine) });
  assert.ok(!out.addedColumns.includes('In Progress'));
  assert.equal(namesByPosition(mine.id).indexOf('in progress '), 3);
  assert.equal(fake.state.columns.filter((c) => c.projectId === mine.id && /in progress/i.test(c.name)).length, 1);
});

test('card moves work on both kinds of Backlog', async () => {
  await boot();
  await ok('columns-ensure');
  const separate = fake.state.addProject({ name: 'Sep', slug: 'sep' });
  fake.state.columns = fake.state.columns.filter((c) => c.projectId !== separate.id);
  ['To Do', 'Backlog'].forEach((name, position) => fake.state.columns.push({
    id: `c_sep_${position}`, projectId: separate.id, name, slug: name === 'To Do' ? 'to-do' : 'backlog', isFinal: false, position }));
  await ok('project-link', { github: 'o/sep' }, { flags: linkFlags(separate) });

  for (const flags of [linkFlags(project), linkFlags(separate)]) {
    const made = await ok('card-create', { type: 'story', title: 'T', column: 'Backlog' }, { flags });
    for (const to of ['Ready', 'Backlog']) {
      await ok('card-move', { ref: made.id, column: to }, { flags });
      const got = await ok('card-get', { ref: made.id }, { flags });
      assert.equal(got.column, to);
      const slug = fake.state.columns.find((c) => c.projectId === flags[1] && c.name === to).slug;
      assert.equal(fake.state.tasks.find((t) => t.id === made.id).status, slug);
    }
  }
});

test('projects lists the workspace\'s projects', async () => {
  await boot();
  const mine = existingProject();
  const listed = await ok('projects', undefined, { flags: ['--workspace', 'ws1'] });
  assert.deepEqual(listed.map((p) => p.id), [project.id, mine.id]);
});

test('next never picks a card in a column temper does not know, nor a card with no type', async () => {
  await seedColumns();
  fake.state.columns.push({ id: 'c_qa', projectId: project.id, name: 'QA', slug: 'qa', isFinal: false, position: 8 });
  seed('QA');
  seed('In Progress', []);
  seed('Ready', []);
  assert.equal(await ok('next'), null);
  const cards = await ok('cards');
  assert.deepEqual(cards.map((c) => c.column), ['QA', 'In Progress', 'Ready']);
  const t4 = seed('Ready');
  assert.equal((await ok('next')).number, t4.number);
});

test('card-update sets the title and the description through their own PUT routes', async () => {
  await seedColumns();
  const t = seed('Ready');
  await ok('card-update', { ref: `#${t.number}`, title: 'New title', description: 'New body' });
  const writes = fake.requests.filter((r) => ['PATCH', 'PUT'].includes(r.method) && r.path.startsWith('/api/task'));
  assert.deepEqual(writes.map((r) => [r.method, r.path, r.body]), [
    ['PUT', `/api/task/title/${t.id}`, { title: 'New title' }],
    ['PUT', `/api/task/description/${t.id}`, { description: 'New body' }],
  ]);
  const got = await ok('card-get', { ref: `#${t.number}` });
  assert.equal(got.title, 'New title');
  assert.equal(got.description, 'New body');
  await ok('card-update', { ref: `#${t.number}`, description: 'only this' });
  assert.equal(fake.requests.filter((r) => r.path.startsWith(`/api/task/title/`)).length, 1);
});

test('a deferred description is read in full, page by page', async () => {
  await boot({ deferAbove: 100, descriptionPageSize: 40 });
  await ok('columns-ensure');
  const long = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\n');
  const t = fake.state.addTask({ projectId: project.id, column: 'Ready', labels: ['type:story'], description: long });
  const got = await ok('card-get', { ref: `#${t.number}` });
  assert.equal(got.description, long);
  assert.ok(fake.requests.filter((r) => r.path.startsWith(`/api/task/${t.id}/description`)).length > 2);
});

test('labels spread over related pages are all read', async () => {
  await boot({ relatedPageSize: 2 });
  await ok('columns-ensure');
  const t1 = fake.state.addTask({ projectId: project.id, column: 'Ready', labels: ['type:story', 'ready-to-land'] });
  const t2 = fake.state.addTask({ projectId: project.id, column: 'Ready', labels: ['type:bug', 'Paused', 'wrapped'] });
  const cards = await ok('cards');
  assert.deepEqual(cards.find((c) => c.id === t1.id).labels, ['type:story', 'ready-to-land']);
  assert.deepEqual(cards.find((c) => c.id === t2.id).labels, ['type:bug', 'Paused', 'wrapped']);
  assert.ok(fake.requests.some((r) => r.path.includes('relatedPage=3')));
});

test('a comment longer than Kaneo allows is cut to fit', async () => {
  await seedColumns();
  const t = seed('Ready');
  await ok('card-comment', { ref: `#${t.number}`, markdown: 'x'.repeat(20_000) });
  const posted = fake.state.comments.at(-1).content;
  assert.ok(posted.length <= 10_000);
  assert.match(posted, /cut to fit\]$/);
});

test('linkProject writes the GitHub line and drops old link lines', async () => {
  await boot();
  const p = fake.state.addProject({ name: 'Old', slug: 'old',
    description: 'Origin: /x\nRepo: git@github.com:a/b.git\nLoop: /y\nnotes' });
  await ok('project-link', { github: 'a/b' }, { flags: ['--project', p.id, '--workspace', 'ws1'] });
  assert.equal(fake.state.projects.find((x) => x.id === p.id).description, 'GitHub: a/b\nnotes');
});

test('linkProject refuses a project linked to another repo', async () => {
  await boot();
  const p = fake.state.addProject({ name: 'Taken', slug: 'tkn', description: 'GitHub: c/d' });
  const sent = fake.requests.length;
  const r = await run('project-link', { github: 'a/b' }, { flags: ['--project', p.id, '--workspace', 'ws1'] });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /already linked to c\/d/);
  assert.deepEqual(fake.requests.slice(sent).filter((x) => x.method !== 'GET'), []);
  assert.equal(fake.state.projects.find((x) => x.id === p.id).description, 'GitHub: c/d');
});

test('linkProject on the same repo again is a no-op link', async () => {
  await boot();
  const p = fake.state.addProject({ name: 'Same', slug: 'sam', description: 'GitHub: a/b\nnotes' });
  const flags = ['--project', p.id, '--workspace', 'ws1'];
  await ok('project-link', { github: 'a/b' }, { flags });
  const again = await ok('project-link', { github: 'A/B' }, { flags });
  assert.deepEqual(again.addedColumns, []);
  assert.equal(fake.state.projects.find((x) => x.id === p.id).description, 'GitHub: A/B\nnotes');
});

test('githubRepoOf reads owner/repo from GitHub remotes only', () => {
  for (const url of ['git@github.com:o/r.git', 'https://github.com/o/r', 'https://x@github.com/o/r.git']) {
    assert.equal(githubRepoOf(url), 'o/r', url);
  }
  assert.equal(githubRepoOf('https://gitlab.com/o/r'), null);
});

test('listLinkedProjects returns only projects with a GitHub line, across the workspaces it is a member of', async () => {
  await boot();
  fake.state.workspaces.push({ id: 'ws2', name: 'Work' }, { id: 'ws3', name: 'Not mine' });
  fake.state.addMember('ws2', 'u_owner', 'owner');
  fake.state.addProject({ name: 'D', slug: 'dd', workspaceId: 'ws3', description: 'GitHub: o/d' });
  const a = fake.state.addProject({ name: 'A', slug: 'aa', description: 'notes\nGitHub: o/a' });
  const b = fake.state.addProject({ name: 'B', slug: 'bb', workspaceId: 'ws2', description: 'GitHub: o/b' });
  fake.state.addProject({ name: 'C', slug: 'cc', workspaceId: 'ws2', description: 'Repo: git@github.com:o/c.git' });
  const linked = await ok('projects-linked', undefined, { flags: [] });
  assert.deepEqual(linked, [
    { id: a.id, name: 'A', slug: 'aa', workspaceId: 'ws1', github: 'o/a' },
    { id: b.id, name: 'B', slug: 'bb', workspaceId: 'ws2', github: 'o/b' },
  ]);
});

test('cards carry their position in the column', async () => {
  await boot();
  await ok('columns-ensure');
  seed('Ready', ['type:story']);
  seed('Ready', ['type:story']);
  const ready = (cards) => cards.filter((c) => c.column === 'Ready').map((c) => c.position);
  assert.deepEqual(ready(await ok('cards')), [0, 1]);
  fake.state.tasks.filter((t) => t.projectId === project.id).forEach((t, i) => { t.position = 1 - i; });
  assert.deepEqual(ready(await ok('cards')), [1, 0]);
});

test('projects marks the projects another repo is linked to, with their line', async () => {
  await boot();
  const free = existingProject();
  const mineToo = fake.state.addProject({ name: 'Ours', slug: 'our', description: 'GitHub: o/mine' });
  const taken = fake.state.addProject({ name: 'Taken', slug: 'tkn', description: 'Hi\nGitHub: o/x' });
  const listed = await ok('projects', { github: 'o/mine' }, { flags: ['--workspace', 'ws1'] });
  const byId = Object.fromEntries(listed.map((p) => [p.id, p.attached]));
  assert.equal(byId[free.id], null);
  assert.equal(byId[mineToo.id], null);
  assert.equal(byId[taken.id], 'GitHub: o/x');
  const bare = await ok('projects', undefined, { flags: ['--workspace', 'ws1'] });
  assert.equal(bare.find((p) => p.id === mineToo.id).attached, 'GitHub: o/mine');
});

test('column names match whatever their case and surrounding spaces, for linking and for the loop', async () => {
  await boot();
  const mine = existingProject();
  fake.state.columns.find((c) => c.id === 'c_mine_1').name = ' In progress ';
  fake.state.columns.find((c) => c.id === 'c_mine_2').name = 'done';
  const flags = ['--project', mine.id, '--workspace', 'ws1'];
  const out = await ok('project-link', { github: 'o/mine' }, { flags });
  assert.ok(!out.addedColumns.includes('In Progress'));
  assert.ok(!out.addedColumns.includes('Done'));
  assert.equal(fake.state.columns.find((c) => c.id === 'c_mine_1').name, ' In progress ');
  const typed = fake.state.addTask({ projectId: mine.id, column: ' In progress ', labels: ['type:story'] });
  const cards = await ok('cards', undefined, { flags });
  assert.equal(cards.find((c) => c.id === typed.id).column, 'In Progress');
  assert.equal(cards.find((c) => c.title === 'Ship v1').column, 'Done');
  assert.equal((await ok('next', undefined, { flags })).id, typed.id);
  await ok('card-move', { ref: `#${typed.number}`, column: 'Done' }, { flags });
  assert.equal(fake.state.tasks.find((t) => t.id === typed.id).status, 'done');
});

test('a description whose pages stop advancing is an error, not a loop', async () => {
  await boot({ deferAbove: 10, descriptionPageSize: 5 });
  await ok('columns-ensure');
  fake.state.addTask({ projectId: project.id, column: 'Ready', labels: ['type:story'], description: 'x'.repeat(50) });
  fake.state.stuckDescription = true;
  const r = await run('cards');
  assert.equal(r.code, 1);
  assert.match(r.stderr, /stopped advancing at offset 0/);
});

test('a usage error exits 2 and a failure exits 1', async () => {
  await boot();
  for (const [verb, json, flags, message] of [
    ['no-such-verb', undefined, undefined, /unknown verb no-such-verb/],
    ['event', { line: 'x' }, undefined, /unknown verb event/],
    ['cards', undefined, ['--project'], /unexpected argument --project/],
    ['cards', undefined, [], /cards needs --project/],
  ]) {
    const r = await run(verb, json, flags ? { flags } : undefined);
    assert.equal(r.code, 2, `${verb}: ${r.stderr}`);
    assert.match(r.stderr, message);
  }
  const bad = await new Promise((resolve) => execFile(process.execPath,
    [BIN, 'card-get', '--project', project.id, '--json', '{'],
    { env: { PATH: process.env.PATH, HOME: home, TEMPER_KANEO_URL: fake.url, TEMPER_KANEO_TOKEN: token } },
    (error, stdout, stderr) => resolve({ code: error?.code, stderr })));
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /--json is not valid JSON/);
  const gone = await run('card-get', { ref: '#99' });
  assert.equal(gone.code, 1);
  assert.match(gone.stderr, /no card matches #99/);
});

test('go readies the Initiative\'s Backlog tree, starts the Initiative last, and can run again', async () => {
  await boot();
  await ok('columns-ensure');
  const add = (column, type) => fake.state.addTask({ projectId: project.id, column, labels: [`type:${type}`] });
  const initiative = add('Grilling', 'initiative');
  const epic = add('Backlog', 'epic');
  const story = add('Backlog', 'story');
  const earlier = add('Backlog', 'story');
  fake.state.addRelation(initiative.id, epic.id, 'subtask');
  fake.state.addRelation(epic.id, story.id, 'subtask');
  const sent = fake.requests.length;
  const out = await ok('go', { initiative: `#${initiative.number}` });
  assert.deepEqual(out, {
    initiative: `${project.slug.toUpperCase()}-${initiative.number}`,
    ready: [epic, story].map((c) => `${project.slug.toUpperCase()}-${c.number}`), started: true });
  const column = async (t) => (await ok('card-get', { ref: t.id })).column;
  assert.deepEqual([await column(initiative), await column(epic), await column(story), await column(earlier)],
    ['In Progress', 'Ready', 'Ready', 'Backlog']);
  const moves = fake.requests.slice(sent).filter((r) => r.method === 'PUT' && r.path.startsWith('/api/task/status/'));
  assert.equal(moves.at(-1).path, `/api/task/status/${initiative.id}`);

  const again = fake.requests.length;
  assert.deepEqual(await ok('go', { initiative: `#${initiative.number}` }), { ...out, ready: [], started: false });
  assert.deepEqual(fake.requests.slice(again).filter((r) => r.method !== 'GET'), []);
  const r = await run('go', { initiative: `#${story.number}` });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /is not an Initiative/);
});

test('go readies a Backlog Chore with no parent that blocks a card in the tree, and leaves the user\'s own cards',
  async () => {
  await boot();
  await ok('columns-ensure');
  const add = (column, labels) => fake.state.addTask({ projectId: project.id, column, labels });
  const initiative = add('Grilling', ['type:initiative']);
  const epic = add('Backlog', ['type:epic']);
  const chore = add('Backlog', ['type:chore']);
  const users = add('Backlog', []);
  fake.state.addRelation(initiative.id, epic.id, 'subtask');
  fake.state.addRelation(chore.id, epic.id, 'blocks');
  fake.state.addRelation(users.id, epic.id, 'blocks');
  const out = await ok('go', { initiative: `#${initiative.number}` });
  assert.deepEqual(out.ready, [epic, chore].map((c) => `${project.slug.toUpperCase()}-${c.number}`));
  assert.equal((await ok('card-get', { ref: users.id })).column, 'Backlog');
});

test('tree-check says what is wrong with a tree before the go, and changes nothing', async () => {
  await boot();
  await ok('columns-ensure');
  const initiative = await ok('card-create', { type: 'initiative', title: 'Short links', column: 'Grilling' });
  const story = await ok('card-create', {
    type: 'story', title: 'Add a link', description: '## Acceptance criteria\n\n- [ ] C1: it adds one', parent: initiative.id });
  const sent = fake.requests.length;
  const { problems, order, neverStart } = await ok('tree-check', { initiative: initiative.ticket });
  assert.deepEqual(problems.map(({ card }) => card), ['KAN-1: Short links', 'KAN-1: Short links']);
  assert.match(problems[0].happened, /no "## What you get" section/);
  assert.match(problems[1].happened, /no last QA card/);
  assert.deepEqual([order, neverStart], [[], ['KAN-2: Add a link']]);
  assert.deepEqual(fake.requests.slice(sent).filter(({ method }) => method !== 'GET'), []);
  const refused = await run('tree-check', { initiative: story.ticket });
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /KAN-2 is not an Initiative/);
});

test('card-create makes a QA card under its Epic', async () => {
  await boot();
  await ok('columns-ensure');
  const epic = await ok('card-create', { type: 'epic', title: 'Links' });
  const { ticket } = await ok('card-create', { type: 'qa', title: 'QA: e2e test of Links', parent: epic.id });
  const qaCard = await ok('card-get', { ref: ticket });
  assert.deepEqual([qaCard.type, qaCard.labels, qaCard.parentId], ['qa', ['type:qa'], epic.id]);
});

const BOT_EMAIL = 'ai-snr-dev@gatebolt.com';
const botRoleRights = () => fake.state.roles.filter((r) => r.workspaceId === 'ws1' && r.role === 'ai-snr-dev')
  .map((r) => r.permission).sort();
const linkWithBot = (extra = {}) => {
  const mine = existingProject();
  return run('project-link', { github: 'o/mine', bot: BOT_EMAIL, ...extra },
    { flags: ['--project', mine.id, '--workspace', 'ws1'] });
};

test('project-link creates the ai-snr-dev role with exactly the bot rights and invites the bot email', async () => {
  await boot();
  const r = await linkWithBot();
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.bot, { roleCreated: true, invited: true });
  assert.deepEqual(botRoleRights(), ['label:create', 'label:read', 'label:update', 'project:read',
    'task:assign', 'task:create', 'task:read', 'task:update', 'workspace:read']);
  assert.deepEqual(fake.state.invitations.map(({ email, role, organizationId, status }) => ({ email, role, organizationId, status })),
    [{ email: BOT_EMAIL, role: 'ai-snr-dev', organizationId: 'ws1', status: 'pending' }]);
});

test('project-link run again creates and invites nothing', async () => {
  await boot();
  await linkWithBot();
  const rights = botRoleRights();
  const r = await linkWithBot();
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.bot, { roleCreated: false, invited: false });
  assert.equal(fake.state.invitations.length, 1);
  assert.deepEqual(botRoleRights(), rights);
});

test('project-link skips the invite when the bot is already a member', async () => {
  await boot();
  fake.state.addMember('ws1', 'u_bot', 'ai-snr-dev');
  const r = await linkWithBot();
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.bot, { roleCreated: true, invited: false, role: 'ai-snr-dev' });
  assert.deepEqual(fake.state.invitations, []);
});

const botRole = () => fake.state.members.find((m) => m.workspaceId === 'ws1' && m.userId === 'u_bot')?.role;

test('project-link leaves a bot already in the workspace with another role as it is, and says the role', async () => {
  await boot();
  fake.state.addMember('ws1', 'u_bot', 'member');
  const r = await linkWithBot();
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json.bot, { roleCreated: true, invited: false, role: 'member' });
  assert.equal(botRole(), 'member');
  assert.deepEqual(fake.state.invitations, []);
});

test('bot-role changes a member bot to exactly ai-snr-dev, and again changes nothing', async () => {
  await boot();
  fake.state.addMember('ws1', 'u_bot', 'member');
  assert.equal((await linkWithBot()).code, 0);
  const flags = ['--workspace', 'ws1'];
  const r = await run('bot-role', { bot: BOT_EMAIL }, { flags });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.json, { role: 'ai-snr-dev', previousRole: 'member', changed: true });
  assert.equal(botRole(), 'ai-snr-dev');
  assert.deepEqual((await run('bot-role', { bot: BOT_EMAIL }, { flags })).json, { role: 'ai-snr-dev', changed: false });
});

test("bot-role never changes an owner's role, and refuses a bot that isn't a member", async () => {
  await boot();
  fake.state.addMember('ws1', 'u_bot', 'owner');
  const flags = ['--workspace', 'ws1'];
  const owner = await run('bot-role', { bot: BOT_EMAIL }, { flags });
  assert.notEqual(owner.code, 0);
  assert.match(owner.stderr, /owner; temper never changes an owner's role/);
  assert.equal(botRole(), 'owner');
  fake.state.members.find((m) => m.userId === 'u_bot').role = 'admin,owner';
  assert.match((await run('bot-role', { bot: BOT_EMAIL }, { flags })).stderr, /never changes an owner's role/);
  assert.equal(botRole(), 'admin,owner');
  const stranger = await run('bot-role', { bot: 'nobody@gatebolt.com' }, { flags });
  assert.notEqual(stranger.code, 0);
  assert.match(stranger.stderr, /not a member of this workspace/);
});

test('project-link and bot-role refuse a placeholder bot email before changing anything', async () => {
  await boot();
  for (const bot of ['ai-snr-dev@example.com', 'bot@mail.EXAMPLE.org', 'not-an-email']) {
    const r = await linkWithBot({ bot });
    assert.notEqual(r.code, 0, bot);
    assert.match(r.stderr, /placeholder|not an email/, bot);
    assert.notEqual((await run('bot-role', { bot }, { flags: ['--workspace', 'ws1'] })).code, 0, bot);
  }
  assert.deepEqual(fake.state.roles, []);
  assert.deepEqual(fake.state.invitations, []);
});

test('addBot takes an invite refused as already a member as nothing to do', async () => {
  const client = {
    async request(method, url) {
      if (url.includes('list-members')) return { members: [], total: 0 };
      if (url.endsWith('/invite-member')) {
        throw new KaneoError({ status: 400, code: 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION', message: 'member' });
      }
      return { success: true };
    },
  };
  assert.deepEqual(await addBot(client, 'ws1', BOT_EMAIL), { roleCreated: true, invited: false });
});

test('project-link with no bot email changes no role or member', async () => {
  await boot();
  const r = await linkWithBot({ bot: undefined });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.json.bot, undefined);
  assert.deepEqual(fake.state.roles, []);
  assert.deepEqual(fake.state.invitations, []);
  assert.equal(fake.state.members.length, 1);
});

test('whoSaidGo picks the last non-bot move to Ready, else the creator, else null', () => {
  const opts = { readySlug: 'ready', botId: 'u_bot' };
  let at = 0;
  const when = () => new Date(Date.UTC(2026, 0, 1, 0, ++at)).toISOString();
  const created = (userId, type = 'created') => ({ type, userId, eventData: {}, createdAt: when() });
  const moved = (userId, newStatus) => ({ type: 'status_changed', userId, eventData: { oldStatus: 'x', newStatus },
    createdAt: when() });
  assert.equal(whoSaidGo([created('u_alice'), moved('u_owner', 'ready'), moved('u_carol', 'ready'),
    moved('u_bot', 'ready'), moved('u_dan', 'in-progress')], opts), 'u_carol');
  assert.equal(whoSaidGo([created('u_alice'), moved('u_bot', 'ready')], opts), 'u_alice');
  assert.equal(whoSaidGo([created('u_alice', 'create')], opts), 'u_alice', 'an import says create');
  assert.equal(whoSaidGo([created('u_bot'), moved('u_bot', 'ready')], opts), null);
  assert.equal(whoSaidGo([], opts), null);
  const newestFirst = [moved('u_carol', 'ready'), moved('u_owner', 'ready')];
  assert.equal(whoSaidGo(newestFirst, opts), 'u_owner', 'the latest by time, whatever the order given');
});

async function timeEntryBoard() {
  await boot();
  const card = fake.state.addTask({ projectId: project.id, column: 'To Do' });
  const events = [];
  const client = createClient({ url: fake.url, token, perMinute: Infinity });
  const board = createBoard({ client, projectId: project.id, workspaceId: 'ws1', events: (line) => events.push(line) });
  return { card, board, events };
}

test('timeEntry posts the card, ISO start and end, and the description', async () => {
  const { card, board, events } = await timeEntryBoard();
  await board.timeEntry(card.id, { start: Date.UTC(2026, 11, 17, 9), end: new Date(Date.UTC(2026, 11, 17, 9, 30)), description: 'temper: x' });
  assert.deepEqual(fake.state.timeEntries.map(({ id, duration, userId, ...e }) => e), [
    { taskId: card.id, startTime: '2026-12-17T09:00:00.000Z', endTime: '2026-12-17T09:30:00.000Z', description: 'temper: x' },
  ]);
  assert.deepEqual(events, [`KAN-${card.number} board: time entry`]);
});

test('timeEntry rejects when Kaneo refuses it', async () => {
  const { card, board } = await timeEntryBoard();
  fake.state.refuseTimeEntries = true;
  await assert.rejects(board.timeEntry(card.id, { start: 0, end: 1, description: 'x' }), /task:update/);
});

test('workspaceOwner and addBot read every page of list-members', async () => {
  const fake = await startFakeKaneo({ token: 'owner-token' });
  try {
    fake.state.members.length = 0;
    for (let i = 0; i < 150; i += 1) {
      fake.state.users.push({ id: `u${i}`, name: `U${i}`, email: `u${i}@example.com` });
      fake.state.addMember('ws1', `u${i}`, 'member');
    }
    fake.state.addMember('ws1', 'u_owner', 'owner');
    fake.state.addMember('ws1', 'u_bot', BOT_ROLE);
    const client = createClient({ url: fake.url, token: 'owner-token', perMinute: Infinity });
    assert.equal(await workspaceOwner(client, 'ws1'), 'u_owner');
    assert.deepEqual(await addBot(client, 'ws1', BOT_EMAIL), { roleCreated: true, invited: false, role: BOT_ROLE });
    assert.deepEqual(fake.state.invitations, []);
  } finally { await fake.close(); }
});

test('list-members answered in an unexpected shape names the call', async () => {
  const client = { request: async () => [] };
  await assert.rejects(workspaceOwner(client, 'ws1'), { message: 'Kaneo answered GET organization/list-members with an unexpected shape' });
});

test('findCard is null only for a card that is not on this board any more', async () => {
  await boot();
  const client = createClient({ url: fake.url, token });
  const board = createBoard({ client, projectId: project.id, workspaceId: 'ws1' });
  const task = fake.state.addTask({ projectId: project.id, title: 'Found', column: 'In Review' });
  assert.equal((await board.findCard(task.id)).title, 'Found');
  const list = client.request;
  client.request = async (method, path, ...rest) => {
    const answer = await list(method, path, ...rest);
    if (path.includes('/task/tasks/')) task.status = 'in-review';
    return answer;
  };
  task.status = 'archived';
  await assert.rejects(board.findCard(task.id), /Kaneo's list of cards leaves out/, 'it fell between two pages');
  client.request = list;
  task.status = 'archived';
  assert.equal(await board.findCard(task.id), null, 'Kaneo keeps an archived card beside the columns');
  fake.state.tasks = [];
  assert.equal(await board.findCard(task.id), null);
});

test('whereIs tells a card on another board from one that is deleted or archived', async () => {
  const { board } = await boardOfProject();
  const task = fake.state.addTask({ projectId: project.id, column: 'In Review' });
  const other = fake.state.addProject({ slug: 'other' });
  const elsewhere = fake.state.addTask({ projectId: other.id, column: 'Done' });
  assert.deepEqual([await board.whereIs(task.id), await board.whereIs(elsewhere.id)], ['here', 'other-board']);
  task.status = 'archived';
  assert.equal(await board.whereIs(task.id), 'gone');
  assert.equal(await board.whereIs('deleted'), 'gone');
});

test('columnOf reads the one card: its column, or null once it is not on this board', async () => {
  await boot();
  const board = createBoard({ client: createClient({ url: fake.url, token }), projectId: project.id, workspaceId: 'ws1' });
  const task = fake.state.addTask({ projectId: project.id, column: 'In Review' });
  assert.equal(await board.columnOf(task.id), 'In Review');
  assert.equal(fake.requests.some(({ path }) => path.includes('/task/tasks/')), false);
  const other = fake.state.addProject({ slug: 'other' });
  assert.equal(await board.columnOf(fake.state.addTask({ projectId: other.id, column: 'Done' }).id), null);
  fake.state.tasks = [];
  assert.equal(await board.columnOf(task.id), null);
});

async function boardOfProject() {
  await boot();
  const events = [];
  const board = createBoard({ client: createClient({ url: fake.url, token }), projectId: project.id, workspaceId: 'ws1',
    events: (line) => events.push(line) });
  return { board, events };
}

test('the same link made again is no failure and makes no second one, and a link to a deleted card fails', async () => {
  const { board } = await boardOfProject();
  const [parent, child] = [1, 2].map(() => fake.state.addTask({ projectId: project.id, column: 'In Progress' }));
  await board.link(parent.id, child.id, 'subtask');
  await board.link(parent.id, child.id, 'subtask');
  assert.equal(fake.state.relations.length, 1);
  const client = createClient({ url: fake.url, token });
  await client.request('DELETE', `/task/${child.id}`);
  assert.deepEqual(fake.state.relations, []);
  const again = { sourceTaskId: parent.id, targetTaskId: child.id, relationType: 'subtask' };
  await assert.rejects(client.request('POST', '/task-relation', again), { status: 404 });
  await assert.rejects(board.link(parent.id, child.id, 'subtask'), /no card matches/);
});

for (const [what, there, wanted] of [
  ['the other way round', ['b', 'a', 'blocks'], ['a', 'b', 'blocks']],
  ['from another card', ['c', 'b', 'subtask'], ['a', 'b', 'subtask']],
  ['of another type', ['a', 'b', 'related'], ['a', 'b', 'blocks']],
]) {
  test(`a link that Kaneo refuses fails when the one that is there is ${what}`, async () => {
    const { board, events } = await boardOfProject();
    const ids = Object.fromEntries(['a', 'b', 'c'].map((key) =>
      [key, fake.state.addTask({ projectId: project.id, column: 'In Progress' }).id]));
    const linkBy = (to, [source, target, type]) => to.link(ids[source], ids[target], type);
    await linkBy(board, there);
    const refuses = async (url, init) => (init?.method === 'POST'
      ? Response.json({ message: 'This relation already exists' }, { status: 409 }) : fetch(url, init));
    const refusing = createBoard({ client: createClient({ url: fake.url, token, fetch: refuses }), projectId: project.id,
      workspaceId: 'ws1', events: (line) => events.push(line) });
    await assert.rejects(linkBy(refusing, wanted), { status: 409 });
    assert.equal(events.length, 1);
  });
}

test('createTask makes a card without a label in the column, and gives its ticket', async () => {
  const { board, events } = await boardOfProject();
  const made = await board.createTask({ title: 'Export', description: 'What it does.', column: 'In Progress' });
  const [task] = fake.state.tasks;
  assert.deepEqual(made, { id: task.id, ticket: 'KAN-1' });
  assert.deepEqual([task.title, task.description, task.status], ['Export', 'What it does.', 'in-progress']);
  assert.deepEqual([fake.state.taskLabels, events], [[], ['KAN-1 board: created — Export']]);
  await assert.rejects(board.createTask({ title: 'Export', description: '', column: 'Nowhere' }), /no column named Nowhere/);
  assert.equal(fake.state.tasks.length, 1);
});
