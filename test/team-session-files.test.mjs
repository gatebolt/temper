import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, before, describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { UploadRefused } from '../lib/board.ts';
import { KaneoError } from '../lib/kaneo.ts';
import { statePaths } from '../lib/paths.ts';
import { screenshotsDir, sourceCopiesDir } from '../lib/team/core/card-files.ts';
import { NO_CONTEXT } from '../lib/team/core/context-size.ts';
import { attachedSessions } from '../lib/team/core/ticket/attached-sessions.ts';
import { ticketComments } from '../lib/team/core/ticket/comments.ts';
import { newStory } from '../lib/team/core/ticket/story.ts';
import { roleSessionFiles } from '../lib/team/role-command.ts';
import { saveRole } from '../lib/team/role-steps.ts';
import { sessionFiles } from '../lib/team/session-files.ts';
import { commitFiles } from './helpers/card-repo.mjs';
import { bootBoard } from './helpers/board-fixture.mjs';
import { makeRepo } from './helpers/git-fixture.mjs';
import { sealProcessEnv } from './helpers/hermetic.mjs';

const SECRET = 'pa"ss-SECRET-word';
const SLUG = 'export-csv';
const SOURCES = sourceCopiesDir(SLUG);
const SHOTS = screenshotsDir(SLUG);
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
    limits: { uploadLimitBytes: 10 * 1024 * 1024, treeLimitBytes: 10 * 1024 * 1024, contextTokens: 200_000, ...limits },
  };
  const committed = Object.entries(sources).map(([name, content]) => [`${SOURCES}${name}`, content]);
  const worktree = makeRepo(join(base, 'clone'), { files: { 'README.md': 'x\n', ...Object.fromEntries(committed) } });
  const transcript = join(home, '.claude', 'projects', 'p', `${sessionId}.jsonl`);
  mkdirSync(dirname(transcript), { recursive: true });
  if (log !== null) writeFileSync(transcript, log);
  const subagents = join(dirname(transcript), sessionId, 'subagents');
  mkdirSync(subagents, { recursive: true });
  mkdirSync(paths.cards, { recursive: true });
  const local = roleSessionFiles(options, sessionId);
  writeFileSync(local.stderr, stderr);
  writeFileSync(local.snapshots, '{}\n');
  const card = { id: fake.state.addTask({ projectId: project.id, column: 'Ready' }).id, ticket: 'KAN-1' };
  const kept = join(paths.state, 'transcripts', 'KAN-1', `${sessionId}.jsonl`);
  const order = { invocation: { ticket: 'KAN-1', slug: SLUG, role, sessionId }, model: 'Sonnet', worktree };
  return { options, card, files: sessionFiles(options, board, card), sessionId, posts, transcript, subagents, local, kept, order, worktree };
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

function answerStorage(statusFor) {
  const nameSent = () => [...fake.state.pendingUploads.keys()].at(-1);
  Object.defineProperty(fake.state, 'storageRefusal', { configurable: true, get: () => statusFor(nameSent()) });
}
const refuse = (ending, status) => answerStorage((name) => (name.endsWith(ending) ? status : null));
const acceptStorage = () => answerStorage(() => null);
const missingFile = (name, reason, keptAt, refused = false) => ({ name, reason, keptAt, refused });
const noteOf = ({ name, reason }) => `KAN-1 watch: note — ${name} is not attached: ${reason}`;

