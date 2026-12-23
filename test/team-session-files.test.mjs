import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, before, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { UploadRefused } from '../lib/board.ts';
import { KaneoError } from '../lib/kaneo.ts';
import { statePaths } from '../lib/paths.ts';
import { sourceCopiesDir } from '../lib/team/core/card-files.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { sessionFiles } from '../lib/team/session-files.ts';
import { bootBoard } from './helpers/board-fixture.mjs';
import { makeRepo } from './helpers/git-fixture.mjs';
import { sealProcessEnv } from './helpers/hermetic.mjs';

const SECRET = 'pa"ss-SECRET-word';
const SLUG = 'export-csv';
const SOURCES = sourceCopiesDir(SLUG);
const PDF = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0xfe, 0x80, 0xc3, 0x28, 0x0d, 0x0a]);
const LINES = [
  { type: 'user', timestamp: '2026-12-23T12:00:00.000Z', message: { role: 'user', content: 'go' } },
  { type: 'assistant', timestamp: '2026-12-23T12:00:01.000Z',
    message: { role: 'assistant', model: 'm', content: [{ type: 'text', text: `found ${SECRET}` }] } },
];
const LOG = LINES.map((line) => `${JSON.stringify(line)}\n`).join('');

let fake;

before(sealProcessEnv);
afterEach(async () => {
  await fake?.close();
  fake = undefined;
});

async function setUp({ role = 'engineer', log = LOG, stderr = '', sources = {}, limits = {} } = {}) {
  const booted = await bootBoard('tok', { prefix: 'temper-session-files-', events: () => {} });
  const { board, home, base, project } = booted;
  fake = booted.fake;
  const sessionId = randomUUID();
  const posts = [];
  const paths = statePaths(home);
  const options = {
    home, env: { HOME: home }, paths, now: Date.now, secrets: () => [SECRET], post: (line) => posts.push(line),
    limits: { uploadLimitBytes: 10 * 1024 * 1024, treeLimitBytes: 10 * 1024 * 1024, ...limits },
  };
  const committed = Object.entries(sources).map(([name, content]) => [`${SOURCES}${name}`, content]);
  const worktree = makeRepo(join(base, 'clone'), { files: { 'README.md': 'x\n', ...Object.fromEntries(committed) } });
  const transcript = join(home, '.claude', 'projects', 'p', `${sessionId}.jsonl`);
  mkdirSync(dirname(transcript), { recursive: true });
  if (log !== null) writeFileSync(transcript, log);
  mkdirSync(paths.cards, { recursive: true });
  const local = roleSessionFiles(options, sessionId);
  writeFileSync(local.stderr, stderr);
  writeFileSync(local.snapshots, '{}\n');
  const card = { id: fake.state.addTask({ projectId: project.id, column: 'Ready' }).id, ticket: 'KAN-1' };
  const kept = join(paths.state, 'transcripts', 'KAN-1', `${sessionId}.jsonl`);
  const order = { invocation: { ticket: 'KAN-1', slug: SLUG, role, sessionId }, model: 'Sonnet', worktree };
  return { files: sessionFiles(options, board, card), sessionId, posts, transcript, local, kept, order, worktree };
}

const uploads = () => fake.state.uploads;
const names = () => uploads().map(({ filename }) => filename);
const uploaded = () => uploads().map(({ filename, url }) => ({ name: filename, url }));
const bytesOf = (name) => {
  const found = uploads().filter(({ filename }) => filename === name);
  assert.equal(found.length, 1, name);
  return found[0].bytes;
};
const textOf = (name) => bytesOf(name).toString('utf8');
const joined = (pattern) =>
  gunzipSync(Buffer.concat(uploads().filter(({ filename }) => pattern.test(filename)).map(({ bytes }) => bytes)));

