import assert from 'node:assert/strict';
import { PassThrough, Writable } from 'node:stream';
import { test } from 'node:test';
import { Cancelled, NoTerminal, createTerminal } from '../lib/vm/terminal.ts';

class FakeInput extends PassThrough {
  isTTY = true;
  isRaw = false;
  rawModes: boolean[] = [];
  setRawMode(on: boolean) {
    this.isRaw = on;
    this.rawModes.push(on);
    return this;
  }
}

function setup({ tty = true } = {}) {
  const input = new FakeInput();
  input.isTTY = tty;
  let written = '';
  const output = Object.assign(
    new Writable({
      write(chunk, _encoding, done) {
        written += chunk;
        done();
      },
    }),
    { isTTY: tty },
  );
  const controller = new AbortController();
  const term = createTerminal({
    input,
    output,
    signal: controller.signal,
    interrupt: () => controller.abort(),
    quietMs: 5,
  });
  // Until the question was put, for the nth time.
  const asked = async (question: string, times = 1) => {
    while (written.split(question).length <= times) await new Promise((resolve) => setTimeout(resolve, 1));
  };
  return { input, term, asked, written: () => written, abort: () => controller.abort() };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));
const PASTE_ON = '\x1b[?2004h';
const PASTE_OFF = '\x1b[?2004l';

async function typeSecret(...chunks: (string | Buffer)[]) {
  const t = setup();
  const answer = t.term.secret('GitHub token:');
  await t.asked('token:');
  for (const chunk of chunks) {
    t.input.write(chunk);
    await tick();
  }
  const value = await answer;
  t.term.close();
  assert.deepEqual(t.input.rawModes, [true, false]);
  return { value, written: t.written() };
}

test('a secret is read in raw mode and none of it is written', async () => {
  const { value, written } = await typeSecret('g', 'h', 'p', '_', 'Z', '9', '\r');
  assert.equal(value, 'ghp_Z9');
  assert.equal(written, `${PASTE_ON}GitHub token: (hidden) ${PASTE_OFF}\n`);
});

test('a pasted secret is one answer however it arrives', async () => {
  for (const [chunks, expected] of [
    [['\x1b[200~ghp_x \r\n\x1b[201~'], 'ghp_x'],
    [['\x1b[200~ghp_', 'abc', 'def\x1b[201~', '\r'], 'ghp_abcdef'],
    [['\x1b[2', '00~ghp_abc\x1b', '[201~\r'], 'ghp_abc'],
    [['\x1b[200~\nghp_abc\n', 'more\n\x1b[201~'], 'ghp_abc'],
    [['ghp_', 'abc\r'], 'ghp_abc'],
    [['ghp_abc\n'], 'ghp_abc'],
    [['ghp_abc\rrest\r'], 'ghp_abc'],
    [[Buffer.from([0xc3]), Buffer.from([0xa9, 0x0d])], 'é'],
  ] as [(string | Buffer)[], string][]) {
    assert.equal((await typeSecret(...chunks)).value, expected, JSON.stringify(chunks));
  }
});

test('a secret can be corrected, and other keys leave it alone', async () => {
  for (const [keys, expected] of [
    ['abx\x7fc\r', 'abc'],
    ['abx\bc\r', 'abc'],
    ['\x7fa\r', 'a'],
    ['a😀\x7fb\r', 'ab'],
    ['wrong\x15right\r', 'right'],
    ['a\x1b[D\x1b[3~\x1bOPb\t\r', 'ab'],
    ['\x1bab\r', 'ab'],
    ['a\x1b[[Ab\r', 'ab'],
    ['a\x1b]11;rgb:0000/0000/0000\x07b\r', 'ab'],
    ['a\x1b]11;rgb:0000/0000/0000\x1b\\b\r', 'ab'],
    ['a\x9bb\r', 'ab'],
  ]) {
    assert.equal((await typeSecret(keys)).value, expected, JSON.stringify(keys));
  }
});

test('the terminal is normal again however a secret ends', async () => {
  for (const [end, expected] of [
    [(t) => t.input.write('abc\x03'), Cancelled],
    [(t) => t.input.write('abc\x04'), Cancelled],
    [(t) => t.input.write('\x1b[200~abc\x03'), Cancelled],
    [(t) => t.input.end(), Cancelled],
    [(t) => t.abort(), Cancelled],
    [(t) => t.input.destroy(new Error('the terminal went away')), /the terminal went away/],
    [(t) => t.input.destroy(), Cancelled],
  ] as [(t: ReturnType<typeof setup>) => void, typeof Cancelled | RegExp][]) {
    const t = setup();
    const answer = t.term.secret('GitHub token:');
    await t.asked('token:');
    end(t);
    await assert.rejects(answer, expected);
    t.term.close();
    t.term.close();
    assert.equal(t.input.isRaw, false);
    assert.deepEqual(t.input.rawModes, [true, false]);
    assert.doesNotMatch(t.written(), /abc/);
    assert.ok(t.written().includes(PASTE_OFF));
    assert.equal(t.input.listenerCount('data'), 0);
  }
});