test('the readable log, the raw log and stderr are attached, without the secret', async () => {
  const { files, order, sessionId, posts, kept } = await setUp({ stderr: `failed with ${SECRET}\n` });
  const { links, missing } = await files.attachHistory(order);
  assert.deepEqual(names(), [`${sessionId}.log.md`, `${sessionId}.jsonl.gz`, `${sessionId}.stderr.log`]);
  assert.deepEqual(links, uploaded());
  assert.deepEqual(missing, []);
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
  refuse('.stderr.log', 503);
  await assert.rejects(files.attachHistory(order), (err) => err instanceof UploadRefused && err.status === 503);
  await assert.rejects(files.attachHistory(order), UploadRefused);
  for (const file of [local.stderr, local.snapshots, transcript]) assert.ok(existsSync(file), file);
  acceptStorage();
  const attached = await files.attachHistory(order);
  assert.deepEqual(names(), [`${sessionId}.log.md`, `${sessionId}.jsonl.gz`, `${sessionId}.stderr.log`]);
  assert.deepEqual(attached, { links: uploaded(), missing: [] });
  assert.deepEqual(await files.attachHistory(order), attached);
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
  const attached = await files.attachStartMessage(session);
  assert.equal(textOf(`${sessionId}.start-message.md`), '# Engineer\nuse ***\n');
  assert.deepEqual(attached, { links: uploaded(), missing: [] });
  assert.deepEqual(await files.attachStartMessage(session), attached);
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
  const { links } = await files.attachHistory(order);
  assert.deepEqual(names(), ['source-a page.html', 'source-deep/paper.pdf']);
  assert.deepEqual(links, uploaded());
  assert.equal(textOf('source-a page.html'), '<p>é ***</p>\n');
  assert.deepEqual(bytesOf('source-deep/paper.pdf'), PDF);
});

test("a source named as a session's log, or as a link, never passes as one on the card", async () => {
  const forged = `${randomUUID()}.jsonl.gz`;
  const { files, order, sessionId } = await setUp({ role: 'researcher', sources: { [forged]: 'x', 'a](x)': 'x' } });
  const { links } = await files.attachHistory(order);
  assert.deepEqual(names().slice(2).sort(), [`source-${forged}`, 'source-a](x)'].sort());
  const reports = [{ at: 0, from: 'the Researcher', text: null, ending: [], links }];
  const comments = ticketComments({ ...newStory(0), reports }, 9_900).map(({ text }) => text);
  assert.ok(comments.join('\n').includes('[source-a\\](x)]('), comments.join('\n'));
  assert.deepEqual(attachedSessions(comments).map(({ id }) => id), [sessionId]);
});

test('an empty source, which Kaneo refuses, is missing', async () => {
  const { files, order, posts, worktree } = await setUp({ role: 'researcher', sources: { 'empty.html': '' } });
  const { missing } = await files.attachHistory(order);
  assert.deepEqual(missing, [missingFile('source-empty.html', 'it is empty', join(worktree, SOURCES, 'empty.html'))]);
  assert.deepEqual(posts, missing.map(noteOf));
});

test("another role's session does not attach the Researcher's sources again", async () => {
  const { files, order, sessionId } = await setUp({ role: 'architect', sources: { 'page.html': 'x' } });
  await files.attachHistory(order);
  assert.deepEqual(names(), [`${sessionId}.log.md`, `${sessionId}.jsonl.gz`]);
});

const NOTES = `.scratch/${SLUG}/research/quotes.md`;

async function attachNotes(named, committed = { [NOTES]: `use ${SECRET}\n` }) {
  const t = await setUp({ role: 'researcher' });
  commitFiles(t.worktree, committed);
  return { ...t, ...(await t.files.attachHistory(t.order, [named])) };
}

test("the Researcher's notes are attached as committed, without the secret", async () => {
  const { worktree, order, files } = await setUp({ role: 'researcher', sources: { 'page.html': 'x' } });
  commitFiles(worktree, { [NOTES]: `use ${SECRET}\n` });
  writeFileSync(join(worktree, NOTES), 'changed');
  const { links, missing } = await files.attachHistory(order, [NOTES]);
  assert.deepEqual(names().slice(2), ['source-page.html', 'source-quotes.md']);
  assert.deepEqual(links, uploaded());
  assert.deepEqual(missing, []);
  assert.equal(textOf('source-quotes.md'), 'use ***\n');
});

test("notes named as a session's log, or as a link, never pass as one on the card", async () => {
  const forged = `${randomUUID()}.log.md`;
  const { sessionId, links } = await attachNotes(`.scratch/${SLUG}/research/${forged}`, { [`.scratch/${SLUG}/research/${forged}`]: 'x' });
  assert.equal(names().at(-1), `source-${forged}`);
  const reports = [{ at: 0, from: 'the Researcher', text: null, ending: [], links }];
  const comments = ticketComments({ ...newStory(0), reports }, 9_900).map(({ text }) => text);
  assert.deepEqual(attachedSessions(comments).map(({ id }) => id), [sessionId]);
});

