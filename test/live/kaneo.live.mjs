// The bot's whole path against a real Kaneo, in throwaway Docker containers that are removed afterwards. Opt-in:
// not part of `node --test 'test/*.test.mjs'`. Run it with
//   node --test test/live/kaneo.live.mjs
// KANEO_IMAGE picks another Kaneo release. Every account and key is made up here and lives only in the containers.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { addBot, createBoard, createProject, linkProject, setBotRole, whoSaidGo } from '../../lib/board.ts';
import { checkBoards, fixBoards } from '../../lib/board-layout.ts';
import { createClient } from '../../lib/kaneo.ts';
import { withSession } from '../../lib/kaneo-auth.ts';
import { keyManager, keyNames, SWAP_AFTER_MS } from '../../lib/keys.ts';
import { BOT_RIGHTS, BOT_ROLE, checkRights } from '../../lib/rights.ts';
import { kaneoCheck } from '../../lib/vm/checks.ts';
import { main } from '../../lib/vm/main.ts';
import { COLUMNS } from '../../lib/workflow.ts';
import { GH, GONE, fakeVm, installed, knows } from '../helpers/fake-vm.ts';
import { botFile, saveBot, web } from '../helpers/fake-web.ts';

const IMAGE = process.env.KANEO_IMAGE ?? 'ghcr.io/usekaneo/kaneo:2.53.0';
const POSTGRES = 'postgres:16-alpine';
const S3 = 'adobe/s3mock:5.0.0';
const RUN = `temper-live-${randomBytes(3).toString('hex')}`;
const HOST = 'live-rig';
const OWNER = { name: 'Live Owner', email: 'owner@live.test', password: `owner-${randomBytes(8).toString('hex')}` };
const BOT = { name: 'AI Snr Dev', email: 'ai-snr-dev@live.test', password: `bot-${randomBytes(8).toString('hex')}` };

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    }).on('error', reject);
  });
}

async function until(what, check, ms = 120_000) {
  const end = Date.now() + ms;
  for (;;) {
    try { if (await check()) return; } catch { /* not yet */ }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(1000);
  }
}

let url;
const live = {};

