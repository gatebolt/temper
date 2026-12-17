import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { findTranscript, keepTranscript, uploadParts } from '../lib/transcripts.mjs';

const ID = '0b1c2d3e-4f50-4617-8293-a4b5c6d7e8f9';
const temp = async () => realpathSync(await mkdtemp(join(tmpdir(), 'temper-transcripts-')));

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

test('keepTranscript copies it to transcripts/<ticket>/<session id>.jsonl', async () => {
  const dir = await temp();
  const from = join(dir, `${ID}.jsonl`);
  writeFileSync(from, 'kept\n');
  const kept = keepTranscript({ from, stateDir: join(dir, 'state'), ticket: 'KAN-1', sessionId: ID });
  assert.equal(kept, join(dir, 'state', 'transcripts', 'KAN-1', `${ID}.jsonl`));
  assert.equal(readFileSync(kept, 'utf8'), 'kept\n');
});