for (const [what, named, name, reason] of [
  ['that are not committed', `.scratch/${SLUG}/research/gone.md`, 'source-gone.md', 'it is not committed'],
  ['outside the research folder', 'README.md', 'source-README.md', `it is not in .scratch/${SLUG}/research/`],
  ['that lead out of the research folder', `.scratch/${SLUG}/research/../../../README.md`, 'source-README.md', `it is not in .scratch/${SLUG}/research/`],
]) {
  test(`notes ${what} are missing, with the reason`, async () => {
    const { worktree, missing } = await attachNotes(named);
    assert.deepEqual(missing, [missingFile(name, reason, join(worktree, named))]);
    assert.equal(names().length, 2);
  });
}

for (const secret of ['pass/word', 'pass//word', 'pass/./word', 'pass/x/../word']) {
  test(`notes that are missing, with the secret ${secret} in their path, are named without any part of it`, async () => {
    const { options, order, files, worktree } = await setUp({ role: 'researcher' });
    options.secrets = () => [secret];
    const { missing } = await files.attachHistory(order, [`.scratch/${SLUG}/research/${secret}.md`]);
    assert.deepEqual(missing.map(({ name, keptAt }) => ({ name, keptAt })), [
      { name: 'source-***.md', keptAt: join(worktree, `.scratch/${SLUG}/research/***.md`) },
    ]);
  });
}

test('notes with a secret in their path are found and attached, without it in their name', async () => {
  const { options, order, files, worktree } = await setUp({ role: 'researcher' });
  options.secrets = () => ['pass/word'];
  const named = `.scratch/${SLUG}/research/pass/word.md`;
  commitFiles(worktree, { [named]: '# Quotes\n' });
  const { missing } = await files.attachHistory(order, [named]);
  assert.deepEqual(missing, []);
  assert.equal(textOf('source-***.md'), '# Quotes\n');
});

async function setUpQa(shots, options = {}) {
  const t = await setUp({ role: 'qa', ...options });
  mkdirSync(join(t.worktree, SHOTS), { recursive: true });
  for (const [name, content] of Object.entries(shots)) writeFileSync(join(t.worktree, SHOTS, name), content);
  return t;
}

test("QA's screenshots are attached though nobody committed them, and a text is without the secret", async () => {
  const { files, order, sessionId } = await setUpQa({ 'c1-page.png': PDF, 'c2-out.txt': `é ${SECRET}\n`, 'c3-unnamed.png': PDF });
  const named = [`${SHOTS}c1-page.png`, `${SHOTS}c2-out.txt`, `${SHOTS}c1-page.png`];
  const { links, missing } = await files.attachHistory(order, named);
  assert.deepEqual(names(), [`${sessionId}.log.md`, `${sessionId}.jsonl.gz`, 'c1-page.png', 'c2-out.txt']);
  assert.deepEqual(links, uploaded());
  assert.deepEqual(missing, []);
  assert.deepEqual(bytesOf('c1-page.png'), PDF);
  assert.equal(textOf('c2-out.txt'), 'é ***\n');
});

test('a screenshot that cannot be read is missing, and the ones after it are attached', async () => {
  const { files, order, posts, worktree } = await setUpQa({ 'c2-there.png': PDF });
  execFileSync('mkfifo', [join(worktree, SHOTS, 'c1-pipe.png')]);
  const named = ['c1-gone.png', 'c1-pipe.png', 'c2-there.png'].map((name) => `${SHOTS}${name}`);
  const { missing } = await files.attachHistory(order, named);
  assert.deepEqual(missing.map(({ name, keptAt }) => ({ name, keptAt })), ['c1-gone.png', 'c1-pipe.png'].map((name) => (
    { name, keptAt: join(worktree, SHOTS, name) })));
  assert.match(missing[0].reason, /no such file/);
  assert.match(missing[1].reason, /is not a regular file/);
  assert.deepEqual(posts, missing.map(noteOf));
  assert.equal(names().at(-1), 'c2-there.png');
});