function refuseStorageAfter(count) {
  Object.defineProperty(fake.state, 'storageRefusal', {
    configurable: true,
    get: () => (uploads().length >= count ? 503 : null),
  });
}
const acceptStorage = () => Object.defineProperty(fake.state, 'storageRefusal', { value: null });

test('the readable log, the raw log and stderr are attached, without the secret', async () => {
  const { files, order, sessionId, posts, kept } = await setUp({ stderr: `failed with ${SECRET}\n` });
  const links = await files.attachHistory(order);
  assert.deepEqual(names(), [`${sessionId}.log.md`, `${sessionId}.jsonl.gz`, `${sessionId}.stderr.log`]);
  assert.deepEqual(links, uploaded());
  assert.match(textOf(`${sessionId}.log.md`), /found \[redacted\]/);
  assert.match(gunzipSync(bytesOf(`${sessionId}.jsonl.gz`)).toString(), /"found \[redacted\]"/);
  assert.equal(textOf(`${sessionId}.stderr.log`), 'failed with ***\n');
  assert.equal(readFileSync(kept, 'utf8'), LOG);
  assert.deepEqual(posts, []);
});

test('an empty stderr is not attached', async () => {
  const { files, order, sessionId } = await setUp();
  await files.attachHistory(order);
  assert.deepEqual(names(), [`${sessionId}.log.md`, `${sessionId}.jsonl.gz`]);
});

test('each file is attached once, though a later one fails and the call is made again', async () => {
  const { files, order, sessionId, local, transcript } = await setUp({ stderr: 'oops\n' });
  refuseStorageAfter(2);
  await assert.rejects(files.attachHistory(order), (err) => err instanceof UploadRefused && err.status === 503);
  await assert.rejects(files.attachHistory(order), UploadRefused);
  for (const file of [local.stderr, local.snapshots, transcript]) assert.ok(existsSync(file), file);
  acceptStorage();
  const links = await files.attachHistory(order);
  assert.deepEqual(names(), [`${sessionId}.log.md`, `${sessionId}.jsonl.gz`, `${sessionId}.stderr.log`]);
  assert.deepEqual(links, uploaded());
  assert.deepEqual(await files.attachHistory(order), links);
  assert.equal(uploads().length, 3);
});

test("Kaneo's own error is thrown as it is", async () => {
  const { files, order } = await setUp();
  fake.state.uploadFails = true;
  await assert.rejects(files.attachHistory(order), (err) => err instanceof KaneoError && err.status === 500);
});

test('the start message is attached once, without the secret', async () => {
  const { files, sessionId } = await setUp();
  const session = { sessionId, startMessage: `# Engineer\nuse ${SECRET}\n` };
  const links = await files.attachStartMessage(session);
  assert.equal(textOf(`${sessionId}.start-message.md`), '# Engineer\nuse ***\n');
  assert.deepEqual(links, uploaded());
  assert.deepEqual(await files.attachStartMessage(session), links);
  assert.equal(uploads().length, 1);
});

test("a Researcher's committed sources are attached as committed, without the secret", async () => {
  const { files, order, worktree } = await setUp({
    role: 'researcher',
    log: null,
    sources: { 'a page.html': `<p>é ${SECRET}</p>\n`, 'deep/paper.pdf': PDF, 'empty.html': '' },
  });
  writeFileSync(join(worktree, SOURCES, 'a page.html'), 'changed');
  writeFileSync(join(worktree, SOURCES, 'new.html'), 'not committed');
  const links = await files.attachHistory(order);
  assert.deepEqual(names(), ['a page.html', 'deep/paper.pdf']);
  assert.deepEqual(links, uploaded());
  assert.equal(textOf('a page.html'), '<p>é ***</p>\n');
  assert.deepEqual(bytesOf('deep/paper.pdf'), PDF);
});

test('an empty source, which Kaneo refuses, is a note', async () => {
  const { files, order, posts } = await setUp({ role: 'researcher', sources: { 'empty.html': '' } });
  await files.attachHistory(order);
  assert.deepEqual(posts, ['KAN-1 researcher: note — the source copy empty.html is empty, so it is not attached']);
});

