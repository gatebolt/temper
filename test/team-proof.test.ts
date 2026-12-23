import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readProofItem, testFilesIn } from '../lib/team/core/proof.ts';

for (const dash of ['—', '–']) {
  test(`readProofItem: ${dash} separates the command from the result`, () => {
    const read = readProofItem(`node --test test/a.test.js  ${dash}  3 pass `);
    assert.deepEqual(read, { command: 'node --test test/a.test.js', result: '3 pass' });
  });
}

test('readProofItem: only the first dash separates, so a result may contain one', () => {
  assert.deepEqual(readProofItem('pnpm lint — clean — no warnings'), {
    command: 'pnpm lint',
    result: 'clean — no warnings',
  });
});

for (const [what, item] of [
  ['a hyphen as the separator', 'pnpm lint - clean'],
  ['no result', 'pnpm lint'],
  ['a dash and nothing after it', 'pnpm lint — '],
  ['a dash and nothing before it', '— clean'],
  ['a dash with no spaces', 'pnpm lint—clean'],
]) {
  test(`readProofItem: ${what} is refused with the expected shape`, () => {
    assert.deepEqual(readProofItem(item), { refused: `a proof item is <command> — <result>: ${item}` });
  });
}

const HIDING = [
  'npm test | tail -5',
  '`npm test`',
  'npm test; echo $?',
  'npm test || true',
  'npm test &',
  '! npm test',
  'echo $(npm test)',
];

for (const command of HIDING) {
  test(`readProofItem: ${command} is refused, since it hides its result`, () => {
    assert.deepEqual(readProofItem(`${command} — 3 pass`), {
      refused: `a proof command must show its own result, so it is written with no backtick, pipe, ;, ||, &, !, $(, <(, >( or line break, even inside quotes (&& is allowed): ${command}`,
    });
  });
}

for (const command of ['npm run build && npm test', 'npm test 2>&1']) {
  test(`readProofItem: ${command} is read`, () => {
    assert.deepEqual(readProofItem(`${command} — 3 pass`), { command, result: '3 pass' });
  });
}

test('readProofItem: backticks in the result are allowed', () => {
  assert.deepEqual(readProofItem('pnpm lint — `a.ts` is clean'), { command: 'pnpm lint', result: '`a.ts` is clean' });
});

test('readProofItem: a pipe in the result is allowed', () => {
  assert.deepEqual(readProofItem('pnpm lint — a | b'), { command: 'pnpm lint', result: 'a | b' });
});

test('testFilesIn: the test files the command names, once each', () => {
  const testFiles = ['test/a.test.ts', 'test/b.test.ts', 'test/d.test.ts'];
  const named = testFilesIn('node --test  ./test/b.test.ts test/a.test.ts test/b.test.ts test/c.test.ts', testFiles);
  assert.deepEqual(named, ['test/a.test.ts', 'test/b.test.ts']);
});

test('testFilesIn: a word may be the end of the path after a /', () => {
  const testFiles = ['packages/a/test/x.test.ts', 'packages/a/test/max.test.ts'];
  assert.deepEqual(testFilesIn('node --test test/x.test.ts', testFiles), ['packages/a/test/x.test.ts']);
  assert.deepEqual(testFilesIn('node --test x.test.ts', testFiles), ['packages/a/test/x.test.ts']);
});

test('testFilesIn: a word that holds more than the path names no file', () => {
  assert.deepEqual(testFilesIn(' node --test test/a.test.ts.bak x/test/a.test.ts ', ['test/a.test.ts']), []);
});
