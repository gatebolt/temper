import assert from 'node:assert/strict';
import { test } from 'node:test';
import { proofUnder, readProofItem, testFilesIn } from '../lib/team/core/proof.ts';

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
    assert.deepEqual(readProofItem(item), { refused: 'a proof item is <command> — <result>', item });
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
      refused:
        'a proof command must show its own result, so it is written with no backtick, pipe, ;, ||, &, !, $(, <(, >( or line break, even inside quotes (&& is allowed)',
      item: command,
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

test('proofUnder: the proof listed under one key, in its order', () => {
  const lint = { key: 'gates', command: 'pnpm lint', mustExit: 'pass' } as const;
  const look = { key: 'evidence', command: 'git log', mustExit: 'any' } as const;
  const tests = { key: 'gates', command: 'pnpm test', mustExit: 'pass' } as const;
  assert.deepEqual(proofUnder('gates', [lint, look, tests]), [lint, tests]);
});

test('testFilesIn: the test files the command names, once each', () => {
  const testFiles = ['test/a.test.ts', 'test/b.test.ts', 'test/d.test.ts'];
  const command = 'node --test  ./test/b.test.ts test/a.test.ts test/b.test.ts test/c.test.ts';
  assert.deepEqual(testFilesIn(command, testFiles, '/w'), ['test/a.test.ts', 'test/b.test.ts']);
});

const CSV_TEST = 'packages/a/test/csv.test.ts';
const NAMING: [command: string, named: boolean][] = [
  [`pytest ${CSV_TEST}::test_a`, true],
  [`vitest run ${CSV_TEST}:12`, true],
  [`node --test "${CSV_TEST}"`, true],
  [`node --test '${CSV_TEST}'`, true],
  [`node --test /w/${CSV_TEST}`, true],
  ['cd packages/a/lib && node --test ../test/csv.test.ts', true],
  ['cd packages/a && node --test ./test/csv.test.ts', true],
  ['pnpm --filter a test test/csv.test.ts', true],
  ['pnpm --filter a test ./csv.test.ts', true],
  ['node --test test/my-csv.test.ts', false],
  ['node --test my-csv.test.ts', false],
  ['node --test test/csv.test.ts.bak', false],
  ['node --test /elsewhere/csv.test.ts', false],
  ['cd packages/b && node --test ../test/csv.test.ts', false],
  ['cd packages/a/test && npm test', false],
];

for (const [command, named] of NAMING) {
  test(`testFilesIn: ${command} ${named ? 'names' : 'does not name'} ${CSV_TEST}`, () => {
    assert.deepEqual(testFilesIn(command, [CSV_TEST], '/w'), named ? [CSV_TEST] : []);
  });
}