test('ask gives the line without the spaces round it', async () => {
  const t = setup();
  const answer = t.term.ask('Kaneo URL:');
  await t.asked('URL:');
  t.input.write(' https://kaneo.example.com \r');
  assert.equal(await answer, 'https://kaneo.example.com');
  assert.match(t.written(), /Kaneo URL: /);
});

test('what is pasted after the answer to ask is not shown', async () => {
  const t = setup();
  const answer = t.term.ask('Kaneo URL:');
  await t.asked('URL:');
  t.input.write('https://k.example\rSECRET\r');
  assert.equal(await answer, 'https://k.example');
  await tick();
  assert.doesNotMatch(t.written(), /SECRET/);
});

test('Ctrl-C, Ctrl-D and a signal cancel ask and confirm', async () => {
  for (const end of [
    (t: ReturnType<typeof setup>) => t.input.write('\x03'),
    (t: ReturnType<typeof setup>) => t.input.write('\x04'),
    (t: ReturnType<typeof setup>) => t.abort(),
  ]) {
    for (const kind of ['ask', 'confirm'] as const) {
      const t = setup();
      const answer = t.term[kind]('Sure?');
      await t.asked('Sure?');
      end(t);
      await assert.rejects(answer, Cancelled);
    }
  }
});

test('confirm is Yes only for y or yes', async () => {
  for (const [typed, expected] of [
    ['y', true],
    ['Y', true],
    ['YES', true],
    [' yes ', true],
    ['', false],
    ['n', false],
    ['yep', false],
    ['ok', false],
  ] as [string, boolean][]) {
    const t = setup();
    const answer = t.term.confirm('Stop now?');
    await t.asked('Stop now?');
    t.input.write(`${typed}\r`);
    assert.equal(await answer, expected, JSON.stringify(typed));
    assert.match(t.written(), /Stop now\? \[y\/N\] /);
  }
});

test('questions follow each other on one terminal', async () => {
  const t = setup();
  const url = t.term.ask('URL:');
  await t.asked('URL:');
  t.input.write('u\r');
  assert.equal(await url, 'u');
  const key = t.term.secret('Key:');
  await t.asked('Key:');
  t.input.write('SECRET\r');
  assert.equal(await key, 'SECRET');
  const sure = t.term.confirm('Sure?');
  await t.asked('Sure?');
  t.input.write('y\r');
  assert.equal(await sure, true);
  assert.doesNotMatch(t.written(), /SECRET/);
});

test('without a terminal nothing is asked', async () => {
  const t = setup({ tty: false });
  assert.equal(t.term.isTTY, false);
  for (const kind of ['ask', 'confirm', 'secret'] as const) await assert.rejects(t.term[kind]('Key:'), NoTerminal);
  assert.equal(t.written(), '');
  assert.deepEqual(t.input.rawModes, []);
});

test('an empty secret is asked for again', async () => {
  const t = setup();
  const answer = t.term.secret('Key:');
  await t.asked('Key:');
  t.input.write('\r');
  await t.asked('Key:', 2);
  t.input.write('  \r');
  await t.asked('Key:', 3);
  t.input.write('abc\r');
  assert.equal(await answer, 'abc');
});

test('a secret that may be left out is given back empty', async () => {
  const t = setup();
  const answer = t.term.secret('Key, or Enter:', { orNone: true });
  await t.asked('Key, or Enter:');
  t.input.write('\r');
  assert.equal(await answer, '');
});

test('a line can be corrected as it is typed, and the screen follows', async () => {
  const t = setup();
  const answer = t.term.ask('URL:');
  await t.asked('URL:');
  for (const keys of ['ab', 'x', '\x7f', 'c\x1b[D', '\r']) {
    t.input.write(keys);
    await tick();
  }
  assert.equal(await answer, 'abc');
  assert.equal(t.written(), `${PASTE_ON}URL: abx\b \bc${PASTE_OFF}\n`);
});

test('the terminal stays quiet from the first question until it is closed', async () => {
  const t = setup();
  t.term.close();
  assert.deepEqual(t.input.rawModes, []);
  const answer = t.term.ask('URL:');
  await t.asked('URL:');
  t.input.write('u\r');
  await answer;
  assert.equal(t.input.isRaw, true);
  const before = t.written();
  t.input.write('SECRET\r');
  await tick();
  assert.equal(t.written(), before);
  t.term.close();
  t.term.close();
  assert.deepEqual(t.input.rawModes, [true, false]);
  assert.equal(t.written(), before);
});