test('a screenshot over the upload limit is not attached, with its size and path, and the next one is', async () => {
  const uploadLimitBytes = 2_000;
  const [atLimit, over] = [Buffer.alloc(uploadLimitBytes, 'a'), Buffer.alloc(uploadLimitBytes + 1, 'b')];
  const { files, order, posts, worktree } = await setUpQa(
    { 'c1-over.png': over, 'c2-at-limit.png': atLimit }, { limits: { uploadLimitBytes } });
  const { links, missing } = await files.attachHistory(order, [`${SHOTS}c1-over.png`, `${SHOTS}c2-at-limit.png`]);
  const reason = 'it is too large to attach: 2001 bytes, and the limit is 2000';
  assert.deepEqual(missing, [missingFile('c1-over.png', reason, join(worktree, SHOTS, 'c1-over.png'))]);
  assert.deepEqual(posts, missing.map(noteOf));
  assert.ok(links.some(({ name }) => name.startsWith('c2-at-limit.png')), JSON.stringify(links));
  assert.ok(!names().some((name) => name.startsWith('c1-over')));
});

test('a screenshot reached through a symlink is never read, wherever in its path the link is', async () => {
  const { files, order, worktree } = await setUpQa({});
  const elsewhere = join(dirname(worktree), 'elsewhere');
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, 'c2-key.txt'), 'a key');
  symlinkSync(join(elsewhere, 'c2-key.txt'), join(worktree, SHOTS, 'c1-link.txt'));
  symlinkSync(elsewhere, join(worktree, SHOTS, 'folder'));
  const named = [`${SHOTS}c1-link.txt`, `${SHOTS}folder/c2-key.txt`];
  const { missing } = await files.attachHistory(order, named);
  assert.deepEqual(missing.map(({ name, reason }) => ({ name, reason })), [
    { name: 'c1-link.txt', reason: `${SHOTS}c1-link.txt leads elsewhere through a symlink` },
    { name: 'folder/c2-key.txt', reason: `${SHOTS}folder/c2-key.txt leads elsewhere through a symlink` },
  ]);
  assert.equal(names().some((name) => name.endsWith('.txt')), false);
});

test('a session with no log gives no links, one missing file and one note', async () => {
  const { files, order, sessionId, posts } = await setUp({ log: null });
  const missing = [missingFile(`${sessionId}.jsonl`, 'the session left no log', null)];
  assert.deepEqual(await files.attachHistory(order), { links: [], missing });
  assert.deepEqual(await files.attachHistory(order), { links: [], missing });
  assert.deepEqual(posts, missing.map(noteOf));
});

test('a log that is not a regular file is missing, and stderr is still attached', async () => {
  const { files, order, sessionId, transcript } = await setUp({ log: null, stderr: 'oops\n' });
  execFileSync('mkfifo', [transcript]);
  const { missing } = await files.attachHistory(order);
  assert.deepEqual(names(), [`${sessionId}.stderr.log`]);
  const reason = `${transcript} is not a regular file`;
  assert.deepEqual(missing, [
    missingFile(`${sessionId}.log.md`, reason, transcript),
    missingFile(`${sessionId}.jsonl`, reason, transcript),
  ]);
});

test("a log that cannot be kept on the VM is attached from Claude's copy, with a note", async () => {
  const { files, order, sessionId, posts, kept } = await setUp();
  mkdirSync(kept, { recursive: true });
  const { missing } = await files.attachHistory(order);
  assert.deepEqual(names(), [`${sessionId}.log.md`, `${sessionId}.jsonl.gz`]);
  assert.deepEqual(missing, []);
  assert.equal(posts.length, 1);
  assert.match(posts[0], /^KAN-1 watch: note — the log of session \S+ is not kept on the VM: /);
});

for (const [what, target] of [['another file', 'README.md'], ['no file', 'gone.md']])
  test(`a stderr file swapped for a link to ${what} is missing, and stays on the VM`, async () => {
    const { files, order, sessionId, local, worktree } = await setUp();
    rmSync(local.stderr);
    symlinkSync(join(worktree, target), local.stderr);
    const { missing } = await files.attachHistory(order);
    assert.deepEqual(names(), [`${sessionId}.log.md`, `${sessionId}.jsonl.gz`]);
    assert.deepEqual(missing, [
      missingFile(`${sessionId}.stderr.log`, `${local.stderr} is not a regular file`, local.stderr),
    ]);
    files.deleteLocalCopies(sessionId);
    assert.ok(lstatSync(local.stderr).isSymbolicLink());
    assert.equal(existsSync(local.snapshots), false);
  });

