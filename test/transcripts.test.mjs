import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { findTranscript, keepTranscript, sessionUsage, transcriptUsage, uploadParts } from '../lib/transcripts.ts';
import { readTree } from '../lib/agent-tree.ts';
import { installFixture } from './helpers/agent-tree-fixtures.ts';
import { tempDir } from './helpers/temp-dir.ts';

const ID = '0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9';
const temp = async () => tempDir('temper-transcripts-');

test('uploadParts redacts every known secret as [redacted] and gzips', async () => {
  const dir = await temp();
  const file = join(dir, `${ID}.jsonl`);
  writeFileSync(file, '{"text":"key kan_abc and pass hunter2 and ghp_tok"}\n');
  const parts = uploadParts({ file, secrets: ['kan_abc', 'hunter2', 'ghp_tok', ''] });
  assert.deepEqual(parts.map((p) => p.name), [`${ID}.jsonl.gz`]);
  assert.equal(gunzipSync(parts[0].bytes).toString('utf8'),
    '{"text":"key [redacted] and pass [redacted] and [redacted]"}\n');
});

test('uploadParts redacts a secret stored JSON-escaped in the transcript', async () => {
  const dir = await temp();
  const file = join(dir, `${ID}.jsonl`);
  const password = 'pa"ss\\w\tord';
  writeFileSync(file, `${JSON.stringify({ text: `said ${password}` })}\n`);
  const [part] = uploadParts({ file, secrets: [password] });
  assert.equal(gunzipSync(part.bytes).toString('utf8'), '{"text":"said [redacted]"}\n');
});

test('a file over the limit is split into numbered parts that join back to the gzip', async () => {
  const dir = await temp();
  const file = join(dir, `${ID}.jsonl`);
  const text = `${randomBytes(300 * 1024).toString('base64')} SECRET-1 \n`;
  writeFileSync(file, text);
  const limit = 200 * 1024;
  const parts = uploadParts({ file, secrets: ['SECRET-1'], limit });
  assert.ok(parts.length > 1, `${parts.length} parts`);
  parts.forEach((p, i) => {
    assert.equal(p.name, `${ID}.jsonl.part${i + 1}of${parts.length}.gz`);
    assert.ok(p.bytes.length <= limit - 64 * 1024, `${p.bytes.length} bytes`);
  });
  assert.equal(gunzipSync(Buffer.concat(parts.map((p) => p.bytes))).toString('utf8'),
    text.replace('SECRET-1', '[redacted]'));
});

test('findTranscript finds the session\'s file and returns null when there is none', async () => {
  const home = await temp();
  assert.equal(findTranscript(home, ID, {}), null);
  const project = join(home, '.claude', 'projects', '-home-me-repo');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'other.jsonl'), '');
  assert.equal(findTranscript(home, ID, {}), null);
  writeFileSync(join(project, `${ID}.jsonl`), 'x');
  assert.equal(findTranscript(home, ID, {}), join(project, `${ID}.jsonl`));
  const config = join(home, 'config');
  mkdirSync(join(config, 'projects', 'p'), { recursive: true });
  writeFileSync(join(config, 'projects', 'p', `${ID}.jsonl`), 'y');
  assert.equal(findTranscript(home, ID, { CLAUDE_CONFIG_DIR: config }), join(config, 'projects', 'p', `${ID}.jsonl`));
});

test('sessionUsage counts the tokens in the session\'s transcript', async () => {
  const home = await temp();
  const project = join(home, '.claude', 'projects', '-home-me-repo');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, `${ID}.jsonl`), message('msg_1', 'm', { input_tokens: 1, output_tokens: 2 }) + '\n');
  assert.deepEqual(sessionUsage(home, ID, {}), {
    input_tokens: 1, output_tokens: 2, cost_usd: null, models: { m: { in: 1, out: 2 } },
  });
});

test('sessionUsage is null when the session has no transcript', async () => {
  assert.equal(sessionUsage(await temp(), ID, {}), null);
});

test('keepTranscript copies it to transcripts/<ticket>/<session id>.jsonl', async () => {
  const dir = await temp();
  const from = join(dir, `${ID}.jsonl`);
  writeFileSync(from, 'kept\n');
  const kept = keepTranscript({ from, stateDir: join(dir, 'state'), ticket: 'KAN-1', sessionId: ID });
  assert.equal(kept, join(dir, 'state', 'transcripts', 'KAN-1', `${ID}.jsonl`));
  assert.equal(readFileSync(kept, 'utf8'), 'kept\n');
});

