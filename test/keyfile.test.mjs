import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import { KEY_FILE_REL, KeyFileError, keyFilePath, kaneoCredentials, readKaneoKey } from '../lib/keyfile.mjs';

const BOARD = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'temper-board');

const newHome = () => realpathSync(mkdtempSync(join(tmpdir(), 'temper-keyfile-')));
function writeKey(home, text, mode) {
  const file = keyFilePath(home);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  chmodSync(file, mode);
  return file;
}
const refusal = (home) => { try { readKaneoKey({ home }); } catch (err) { return err; } assert.fail('expected a refusal'); };

test('the key file lives at ~/.config/temper/kaneo', () => {
  assert.equal(KEY_FILE_REL, '.config/temper/kaneo');
  assert.equal(keyFilePath('/h'), '/h/.config/temper/kaneo');
});

test('reads url and key from a 0600 file', () => {
  const home = newHome();
  writeKey(home, '# kaneo\n\nurl=http://k.example\nkey=abc\n', 0o600);
  assert.deepEqual(readKaneoKey({ home }), { url: 'http://k.example', key: 'abc' });
  writeKey(home, 'url=http://k.example///\nkey=abc\n', 0o600);
  assert.equal(readKaneoKey({ home }).url, 'http://k.example');
});

test('accepts 0400', () => {
  const home = newHome();
  writeKey(home, 'url=http://k.example\nkey=abc\n', 0o400);
  assert.deepEqual(readKaneoKey({ home }), { url: 'http://k.example', key: 'abc' });
});

test('refuses 0640, 0604 and 0644', () => {
  for (const mode of [0o640, 0o604, 0o644]) {
    const home = newHome();
    writeKey(home, 'url=http://k.example\nkey=abc\n', mode);
    const err = refusal(home);
    assert.ok(err instanceof KeyFileError);
    assert.match(err.message, /~\/\.config\/temper\/kaneo|\.config\/temper\/kaneo/);
    assert.ok(err.message.includes(`0${mode.toString(8)}`), err.message);
    assert.match(err.message, /chmod 600/);
  }
});

test('judges a symlink by its target', () => {
  const home = newHome();
  const target = join(home, 'real-key');
  writeFileSync(target, 'url=http://k.example\nkey=abc\n');
  chmodSync(target, 0o644);
  mkdirSync(dirname(keyFilePath(home)), { recursive: true });
  symlinkSync(target, keyFilePath(home));
  assert.match(refusal(home).message, /0644/);
});

test('a missing file says how to create it', () => {
  const err = refusal(newHome());
  assert.ok(err instanceof KeyFileError);
  assert.match(err.message, /read -rs/);
  assert.match(err.message, /umask 077/);
});

test('a file without url= or key= is refused', () => {
  const home = newHome();
  writeKey(home, 'key=abc\n', 0o600);
  assert.match(refusal(home).message, /url=/);
  writeKey(home, 'url=http://k.example\n', 0o600);
  assert.match(refusal(home).message, /key=/);
});

test('the message never holds the key', () => {
  const home = newHome();
  writeKey(home, 'url=http://k.example\nkey=SECRET123\n', 0o644);
  assert.ok(!refusal(home).message.includes('SECRET123'));
});

test('kaneoCredentials prefers the hand-off variables, else the file', () => {
  const home = newHome();
  writeKey(home, 'url=http://file.example\nkey=filekey\n', 0o600);
  const env = { TEMPER_KANEO_URL: 'http://env.example/', TEMPER_KANEO_TOKEN: 'envkey' };
  assert.deepEqual(kaneoCredentials({ env, home }), { url: 'http://env.example/', key: 'envkey' });
  assert.deepEqual(kaneoCredentials({ env: { TEMPER_KANEO_URL: 'http://env.example' }, home }),
    { url: 'http://file.example', key: 'filekey' });
  assert.deepEqual(kaneoCredentials({ env: {}, home }), { url: 'http://file.example', key: 'filekey' });
});

let fake;
afterEach(async () => { await fake?.close(); fake = undefined; });
const board = (home) => new Promise((resolve) => {
  execFile(process.execPath, [BOARD, 'workspaces'], { env: { PATH: process.env.PATH, HOME: home } },
    (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
});

test('temper-board with no env reads the file', async () => {
  fake = await startFakeKaneo({ token: 'tok-SECRET-123' });
  const home = newHome();
  const file = writeKey(home, `url=${fake.url}\nkey=tok-SECRET-123\n`, 0o600);
  const ok = await board(home);
  assert.equal(ok.code, 0, ok.stderr);
  chmodSync(file, 0o644);
  const bad = await board(home);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /chmod 600/);
  assert.ok(!bad.stderr.includes('tok-SECRET-123'));
});
