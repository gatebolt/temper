import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers/fake-vm.ts';
import { tempDir } from './helpers/temp-dir.ts';
import { stopAfter } from './helpers/stop-after.ts';

const HELPERS = join(ROOT, 'test', 'helpers');
const { alive } = await import(pathToFileURL(join(HELPERS, 'alive.mjs')).href);
const { waitFor } = await import(pathToFileURL(join(HELPERS, 'wait-for.mjs')).href);
const skip = spawnSync('python3', ['-c', 'import pty, termios']).status !== 0 && 'no python3 with pty';
const PASTE_ON = '\x1b[?2004h';
const PASTE_OFF = '\x1b[?2004l';

type Step = { wait?: string; after?: number; send: string };

async function play(ctx: TestContext, scene: string, steps: Step[]) {
  const file = join(tempDir('temper-pty-'), 'answers.json');
  const child = spawn('python3', [join(HELPERS, 'in-terminal.py')], { stdio: ['pipe', 'pipe', 'inherit'] });
  stopAfter(ctx, child);
  child.stdin.end(JSON.stringify({ argv: [process.execPath, join(HELPERS, 'ask.ts'), scene, file], steps }));
  let printed = '';
  for await (const chunk of child.stdout) printed += chunk;
  const { shown, code, restored } = JSON.parse(printed) as { shown: string; code: number; restored: boolean };
  assert.equal(restored, true, 'the terminal is as it was');
  return {
    shown,
    code,
    answers: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null,
    pid: existsSync(`${file}.pid`) ? Number(readFileSync(`${file}.pid`, 'utf8')) : null,
  };
}

// Paste mode was switched off after the last time it was switched on.
const pasteIsOff = (shown: string) => shown.lastIndexOf(PASTE_OFF) > shown.lastIndexOf(PASTE_ON);

test('what follows an answer at once is neither shown nor the next answer', { skip }, async (ctx) => {
  const r = await play(ctx, 'two', [
    { wait: 'First: ', after: 0.2, send: 'TOKENA\r' },
    { after: 0.05, send: 'TOKENB' },
    { wait: 'Second: ', after: 0.2, send: 'TOKENC\r' },
  ]);
  assert.deepEqual([r.code, r.answers], [0, ['TOKENA', 'TOKENC']]);
  assert.doesNotMatch(r.shown, /TOKEN/);
});

test('a second Enter does not answer the next secret', { skip }, async (ctx) => {
  const r = await play(ctx, 'two', [
    { wait: 'First: ', after: 0.2, send: '\x1b[200~TOKENA\x1b[201~\r' },
    { send: '\r' },
    { wait: 'Second: ', after: 0.2, send: '\r' },
    { wait: 'Second: ', after: 0.2, send: 'TOKENB\r' },
  ]);
  assert.deepEqual([r.code, r.answers], [0, ['TOKENA', 'TOKENB']]);
});

test('what is typed between and after the prompts is swallowed', { skip }, async (ctx) => {
  const r = await play(ctx, 'between', [
    { wait: 'First: ', after: 0.2, send: 'TOKENA\r' },
    { wait: 'working', after: 0.1, send: 'TYPED\r' },
    { wait: 'Second: ', after: 0.2, send: 'TOKENB\r' },
    { wait: 'working again', after: 0.1, send: 'TYPED' },
  ]);
  assert.deepEqual([r.code, r.answers], [0, ['TOKENA', 'TOKENB']]);
  assert.doesNotMatch(r.shown, /TOKEN|TYPED/);
});

test('what was typed before the first prompt does not answer it', { skip }, async (ctx) => {
  const r = await play(ctx, 'ahead', [
    { wait: 'working', after: 0.1, send: 'TYPED\r' },
    { wait: 'First: ', after: 0.2, send: 'TOKENA\r' },
  ]);
  assert.deepEqual([r.code, r.answers], [0, ['TOKENA']]);
});

test('a paste holding newlines is one answer, in pieces too', { skip }, async (ctx) => {
  const r = await play(ctx, 'mixed', [
    { wait: 'URL: ', after: 0.2, send: '\x1b[200~http://k\nSECRET' },
    { after: 0.2, send: 'MORE\n\x1b[201~' },
    { wait: 'Key: ', after: 0.2, send: '\x1b[200~TOK' },
    { after: 0.2, send: 'EN\r\n\x1b[201~' },
    { wait: 'Sure? ', after: 0.2, send: 'y\r' },
  ]);
  assert.deepEqual([r.code, r.answers], [0, ['http://k', 'TOKEN', true]]);
  assert.ok(r.shown.includes(`URL: http://k${PASTE_OFF}\n`), r.shown);
  assert.doesNotMatch(r.shown, /SECRET|MORE|TOK/);
  assert.ok(pasteIsOff(r.shown));
});

test('Ctrl-C ends it at a prompt and between prompts', { skip }, async (ctx) => {
  const at = await play(ctx, 'two', [{ wait: 'First: ', after: 0.2, send: 'TOKENA\x03' }]);
  assert.deepEqual([at.code, at.answers], [130, []]);
  assert.doesNotMatch(at.shown, /TOKEN/);
  assert.ok(pasteIsOff(at.shown));
  const between = await play(ctx, 'between', [
    { wait: 'First: ', after: 0.2, send: 'TOKENA\r' },
    { wait: 'working', after: 0.1, send: '\x03' },
  ]);
  assert.deepEqual([between.code, between.answers], [130, ['TOKENA']]);
});

test('SIGQUIT gives the terminal back too', { skip }, async (ctx) => {
  const r = await play(ctx, 'quit', [{ wait: 'First: ', after: 0.2, send: 'TOKENA\r' }]);
  assert.deepEqual([r.code, r.answers], [130, ['TOKENA']]);
});

test('a second Ctrl-C ends it at once, and the program it was running', { skip }, async (ctx) => {
  const started = Date.now();
  const r = await play(ctx, 'stubborn', [
    { wait: 'First: ', after: 0.2, send: 'TOKENA\r' },
    { wait: 'working', after: 0.5, send: '\x03' },
    { after: 0.1, send: '\x03' },
  ]);
  assert.deepEqual([r.code, r.answers], [130, null]);
  assert.ok(Date.now() - started < 8000);
  assert.ok(r.pid, 'the program ran');
  assert.equal(alive(r.pid), false);
});

test('a terminal that closes ends nothing that must be finished, nor does writing to it', { skip }, async (ctx) => {
  const file = join(tempDir('temper-pty-'), 'answers.json');
  const child = spawn('python3', [join(HELPERS, 'in-terminal.py')], { stdio: ['pipe', 'ignore', 'inherit'] });
  stopAfter(ctx, child);
  const argv = [process.execPath, join(HELPERS, 'ask.ts'), 'hangup', file];
  child.stdin.end(JSON.stringify({ argv, steps: [{ wait: 'working', after: 0.3, send: '' }], hangup: true }));
  await once(child, 'exit');
  await waitFor(() => existsSync(file), 'the command to finish');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), ['told', 'whole\n', 'finished']);
});