test('keepTranscript also copies the subagents\' transcripts, and is fine with none', async () => {
  const dir = await temp();
  const from = join(dir, `${ID}.jsonl`);
  writeFileSync(from, 'main\n');
  const alone = keepTranscript({ from, stateDir: join(dir, 'state'), ticket: 'KAN-1', sessionId: ID });
  assert.equal(existsSync(join(dir, 'state', 'transcripts', 'KAN-1', ID)), false);
  assert.equal(readFileSync(alone, 'utf8'), 'main\n');
  mkdirSync(join(dir, ID, 'subagents'), { recursive: true });
  writeFileSync(join(dir, ID, 'subagents', 'agent-a.jsonl'), 'sub\n');
  keepTranscript({ from, stateDir: join(dir, 'state'), ticket: 'KAN-1', sessionId: ID });
  assert.equal(readFileSync(join(dir, 'state', 'transcripts', 'KAN-1', ID, 'subagents', 'agent-a.jsonl'), 'utf8'), 'sub\n');
});

test('keepTranscript copies the agents\' meta files, so the kept copy reads as the same tree', async () => {
  const dir = await temp();
  const { sessionFile } = installFixture('nested', { configDir: join(dir, 'config') });
  const sessionId = basename(sessionFile, '.jsonl');
  const kept = keepTranscript({ from: sessionFile, stateDir: join(dir, 'state'), ticket: 'KAN-1', sessionId });
  assert.deepEqual(readTree(kept).agents, readTree(sessionFile).agents);
  const subDir = join(dirname(kept), sessionId, 'subagents');
  const logs = readdirSync(subDir).filter((n) => /^agent-.*\.jsonl$/.test(n));
  assert.ok(logs.length > 0);
  for (const log of logs) assert.ok(existsSync(join(subDir, log.replace(/\.jsonl$/, '.meta.json'))));
});

test('keepTranscript does not copy a meta file that is a symlink', async () => {
  const dir = await temp();
  const from = join(dir, `${ID}.jsonl`);
  writeFileSync(from, 'main\n');
  mkdirSync(join(dir, ID, 'subagents'), { recursive: true });
  writeFileSync(join(dir, 'secret.json'), '{}');
  symlinkSync(join(dir, 'secret.json'), join(dir, ID, 'subagents', 'agent-a.meta.json'));
  writeFileSync(join(dir, ID, 'subagents', 'agent-b.meta.json'), '{}');
  keepTranscript({ from, stateDir: join(dir, 'state'), ticket: 'KAN-1', sessionId: ID });
  const subDir = join(dir, 'state', 'transcripts', 'KAN-1', ID, 'subagents');
  assert.deepEqual(readdirSync(subDir), ['agent-b.meta.json']);
});

const message = (id, model, usage) => JSON.stringify({
  type: 'assistant',
  message: { id, model, usage: { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0, ...usage } },
});

test('transcriptUsage counts each message once, by its last copy', async () => {
  const dir = await temp();
  const file = join(dir, `${ID}.jsonl`);
  writeFileSync(file, [
    message('msg_1', 'claude-opus-5-5', { input_tokens: 2, cache_read_input_tokens: 10, output_tokens: 4 }),
    message('msg_1', 'claude-opus-5-5', { input_tokens: 2, cache_read_input_tokens: 10, output_tokens: 197 }),
    message('msg_2', 'claude-opus-5-5', { input_tokens: 1, cache_creation_input_tokens: 5, output_tokens: 27 }),
  ].join('\n') + '\n');
  assert.deepEqual(transcriptUsage(file), {
    input_tokens: 18, output_tokens: 224, cost_usd: null, models: { 'claude-opus-5-5': { in: 18, out: 224 } },
  });
});

test('transcriptUsage adds the subagents\' transcripts, per model', async () => {
  const dir = await temp();
  const file = join(dir, `${ID}.jsonl`);
  writeFileSync(file, message('msg_1', 'claude-opus-5-5', { input_tokens: 10, output_tokens: 50 }) + '\n');
  mkdirSync(join(dir, ID, 'subagents'), { recursive: true });
  writeFileSync(join(dir, ID, 'subagents', 'agent-a.jsonl'), [
    message('msg_9', 'claude-haiku-5-5', { input_tokens: 3, cache_read_input_tokens: 7, output_tokens: 4 }),
    message('msg_10', 'claude-haiku-5-5', { input_tokens: 1, output_tokens: 2 }),
  ].join('\n') + '\n');
  assert.deepEqual(transcriptUsage(file), {
    input_tokens: 21, output_tokens: 56, cost_usd: null,
    models: { 'claude-opus-5-5': { in: 10, out: 50 }, 'claude-haiku-5-5': { in: 11, out: 6 } },
  });
});