// Kaneo's auth routes, called as a person would from the web app, for what temper itself never does.
async function auth(path, { token, body, method = body ? 'POST' : 'GET' } = {}) {
  const res = await fetch(`${url}/api/auth/${path}`, {
    method,
    // The web app's origin, which Kaneo checks on a sign-up or sign-in.
    headers: { origin: url, ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${payload?.code}`);
  return payload;
}

const psql = (sql) => docker('exec', `${RUN}-pg`, 'psql', '-U', 'kaneo', '-d', 'kaneo', '-tAc', sql);

const kaneoEnv = (address) => ['-e', `DATABASE_URL=postgresql://kaneo:kaneo@${RUN}-pg:5432/kaneo`,
  '-e', `AUTH_SECRET=${randomBytes(24).toString('hex')}`, '-e', `KANEO_CLIENT_URL=${address}`];

before(async () => {
  const s3Port = await freePort();
  const kaneoPort = await freePort();
  url = `http://127.0.0.1:${kaneoPort}`;
  docker('network', 'create', RUN);
  docker('run', '-d', '--name', `${RUN}-pg`, '--network', RUN, '--tmpfs', '/var/lib/postgresql/data',
    '-e', 'POSTGRES_USER=kaneo', '-e', 'POSTGRES_PASSWORD=kaneo', '-e', 'POSTGRES_DB=kaneo', POSTGRES);
  await until('postgres', () => docker('exec', `${RUN}-pg`, 'pg_isready', '-U', 'kaneo').includes('accepting'));
  // S3 shares Kaneo's network, on the same port inside and out: the presigned URL Kaneo signs, and the HEAD it makes
  // on finalize, both reach it at 127.0.0.1.
  docker('run', '-d', '--name', `${RUN}-kaneo`, '--network', RUN,
    '-p', `127.0.0.1:${kaneoPort}:5173`, '-p', `127.0.0.1:${s3Port}:${s3Port}`,
    ...kaneoEnv(url), '-e', 'DISABLE_REGISTRATION=false', '-e', 'DISABLE_WORKSPACE_CREATION=false',
    '-e', `S3_ENDPOINT=http://127.0.0.1:${s3Port}`, '-e', 'S3_BUCKET=temper', '-e', 'S3_FORCE_PATH_STYLE=true',
    '-e', 'S3_ACCESS_KEY_ID=live', '-e', 'S3_SECRET_ACCESS_KEY=live-not-a-secret', IMAGE);
  docker('run', '-d', '--name', `${RUN}-s3`, '--network', `container:${RUN}-kaneo`,
    '-e', `COM_ADOBE_TESTING_S3MOCK_HTTPPORT=${s3Port}`, '-e', 'COM_ADOBE_TESTING_S3MOCK_STORE_INITIALBUCKETS=temper', S3);
  await until('kaneo', async () => (await fetch(`${url}/api/health`)).ok);
  await until('s3', async () => (await fetch(`http://127.0.0.1:${s3Port}/temper`)).ok);

  // The first account to sign up is Kaneo's admin: the owner, as on a fresh server.
  const owner = await auth('sign-up/email', { body: OWNER });
  live.ownerId = owner.user.id;
  live.botId = (await auth('sign-up/email', { body: BOT })).user.id;
  // As on the rig, the bot's email is marked verified by hand.
  psql(`update "user" set email_verified = true where email = '${BOT.email}'`);
  const ownerSession = (await auth('sign-in/email', { body: OWNER })).token;
  live.ownerSession = ownerSession;
  live.workspaceId = (await auth('organization/create', { token: ownerSession, body: { name: 'Live', slug: `live-${RUN}` } })).id;
  live.otherWorkspaceId = (await auth('organization/create', { token: ownerSession, body: { name: 'Other', slug: `other-${RUN}` } })).id;
  const ownerKey = (await auth('api-key/create', { token: ownerSession, body: { name: 'owner live', expiresIn: 86400 } })).key;
  live.owner = createClient({ url, token: ownerKey });
});

after(() => {
  for (const name of ['s3', 'cloud', 'kaneo', 'pg']) {
    try { docker('rm', '-f', '-v', `${RUN}-${name}`); } catch { /* never started */ }
  }
  try { docker('network', 'rm', RUN); } catch { /* never made */ }
});

const login = () => ({ url, email: BOT.email, password: BOT.password });
const status = (err) => err?.status;

// A VM whose programs are fakes, and whose GitHub is in memory: only Kaneo is real.
function vmOf(options = {}) {
  const github = web({ repos: ['example/live'] }).fetch;
  return fakeVm({ ...options, fetch: (address, init) =>
    (String(address).startsWith('https://api.github.com/') ? github : fetch)(address, init) });
}
const sessionsOfBot = () => Number(psql(`select count(*) from session where user_id = '${live.botId}'`));

test('setup makes the project, the ai-snr-dev role with exactly the bot rights, and invites the bot', async () => {
  const made = await createProject(live.owner, { workspaceId: live.workspaceId, name: 'Live', slug: 'LIVE',
    github: 'example/live', bot: BOT.email });
  live.projectId = made.id;
  assert.deepEqual(made.bot, { roleCreated: true, invited: true });
  assert.deepEqual(made.addedColumns, ['Grilling', 'Ready', 'Testing', 'Blocked']);
  const roles = await live.owner.request('GET', `/auth/organization/list-roles?organizationId=${live.workspaceId}`);
  const role = roles.find((r) => r.role === BOT_ROLE);
  const permission = typeof role.permission === 'string' ? JSON.parse(role.permission) : role.permission;
  assert.deepEqual(permission, BOT_RIGHTS);
  const again = await linkProject(live.owner, live.projectId, { workspaceId: live.workspaceId, github: 'example/live',
    bot: BOT.email });
  assert.deepEqual(again.bot, { roleCreated: false, invited: false });
});

test("temper's check signs in before the bot is in a workspace, and leaves the invite to the watcher", async () => {
  const t = vmOf();
  const check = await kaneoCheck(t.vm, login());
  assert.equal(check.found, `Kaneo reachable, acting as ${BOT.name} (${BOT.email}); no board yet. Run /temper:setup in a `
    + 'repo to invite it');
  const invites = await withSession(login(), (s) => s.listInvites());
  assert.deepEqual(invites.map((i) => i.organizationId), [live.workspaceId]);
});

test('the watcher signs in, accepts the invite, and at start deletes only its own host\'s leftover keys', async () => {
  const ours = keyNames(HOST);
  const theirs = keyNames(`${HOST}-2`);
  const sid = randomUUID();
  const leftover = [ours.session('LIVE-1', sid), ours.watcher(Date.now() - 86_400_000)];
  const kept = ['my laptop', theirs.watcher(Date.now()), theirs.session('LIVE-1', sid)];
  await withSession(login(), async (s) => { for (const name of [...leftover, ...kept]) await s.createKey(name); });

  const lines = [];
  live.clock = Date.now();
  live.keysDir = mkdtempSync(join(tmpdir(), 'temper-live-keys-'));
  live.manager = keyManager({ login: login(), post: (line) => lines.push(line), secrets: [], keysDir: live.keysDir,
    host: HOST, now: () => live.clock, board: (projectId) => createBoard({ client: live.manager.client(), projectId }) });
  const { user } = await live.manager.start();
  assert.equal(user.id, live.botId);
  assert.ok(lines.includes(`watch: joined workspace ${live.workspaceId} as ${BOT_ROLE}`), lines.join('\n'));
  for (const name of leftover) assert.ok(lines.some((l) => l.startsWith(`watch: key — deleted ${name} `)), name);

  const names = await withSession(login(), async (s) => (await s.listKeys()).map((k) => k.name));
  assert.deepEqual(names.filter((n) => kept.includes(n)).sort(), [...kept].sort());
  assert.ok(!names.some((n) => leftover.includes(n)));
  assert.equal(names.filter((n) => ours.ours.test(n)).length, 1, names.join(', '));

  const { members } = await live.owner.request('GET', `/auth/organization/list-members?organizationId=${live.workspaceId}`);
  assert.equal(members.find((m) => m.userId === live.botId)?.role, BOT_ROLE);
  assert.deepEqual(await addBot(live.owner, live.workspaceId, BOT.email),
    { roleCreated: false, invited: false, role: BOT_ROLE });
});

test('the exact-rights check passes, names an extra task:delete, and finds every right missing outside the workspace',
  async () => {
    const bot = live.manager.client();
    assert.deepEqual(await checkRights(bot, live.workspaceId), { ok: true });
    const update = (permission) => auth('organization/update-role', { token: live.ownerSession,
      body: { organizationId: live.workspaceId, roleName: BOT_ROLE, data: { permission } } });
    await update({ ...BOT_RIGHTS, task: [...BOT_RIGHTS.task, 'delete'] });
    assert.deepEqual(await checkRights(bot, live.workspaceId), { ok: false, extra: ['task:delete'], missing: [] });
    await update(BOT_RIGHTS);
    assert.deepEqual(await checkRights(bot, live.workspaceId), { ok: true });
    const outside = await checkRights(bot, live.otherWorkspaceId);
    const every = Object.entries(BOT_RIGHTS).flatMap(([r, as]) => as.map((a) => `${r}:${a}`));
    assert.deepEqual(outside, { ok: false, extra: [], missing: every });
  });

test('as the bot: assign, move, comment, label, time entry, description and transcript upload', async () => {
  const ownerBoard = createBoard({ client: live.owner, projectId: live.projectId });
  const card = await ownerBoard.createCard({ type: 'story', title: 'Live card', description: 'Before.' });
  await ownerBoard.moveCard(card.id, 'Ready');
  live.card = card;

  const board = createBoard({ client: live.manager.client(), projectId: live.projectId });
  await board.assign(card.id, live.botId);
  await board.moveCard(card.id, 'In Progress', 'Started by the live check.');
  await board.comment(card.id, 'A comment from the bot.');
  await board.label(card.id, 'type:bug');
  const end = Date.now();
  await board.timeEntry(card.id, { start: end - 120_000, end, description: 'Live session' });
  await board.rewriteDescription(await board.getCard(card.id), (text) => `${text}\n\nAfter.`);
  const { url: link } = await board.upload(card.id, { name: 'transcript.jsonl.gz', bytes: gzipSync('{"live":true}\n') });

  const seen = await board.getCard(card.id);
  assert.equal(seen.column, 'In Progress');
  assert.equal(seen.assigneeId, live.botId);
  assert.ok(seen.labels.includes('type:bug'), JSON.stringify(seen.labels));
  assert.match(seen.description, /Before\.\n\nAfter\.$/);
  const said = (await board.comments(card.id)).map((c) => c.content);
  assert.ok(said.some((c) => c.endsWith('A comment from the bot.')), said.join('\n'));
  const [entry] = await board.timeEntries(card.id);
  assert.equal(entry.userId, live.botId);
  assert.equal(entry.description, 'Live session');
  assert.ok(link, 'the upload gave a link');

  const history = await board.history(card.id);
  const moves = history.filter((e) => e.type === 'status_changed');
  assert.ok(moves.some((e) => e.userId === live.botId), JSON.stringify(moves));
  const slugs = Object.fromEntries((await board.columns()).map((c) => [c.name, c.slug]));
  assert.equal(whoSaidGo(history, { readySlug: slugs.Ready, botId: live.botId }), live.ownerId);
  await board.assign(card.id, live.ownerId);
  assert.equal((await board.getCard(card.id)).assigneeId, live.ownerId);
});

test('as the bot: adding, renaming, reordering and deleting columns are refused', async () => {
  const board = createBoard({ client: live.manager.client(), projectId: live.projectId });
  const cols = await board.columns();
  const testing = cols.find((c) => c.name === 'Testing');
  await live.owner.request('PUT', `/column/${testing.id}`, { name: 'QA' });
  await live.owner.request('POST', `/column/${live.projectId}`, { name: 'To Do', isFinal: false });
  await assert.rejects(board.ensureColumns(), (err) => status(err) === 403);
  await assert.rejects(board.deleteTodo(), (err) => status(err) === 403);
  await assert.rejects(live.manager.client().request('PUT', `/column/reorder/${live.projectId}`,
    { columns: cols.map((c, position) => ({ id: c.id, position: cols.length - position })) }), (err) => status(err) === 403);
  const owner = createBoard({ client: live.owner, projectId: live.projectId });
  await owner.ensureColumns();
  assert.deepEqual(await owner.deleteTodo(), { deleted: 'To Do' });
});

test('columns-check reports and columns-fix arranges real boards, without touching a card', async () => {
  const workspaceId = live.workspaceId;
  const make = async (name) => (await live.owner.request('POST', '/project',
    { name, workspaceId, icon: 'Layout', slug: `${name}-${RUN}`.toLowerCase().slice(0, 24) })).id;
  const [plain, reversed] = [await make('Layout A'), await make('Layout B')];
  const boardOf = (projectId, client = live.owner) => createBoard({ client, projectId, workspaceId });
  const addCard = async (projectId, title, column) => {
    const slug = (await boardOf(projectId).columns()).find((c) => c.name === column).slug;
    await live.owner.request('POST', `/task/${projectId}`, { title, description: `${title} body`, priority: 'no-priority', status: slug });
  };
  await addCard(plain, 'one', 'To Do');
  await addCard(plain, 'two', 'In Progress');
  await boardOf(reversed).ensureColumns();
  const ours = await boardOf(reversed).columns();
  await live.owner.request('PUT', `/column/reorder/${reversed}`,
    { columns: ours.map((c, i) => ({ id: c.id, position: ours.length - i })) });
  await addCard(reversed, 'three', COLUMNS[0]);

  const snapshot = async (projectId) => ({
    columns: await boardOf(projectId).columns(),
    cards: await boardOf(projectId).listCards(),
  });
  const before = { [plain]: await snapshot(plain), [reversed]: await snapshot(reversed) };
  const mine = (entries) => [plain, reversed].map((id) => entries.find((e) => e.id === id));
  const unchanged = async () => {
    for (const id of [plain, reversed]) assert.deepEqual((await snapshot(id)).columns, before[id].columns);
  };

  const [checkedPlain, checkedReversed] = mine(await checkBoards(live.owner, workspaceId));
  assert.deepEqual(checkedPlain.renameTodo, { cards: 1 });
  assert.equal(checkedPlain.missing.length, 4);
  assert.deepEqual(checkedReversed.missing, []);
  assert.equal(checkedReversed.wrongOrder, true);
  await unchanged();

  for (const entry of mine(await fixBoards(live.manager.client(), workspaceId, [plain, reversed]))) {
    assert.ok(entry.error, `${entry.name} should have failed for the bot`);
  }
  await unchanged();

  for (const entry of mine(await fixBoards(live.owner, workspaceId, [plain, reversed]))) assert.equal(entry.changed, true);
  for (const entry of mine(await checkBoards(live.owner, workspaceId))) assert.equal(entry.ok, true);

  for (const id of [plain, reversed]) {
    const after = await snapshot(id);
    assert.deepEqual(after.columns.toSorted((a, b) => a.position - b.position).map((c) => c.name), COLUMNS);
    const view = (cards) => cards.map(({ id: cardId, title, description, labels, column }) =>
      ({ cardId, title, description, labels, column: column === 'To Do' ? 'Backlog' : column }));
    assert.deepEqual(view(after.cards), view(before[id].cards));
  }
});

test('the watcher and session keys swap, and every key is deleted at the end', async () => {
  const keyOf = (file) => /^key=(.+)$/m.exec(readFileSync(file, 'utf8'))[1];
  const works = async (key) => (await fetch(`${url}/api/workspace`, { headers: { authorization: `Bearer ${key}` } })).status;
  const sessionId = randomUUID();
  const { file, record } = await live.manager.sessionKey({ ticket: 'LIVE-1', sessionId, projectId: live.projectId });
  assert.equal(record.name, keyNames(HOST).session('LIVE-1', sessionId));
  const first = keyOf(file);
  assert.equal(await works(first), 200);

  live.clock += SWAP_AFTER_MS + 60_000;
  assert.equal(await live.manager.maybeSwapWatcherKey(), true);
  assert.deepEqual(await checkRights(live.manager.client(), live.workspaceId), { ok: true });
  const swapped = await live.manager.maybeSwapSessionKey(sessionId);
  assert.ok(swapped);
  const second = keyOf(file);
  assert.notEqual(second, first);
  assert.equal(await works(first), 401);
  assert.equal(await works(second), 200);
  const said = (await createBoard({ client: live.owner, projectId: live.projectId }).comments(live.card.id))
    .map((c) => c.content);
  assert.ok(said.some((c) => c.includes('Key swapped')), said.join('\n'));

  const used = await live.manager.endSession(sessionId);
  assert.equal(used.length, 2);
  assert.ok(used.every((k) => k.deletedAt), JSON.stringify(used));
  assert.equal(await works(second), 401);
  await live.manager.stop();
  const left = await withSession(login(), async (s) => (await s.listKeys()).map((k) => k.name));
  assert.ok(!left.some((n) => keyNames(HOST).ours.test(n)), left.join(', '));
});

test("a bot already in a workspace as a plain member is reported, changed to ai-snr-dev on request, and an owner's role never",
  async () => {
    const team = (await auth('organization/create', { token: live.ownerSession,
      body: { name: 'Team', slug: `team-${RUN}` } })).id;
    await live.owner.request('POST', '/auth/organization/invite-member',
      { organizationId: team, email: BOT.email, role: 'member' });
    const botSession = (await auth('sign-in/email', { body: BOT })).token;
    const invitation = (await auth('organization/list-user-invitations', { token: botSession }))
      .find((i) => i.organizationId === team);
    await auth('organization/accept-invitation', { token: botSession, body: { invitationId: invitation.id } });
    const roleOf = async (userId) => (await live.owner.request('GET',
      `/auth/organization/list-members?organizationId=${team}`)).members.find((m) => m.userId === userId)?.role;

    assert.deepEqual(await addBot(live.owner, team, BOT.email), { roleCreated: true, invited: false, role: 'member' });
    assert.equal(await roleOf(live.botId), 'member');
    const bot = createClient({ url, token: (await auth('api-key/create', { token: botSession,
      body: { name: 'team live', expiresIn: 86400 } })).key });
    assert.equal((await checkRights(bot, team)).ok, false);

    assert.deepEqual(await setBotRole(live.owner, team, BOT.email),
      { role: BOT_ROLE, previousRole: 'member', changed: true });
    assert.equal(await roleOf(live.botId), BOT_ROLE);
    assert.deepEqual(await checkRights(bot, team), { ok: true });
    assert.deepEqual(await setBotRole(live.owner, team, BOT.email), { role: BOT_ROLE, changed: false });

    await assert.rejects(setBotRole(live.owner, team, OWNER.email), /never changes an owner's role/);
    assert.equal(await roleOf(live.ownerId), 'owner');
    // Kaneo itself refuses to take the last owner's role away, had temper asked.
    const ownerMember = (await live.owner.request('GET', `/auth/organization/list-members?organizationId=${team}`))
      .members.find((m) => m.userId === live.ownerId);
    await assert.rejects(live.owner.request('POST', '/auth/organization/update-member-role',
      { organizationId: team, memberId: ownerMember.id, role: BOT_ROLE }),
    (err) => err.code === 'YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER');
    assert.equal(await roleOf(live.ownerId), 'owner');
  });

test("a session's own token reads the projects as a key does, until its sign-out ends it", async () => {
  const read = async (token) => {
    const res = await fetch(`${url}/api/project?workspaceId=${live.workspaceId}`,
      { headers: { authorization: `Bearer ${token}` } });
    return [res.status, res.ok ? (await res.json()).map((p) => p.id) : null];
  };
  const before = sessionsOfBot();
  const token = await withSession(login(), async (s) => {
    const [status, ids] = await read(s.token);
    const all = await live.owner.request('GET', `/project?workspaceId=${live.workspaceId}`);
    assert.deepEqual([status, ids], [200, all.map((p) => p.id)]);
    assert.ok(ids.includes(live.projectId));
    return s.token;
  });
  assert.deepEqual(await read(token), [401, null]);
  assert.equal(sessionsOfBot(), before);
});

test('a project the bot is not let into answers as one that is not there, so prune can not tell them apart', async () => {
  const hidden = await createProject(live.owner, { workspaceId: live.otherWorkspaceId, name: 'Hidden', slug: 'HID',
    github: 'example/hidden' });
  const answers = await withSession(login(), async ({ token }) => {
    const bot = createClient({ url, token });
    const answer = (id) => bot.request('GET', `/project/${id}`).then(() => 'read', (err) => [err.status, err.code, err.message]);
    return [await answer(hidden.id), await answer('aaaaaaaaaaaaaaaaaaaaaaaa'), await answer(live.projectId)];
  });
  assert.deepEqual(answers, [[404, 'NOT_FOUND', 'Project not found'], [404, 'NOT_FOUND', 'Project not found'], 'read']);
});

test('an email typed with capitals signs in, and comes back in lower case', async () => {
  const check = await kaneoCheck(vmOf().vm, { ...login(), email: BOT.email.toUpperCase() });
  assert.deepEqual([check.result, check.account], ['ok', BOT.email]);
});

test('Ctrl-C and a Kaneo that gets too slow leave no session behind', async () => {
  const before = sessionsOfBot();
  for (const late of [false, true]) {
    const t = vmOf();
    const { fetch: real } = t.vm;
    t.vm.fetch = (address, init) => {
      if (!String(address).endsWith('/api/workspace')) return real(address, init);
      if (!late) setTimeout(() => t.cancel(), 20);
      return new Promise((_, reject) => { init.signal.addEventListener('abort', () => reject(init.signal.reason)); });
    };
    const checking = kaneoCheck(t.vm, login());
    if (late) assert.match((await checking).found, /no answer in 8 s$/);
    else await assert.rejects(checking, { name: 'Cancelled' });
    assert.equal(sessionsOfBot(), before);
  }
});

test('what stops a sign-in is told apart: the password, an unverified email, an address Kaneo does not trust', async () => {
  const found = async (changes = {}) => {
    const { vm } = vmOf();
    const { result, refused, found: said, fix } = await kaneoCheck(vm, { ...login(), ...changes });
    return { result, refused: refused ?? false, said, fix };
  };
  const wrong = `Kaneo refused the sign-in as ${BOT.email}: the email or the password is wrong`;
  assert.deepEqual(await found({ password: 'not-the-password' }),
    { result: 'broken', refused: true, said: wrong, fix: undefined });
  const elsewhere = url.replace('127.0.0.1', 'localhost');
  const untrusted = await found({ url: elsewhere });
  assert.equal(untrusted.said, `Kaneo doesn't trust the address ${elsewhere}`);
  assert.match(untrusted.fix, /KANEO_CLIENT_URL or KANEO_API_URL/);

  // As an admin who asks for verified emails. Kaneo keeps that setting for 5 seconds.
  psql("insert into instance_settings (id, require_email_verification) values ('instance', true) "
    + 'on conflict (id) do update set require_email_verification = true');
  psql(`update "user" set email_verified = false, email_verification_required = true where id = '${live.botId}'`);
  try {
    await until('Kaneo to ask for a verified email', async () => (await found()).result === 'broken', 20_000);
    assert.deepEqual(await found(), { result: 'broken', refused: false,
      said: `${BOT.email} isn't marked verified in Kaneo, so Kaneo won't sign it in`,
      fix: "mark it verified in Kaneo's admin panel" });
    assert.equal((await found({ password: 'not-the-password' })).said, wrong);
  } finally {
    psql(`update "user" set email_verified = true where id = '${live.botId}'`);
  }
  assert.equal((await found()).result, 'ok');
});

test('temper install, then rotate with a password changed in Kaneo, against the real thing', async () => {
  const before = sessionsOfBot();
  const programs = { gh: knows({ ...GH,
    'auth token --hostname github.com': '/bin/cat "$HOME/gh-token" 2>/dev/null || exit 1',
    'auth login --hostname github.com --with-token --insecure-storage': '/bin/cat > "$HOME/gh-token"' }) };
  const next = `bot-${randomBytes(8).toString('hex')}`;
  const answers = [url, BOT.email, 'not-the-password', BOT.password, 'github_pat_made_up', next, next];
  const t = vmOf({ programs, answers });
  assert.equal(await main(['install'], t.vm), 0, t.output());
  assert.match(t.output(), /the email or the password is wrong\n[^]*✓ signed in as AI Snr Dev, 1 linked board\n/);
  assert.equal(readFileSync(botFile(t.home), 'utf8'), `url=${url}\nemail=${BOT.email}\npassword=${BOT.password}\n`);

  assert.equal(await main(['rotate', 'kaneo', '--now'], t.vm), 1, 'before the password is changed in Kaneo');
  const { token } = await auth('sign-in/email', { body: BOT });
  await auth('change-password', { token, body: { currentPassword: BOT.password, newPassword: next } });
  BOT.password = next;
  assert.equal(await main(['rotate', 'kaneo', '--now'], t.vm), 0, t.output());
  assert.equal(readFileSync(botFile(t.home), 'utf8'), `url=${url}\nemail=${BOT.email}\npassword=${next}\n`);
  assert.equal(existsSync(`${botFile(t.home)}.tmp`), false);
  assert.ok(!t.output().includes('bot-') && !t.output().includes('not-the-password'), t.output());
  assert.equal(sessionsOfBot(), before + 1, 'only the one this test signed in itself');
});

test("temper uninstall deletes this host's keys and no others, and leaves no session", async () => {
  const before = sessionsOfBot();
  const ours = keyNames(hostname());
  const theirs = keyNames(`${hostname()}-2`);
  const gone = [ours.session('LIVE-1', randomUUID()), ours.watcher(Date.now())];
  const kept = ['my desktop', theirs.watcher(Date.now() - 60_000), theirs.session('LIVE-1', randomUUID())];
  await withSession(login(), async (s) => { for (const name of [...gone, ...kept]) await s.createKey(name); });
  const t = vmOf({ answers: [''], programs: { docker: GONE } });
  installed(t.home);
  saveBot(t.home, login());
  assert.equal(await main(['uninstall'], t.vm), 0, t.output());
  assert.match(t.output(), /^Removed the watcher's service, which was stopped\.\nDeleted the watcher's 2 keys in Kaneo\.\n/);
  const names = await withSession(login(), async (s) => (await s.listKeys()).map((k) => k.name));
  assert.deepEqual(names.filter((name) => gone.includes(name)), []);
  assert.deepEqual(names.filter((name) => kept.includes(name)).sort(), [...kept].sort());
  assert.equal(sessionsOfBot(), before);
  assert.ok(existsSync(botFile(t.home)));
  assert.ok(!t.output().includes(BOT.password));
});

test('a Kaneo that limits sign-ins takes 3 in 10 seconds, and the check then says it can not tell', async () => {
  const port = await freePort();
  const address = `http://127.0.0.1:${port}`;
  docker('run', '-d', '--name', `${RUN}-cloud`, '--network', RUN, '-p', `127.0.0.1:${port}:5173`, ...kaneoEnv(address),
    '-e', 'KANEO_CLOUD=true', IMAGE);
  await until('the limited kaneo', async () => (await fetch(`${address}/api/health`)).ok);
  const results = [];
  for (let i = 0; i < 4; i += 1) results.push(await kaneoCheck(vmOf().vm, { ...login(), url: address }));
  assert.deepEqual(results.map((c) => c.result), ['ok', 'ok', 'ok', 'warning']);
  assert.equal(results[3].found, "can't tell whether AI Snr Dev can sign in: Kaneo is limiting sign-ins");
  assert.equal(results[3].refused, undefined);
});

test('a key gets 100 requests a minute: the 101st is 429 RATE_LIMITED with Retry-After 60', async () => {
  const session = (await auth('sign-in/email', { body: OWNER })).token;
  const { key } = await auth('api-key/create', { token: session, body: { name: 'rate live', expiresIn: 86400 } });
  const answers = [];
  for (let i = 0; i < 101; i += 1) {
    const res = await fetch(`${url}/api/workspace`, { headers: { authorization: `Bearer ${key}` } });
    answers.push({ status: res.status, retryAfter: res.headers.get('retry-after'), body: res.ok ? null : await res.json() });
  }
  assert.ok(answers.slice(0, 100).every((a) => a.status === 200), JSON.stringify(answers.filter((a) => a.status !== 200)));
  assert.deepEqual(answers[100], { status: 429, retryAfter: '60', body: { message: 'Rate limit exceeded', code: 'RATE_LIMITED' } });
});