test("another role's session does not attach the Researcher's sources again", async () => {
  const { files, order, sessionId } = await setUp({ role: 'architect', sources: { 'page.html': 'x' } });
  await files.attachHistory(order);
  assert.deepEqual(names(), [`${sessionId}.log.md`, `${sessionId}.jsonl.gz`]);
});

test('a session with no log gives no links and one note', async () => {
  const { files, order, sessionId, posts } = await setUp({ log: null });
  assert.deepEqual(await files.attachHistory(order), []);
  assert.deepEqual(await files.attachHistory(order), []);
  assert.deepEqual(posts, [`KAN-1 engineer: note — session ${sessionId} left no log to attach`]);
});

test('a log that is not a regular file is a note, and stderr is still attached', async () => {
  const { files, order, sessionId, posts, transcript } = await setUp({ log: null, stderr: 'oops\n' });
  execFileSync('mkfifo', [transcript]);
  await files.attachHistory(order);
  assert.deepEqual(names(), [`${sessionId}.stderr.log`]);
  assert.deepEqual(posts, [
    `KAN-1 engineer: note — the log of session ${sessionId} is not attached: ${transcript} is not a regular file`,
  ]);
});

test('a stderr file swapped for a link to another file is a note, and that file stays off the card', async () => {
  const { files, order, sessionId, posts, local, worktree } = await setUp();
  rmSync(local.stderr);
  symlinkSync(join(worktree, 'README.md'), local.stderr);
  await files.attachHistory(order);
  assert.deepEqual(names(), [`${sessionId}.log.md`, `${sessionId}.jsonl.gz`]);
  assert.deepEqual(posts, [
    `KAN-1 engineer: note — the stderr of session ${sessionId} is not attached: ${local.stderr} is not a regular file`,
  ]);
});

test('a log too large to read leaves the raw log attached and says why', async () => {
  const { files, order, sessionId, posts } = await setUp({ limits: { treeLimitBytes: 10 } });
  await files.attachHistory(order);
  assert.deepEqual(names(), [`${sessionId}.jsonl.gz`]);
  assert.equal(posts.length, 1);
  assert.match(posts[0], /^KAN-1 engineer: note — the readable log of session \S+ is not attached: .*too large to read/);
});

test('an oversized log, stderr and source are split into parts that join back', async () => {
  const uploadLimitBytes = 200 * 1024;
  const long = randomBytes(300 * 1024).toString('base64');
  const page = randomBytes(300 * 1024);
  const log = `${LOG}${JSON.stringify({ ...LINES[1], message: { ...LINES[1].message, content: [{ type: 'text', text: long }] } })}\n`;
  const { files, order } = await setUp({
    role: 'researcher', log, stderr: long, sources: { 'paper.pdf': page }, limits: { uploadLimitBytes },
  });
  await files.attachHistory(order);
  for (const { filename, bytes } of uploads()) assert.ok(bytes.length <= uploadLimitBytes, filename);
  assert.ok(names().some((name) => /\.log\.part2of\d\.md$/.test(name)));
  assert.match(joined(/\.jsonl\.part/).toString(), /found \[redacted\]/);
  assert.equal(joined(/\.stderr\.log\.part/).toString(), long);
  assert.deepEqual(joined(/^paper\.pdf\.part/), page);
});

test('deleting the local copies keeps the kept transcript, and is fine with none left', async () => {
  const { files, order, sessionId, local, kept } = await setUp({ stderr: 'oops\n' });
  await files.attachHistory(order);
  files.deleteLocalCopies(sessionId);
  files.deleteLocalCopies(sessionId);
  assert.equal(existsSync(local.stderr), false);
  assert.equal(existsSync(local.snapshots), false);
  assert.equal(readFileSync(kept, 'utf8'), LOG);
});