test('a file Kaneo refuses for good is missing, and the ones after it are attached', async () => {
  const { files, order, sessionId, kept } = await setUp({ stderr: 'oops\n' });
  refuse('.jsonl.gz', 413);
  const attached = await files.attachHistory(order);
  const name = `${sessionId}.jsonl.gz`;
  assert.deepEqual(names(), [`${sessionId}.log.md`, `${sessionId}.stderr.log`]);
  assert.deepEqual(attached, {
    links: uploaded(),
    missing: [missingFile(name, `the upload of ${name} was refused (413)`, kept, true)],
  });
  assert.deepEqual(await files.attachHistory(order), attached);
});

test('an upload that Kaneo forbids is refused for good, as only a person can allow it', async () => {
  const { files, order } = await setUp({ stderr: 'it broke' });
  refuse('.stderr.log', 403);
  const { missing } = await files.attachHistory(order);
  assert.deepEqual(missing.map(({ refused }) => refused), [true]);
  assert.match(missing[0].reason, /was refused \(403\)/);
});

test('a stderr Kaneo refuses for good stays on the VM', async () => {
  const { files, order, sessionId, local } = await setUp({ stderr: 'oops\n' });
  refuse('.stderr.log', 415);
  const { missing } = await files.attachHistory(order);
  assert.deepEqual(missing.map(({ keptAt, refused }) => ({ keptAt, refused })), [{ keptAt: local.stderr, refused: true }]);
  files.deleteLocalCopies(sessionId);
  assert.equal(readFileSync(local.stderr, 'utf8'), 'oops\n');
});

test('a start message Kaneo refuses for good is written on the VM, without the secret', async () => {
  const { files, sessionId, local } = await setUp();
  rmSync(dirname(local.startMessage), { recursive: true });
  refuse('.start-message.md', 413);
  const { links, missing } = await files.attachStartMessage({ sessionId, startMessage: `use ${SECRET}\n` });
  assert.deepEqual(links, []);
  assert.deepEqual(missing.map(({ keptAt, refused }) => ({ keptAt, refused })), [
    { keptAt: local.startMessage, refused: true },
  ]);
  files.deleteLocalCopies(sessionId);
  assert.equal(readFileSync(local.startMessage, 'utf8'), 'use ***\n');
});

test("every subagent's raw log is attached under its session's name, without the secret", async () => {
  const { files, order, sessionId, subagents } = await setUp();
  writeFileSync(join(subagents, 'agent-a1.jsonl'), LOG);
  symlinkSync('/etc/hosts', join(subagents, 'agent-b2.jsonl'));
  const { links, missing } = await files.attachHistory(order);
  const name = `${sessionId}.agent-a1.jsonl.gz`;
  assert.deepEqual(names(), [`${sessionId}.log.md`, `${sessionId}.jsonl.gz`, name]);
  assert.deepEqual(links, uploaded());
  assert.match(gunzipSync(bytesOf(name)).toString(), /"found \[redacted\]"/);
  const linked = join(subagents, 'agent-b2.jsonl');
  assert.deepEqual(missing, [
    missingFile(`${sessionId}.agent-b2.jsonl`, `${linked} is not a regular file`, linked),
  ]);
});

test("a refused subagent's log is named at its kept copy", async () => {
  const { files, order, sessionId, subagents, kept } = await setUp();
  writeFileSync(join(subagents, 'agent-a1.jsonl'), LOG);
  refuse('agent-a1.jsonl.gz', 413);
  const { missing } = await files.attachHistory(order);
  assert.deepEqual(missing.map(({ keptAt }) => keptAt), [
    join(dirname(kept), sessionId, 'subagents', 'agent-a1.jsonl'),
  ]);
});

test('a subagents folder that cannot be listed is missing, and the rest is attached', async () => {
  const { files, order, sessionId, subagents } = await setUp();
  rmdirSync(subagents);
  writeFileSync(subagents, 'not a folder');
  const { missing } = await files.attachHistory(order);
  assert.deepEqual(missing.map(({ name, keptAt }) => ({ name, keptAt })), [
    { name: `${sessionId}.subagents`, keptAt: subagents },
  ]);
  assert.ok(names().includes(`${sessionId}.jsonl.gz`));
});