test('transcriptUsage skips lines that are not JSON or lack usage or model, and is null with nothing to count', async () => {
  const dir = await temp();
  const file = join(dir, `${ID}.jsonl`);
  assert.equal(transcriptUsage(file), null);
  writeFileSync(file, [
    'not json', '{"type":"user"}',
    JSON.stringify({ type: 'assistant', message: { id: 'a', model: 'm' } }),
    JSON.stringify({ type: 'assistant', message: { id: 'b', usage: { output_tokens: 9 } } }),
  ].join('\n') + '\n');
  assert.equal(transcriptUsage(file), null);
  appendFileSync(file, message('c', 'm', { input_tokens: 1, output_tokens: 2 }) + '\n');
  assert.deepEqual(transcriptUsage(file)?.models, { m: { in: 1, out: 2 } });
});

test('transcriptUsage skips a subagent entry it cannot read, and any file that is not agent-*.jsonl', async () => {
  const dir = await temp();
  const file = join(dir, `${ID}.jsonl`);
  writeFileSync(file, message('msg_1', 'm', { input_tokens: 1, output_tokens: 2 }) + '\n');
  const subs = join(dir, ID, 'subagents');
  mkdirSync(join(subs, 'agent-x.jsonl'), { recursive: true });
  writeFileSync(join(subs, 'notes.jsonl'), message('msg_2', 'm', { input_tokens: 100, output_tokens: 100 }) + '\n');
  writeFileSync(join(subs, 'agent-a.jsonl'), message('msg_3', 'm', { input_tokens: 10, output_tokens: 20 }) + '\n');
  assert.deepEqual(transcriptUsage(file)?.models, { m: { in: 11, out: 22 } });
});

test('keepTranscript copies only agent-*.jsonl from the subagents folder', async () => {
  const dir = await temp();
  const from = join(dir, `${ID}.jsonl`);
  writeFileSync(from, 'main\n');
  mkdirSync(join(dir, ID, 'subagents'), { recursive: true });
  writeFileSync(join(dir, ID, 'subagents', 'agent-a.jsonl'), 'sub\n');
  writeFileSync(join(dir, ID, 'subagents', 'notes.jsonl'), 'other\n');
  keepTranscript({ from, stateDir: join(dir, 'state'), ticket: 'KAN-1', sessionId: ID });
  const kept = join(dir, 'state', 'transcripts', 'KAN-1', ID, 'subagents');
  assert.deepEqual(readdirSync(kept), ['agent-a.jsonl']);
});

const fifoOk = process.platform !== 'win32';
const sessionWithOddSubagents = async () => {
  const dir = await temp();
  const main = join(dir, `${ID}.jsonl`);
  const line = (id, n) => `${JSON.stringify({ type: 'assistant', message: { id, model: 'm', usage: { input_tokens: n, output_tokens: 1 } } })}\n`;
  writeFileSync(main, line('a', 5));
  const subs = join(dir, ID, 'subagents');
  mkdirSync(subs, { recursive: true });
  writeFileSync(join(dir, 'real.txt'), line('b', 7));
  symlinkSync(join(dir, 'real.txt'), join(subs, 'agent-x.jsonl'));
  if (fifoOk) execFileSync('mkfifo', [join(subs, 'agent-y.jsonl')]);
  writeFileSync(join(subs, 'agent-z.jsonl'), line('c', 11));
  return { dir, main, subs };
};

test('transcriptUsage skips a symlink or FIFO named like a subagent file, without hanging', async () => {
  const { main } = await sessionWithOddSubagents();
  const usage = transcriptUsage(main);
  assert.equal(usage?.input_tokens, 16);
});

test('keepTranscript copies only regular subagent files', async () => {
  const { main, dir } = await sessionWithOddSubagents();
  const to = keepTranscript({ from: main, stateDir: join(dir, 'state'), ticket: 'KAN-1', sessionId: ID });
  assert.ok(existsSync(to));
  assert.deepEqual(readdirSync(join(dir, 'state', 'transcripts', 'KAN-1', ID, 'subagents')), ['agent-z.jsonl']);
});

test('a main transcript that is a symlink is refused by both functions', async () => {
  const dir = await temp();
  const real = join(dir, 'real.jsonl');
  writeFileSync(real, '{}\n');
  const main = join(dir, `${ID}.jsonl`);
  symlinkSync(real, main);
  assert.throws(() => transcriptUsage(main), /not a regular file/);
  assert.throws(() => keepTranscript({ from: main, stateDir: join(dir, 'state'), ticket: 'KAN-1', sessionId: ID }), /not a regular file/);
});
