import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startFakeKaneo } from './helpers/fake-kaneo.mjs';
import {
  KEY_FILE_REL, BOT_FILE_REL, KeyFileError, keyFilePath, botFilePath, kaneoCredentials, readKaneoKey, readBotLogin, readBotEmail,
} from '../lib/keyfile.mjs';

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

test('a card session never falls back to the user\'s key file', () => {
  const home = newHome();
  writeKey(home, 'url=http://file.example\nkey=filekey\n', 0o600);
  assert.throws(() => kaneoCredentials({ env: { TEMPER_CARD: 'KAN-1', TEMPER_KANEO_KEY_FILE: '' }, home }),
    (err) => err instanceof KeyFileError && /only its own key file/.test(err.message));
});

function writeBot(home, text, mode) {
  const file = botFilePath(home);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  chmodSync(file, mode);
  return file;
}
const botRefusal = (home) => { try { readBotLogin({ home }); } catch (err) { return err; } assert.fail('expected a refusal'); };
const BOT_TEXT = 'url=http://k.example/\nemail=ai-snr-dev@gatebolt.com\npassword=PW-SECRET-9\n';

test('the bot login lives at ~/.config/temper/kaneo-bot and reads url, email, password', () => {
  assert.equal(BOT_FILE_REL, '.config/temper/kaneo-bot');
  const home = newHome();
  writeBot(home, BOT_TEXT, 0o600);
  assert.deepEqual(readBotLogin({ home }),
    { url: 'http://k.example', email: 'ai-snr-dev@gatebolt.com', password: 'PW-SECRET-9' });
});

test('bot login: refused at 0640, 0604 and 0644, accepted at 0600 and 0400', () => {
  for (const mode of [0o640, 0o604, 0o644]) {
    const home = newHome();
    writeBot(home, BOT_TEXT, mode);
    const err = botRefusal(home);
    assert.ok(err instanceof KeyFileError);
    assert.ok(err.message.includes('~/.config/temper/kaneo-bot'), err.message);
    assert.match(err.message, /chmod 600/);
  }
  for (const mode of [0o600, 0o400]) {
    const home = newHome();
    writeBot(home, BOT_TEXT, mode);
    assert.equal(readBotLogin({ home }).email, 'ai-snr-dev@gatebolt.com');
  }
});

test('bot login: a missing file gives the hidden-prompt hint', () => {
  const err = botRefusal(newHome());
  assert.ok(err instanceof KeyFileError);
  assert.match(err.message, /read -rs/);
  assert.match(err.message, /kaneo-bot/);
  assert.match(err.message, /email=<bot email>/);
});

test('bot login: a missing email= or password= line is named', () => {
  const home = newHome();
  writeBot(home, 'url=http://k.example\npassword=pw\n', 0o600);
  assert.match(botRefusal(home).message, /email=/);
  writeBot(home, 'url=http://k.example\nemail=a@b.c\n', 0o600);
  assert.match(botRefusal(home).message, /password=/);
  writeBot(home, 'email=a@b.c\npassword=pw\n', 0o600);
  assert.match(botRefusal(home).message, /url=/);
});

test('bot login: the password never appears in any error message', () => {
  const home = newHome();
  writeBot(home, BOT_TEXT, 0o644);
  assert.ok(!botRefusal(home).message.includes('PW-SECRET-9'));
  writeBot(home, 'url=http://k.example\npassword=PW-SECRET-9\n', 0o600);
  assert.ok(!botRefusal(home).message.includes('PW-SECRET-9'));
});

test('readBotEmail returns the bot= line, or null', () => {
  const home = newHome();
  assert.equal(readBotEmail({ home }), null);
  writeKey(home, 'url=http://k.example\nkey=abc\n', 0o600);
  assert.equal(readBotEmail({ home }), null);
  writeKey(home, 'url=http://k.example\nkey=abc\nbot=ai-snr-dev@gatebolt.com\n', 0o600);
  assert.equal(readBotEmail({ home }), 'ai-snr-dev@gatebolt.com');
});

test('readBotEmail refuses a placeholder or malformed bot= line, naming the file', () => {
  const home = newHome();
  for (const bot of ['ai-snr-dev@example.com', 'x@dev.example.net', 'X@Example.Org', 'ai-snr-dev']) {
    writeKey(home, `url=http://k.example\nkey=abc\nbot=${bot}\n`, 0o600);
    assert.throws(() => readBotEmail({ home }), (err) => err instanceof KeyFileError
      && err.message.includes('~/.config/temper/kaneo') && /placeholder|not an email/.test(err.message), bot);
  }
  for (const bot of ['bot@examples.com', 'bot@example.co.uk', 'bot@myexample.com']) {
    writeKey(home, `url=http://k.example\nkey=abc\nbot=${bot}\n`, 0o600);
    assert.equal(readBotEmail({ home }), bot);
  }
});

test('kaneoCredentials reads TEMPER_KANEO_KEY_FILE when set, and re-reads it on every call', () => {
  const home = newHome();
  writeKey(home, 'url=http://file.example\nkey=filekey\n', 0o600);
  const keyFile = join(home, 'session-key');
  writeFileSync(keyFile, 'url=http://s.example/\nkey=one\n');
  chmodSync(keyFile, 0o600);
  const env = { TEMPER_KANEO_KEY_FILE: keyFile, TEMPER_KANEO_URL: 'http://env.example', TEMPER_KANEO_TOKEN: 'envkey' };
  assert.deepEqual(kaneoCredentials({ env, home }), { url: 'http://s.example', key: 'one' });
  writeFileSync(keyFile, 'url=http://s.example\nkey=two\n');
  assert.equal(kaneoCredentials({ env, home }).key, 'two');
});

test('kaneoCredentials refuses a TEMPER_KANEO_KEY_FILE looser than 0600, naming that file', () => {
  const home = newHome();
  const keyFile = join(home, 'session-key');
  writeFileSync(keyFile, 'url=http://s.example\nkey=SECRET123\n');
  chmodSync(keyFile, 0o644);
  try { kaneoCredentials({ env: { TEMPER_KANEO_KEY_FILE: keyFile }, home }); assert.fail('expected a refusal'); } catch (err) {
    assert.ok(err instanceof KeyFileError);
    assert.ok(err.message.includes(keyFile), err.message);
    assert.ok(!err.message.includes('.config/temper/kaneo'), err.message);
    assert.match(err.message, /chmod 600/);
    assert.ok(!err.message.includes('SECRET123'));
  }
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