test('a log too large to read leaves the raw log attached and says why', async () => {
  const { files, order, sessionId, kept } = await setUp({ limits: { treeLimitBytes: 10 } });
  const { missing } = await files.attachHistory(order);
  assert.deepEqual(names(), [`${sessionId}.jsonl.gz`]);
  assert.deepEqual(missing, [missingFile(`${sessionId}.log.md`, 'it is too large to read (0 MB)', kept)]);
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
  assert.deepEqual(joined(/^source-paper\.pdf\.part/), page);
});

test('files that are not all on the card yet stay on the VM', async () => {
  const { files, order, sessionId, local } = await setUp({ stderr: 'oops\n' });
  refuse('.stderr.log', 503);
  await assert.rejects(files.attachHistory(order));
  files.deleteLocalCopies(sessionId);
  assert.deepEqual([local.stderr, local.snapshots].map(existsSync), [true, true]);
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

async function saveRoleOf({ options, card, files, order }, result, { earlierSessions = [] } = {}) {
  const work = {
    o: options, m: { version: null, timeEntries: new Map() }, card, branch: 'b', files,
    ticket: { story: () => newStory(0), write: async () => {} },
  };
  const step = { role: order.invocation.role, task: 1, round: 1, note: null };
  const round = { step, order, startCommit: 'a', failedTries: [], earlierSessions };
  const ended = {
    state: 'ended', exit: { code: 0, signal: null }, stoppedByWatcher: false, cause: null, reportedError: false, errorText: '',
    usage: null, versions: null, context: NO_CONTEXT, keys: [], startedAt: 0, endedAt: 1,
  };
  const ctx = { board: { timeEntry: async () => {} } };
  const accepted = result.handoff?.kind === 'done' ? { handoff: result.handoff, startCommit: 'a', endCommit: 'b' } : null;
  const asked = result.handoff?.kind === 'question' ? { handoff: result.handoff, endCommit: 'b' } : null;
  const memory = { full: null, filled: null, savedAt: null, isWorkSaved: false };
  const verdict = { problem: null, tryAgain: null, wasStuck: false, trouble: null };
  const testRuns = { at: 1, from: 'the role', sessionId: order.invocation.sessionId, runs: [], problem: null };
  const role = { round, ended, result, accepted, asked, report: null, testRuns, log: null, estimates: null, ...memory, ...verdict };
  await saveRole(work, ctx, role, { next: null, place: {}, isLastChance: false });
}

describe('the local files of a round', () => {
  const REPORT = { role: 'engineer', task: 1, round: 1, summary: 'Did it.', fields: {}, questions: ['Which?'] };
  async function save(kind) {
    const t = await setUp({ stderr: 'oops\n' });
    const { options, sessionId } = t;
    const earlier = roleSessionFiles(options, 'an-earlier-session');
    for (const file of [earlier.stderr, earlier.snapshots]) writeFileSync(file, 'x\n');
    const result = kind === 'refused' ? { kind, refused: 'no' } : { kind: 'accepted', handoff: { ...REPORT, kind }, failedGates: [] };
    await saveRoleOf(t, result, { earlierSessions: ['an-earlier-session'] });
    assert.ok(names().includes(`${sessionId}.log.md`));
    return [t.local.stderr, t.local.snapshots, earlier.stderr, earlier.snapshots].filter(existsSync).length;
  }

  test('stay on the VM when it asks, though its logs are on the card at once', async () => {
    assert.equal(await save('question'), 4);
  });

  test('go when it is over, those of its earlier sessions too', async () => {
    assert.equal(await save('done'), 0);
  });

  test('stay when its report is refused, as the role may go on after another try or a stop', async () => {
    assert.equal(await save('refused'), 4);
  });
});

test("the notes that a Researcher's report names are attached when its round is saved", async () => {
  const t = await setUp({ role: 'researcher' });
  commitFiles(t.worktree, { [NOTES]: 'notes\n' });
  const handoff = { kind: 'done', role: 'researcher', task: 'card', round: 1, summary: 'Did it.', fields: { research: NOTES } };
  await saveRoleOf(t, { kind: 'accepted', handoff, failedGates: [] });
  assert.equal(names().at(-1), 'source-quotes.md');
});
