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

test('readProofItem: a command with a pipe is refused', () => {
  const read = readProofItem('node --test test/a.test.js | tail -5 — 3 pass');
  assert.deepEqual(read, {
    refused: 'a proof command is written bare, with no backticks and no pipe: node --test test/a.test.js | tail -5',
  });
});

test('readProofItem: a command in backticks is refused, naming it', () => {
  assert.deepEqual(readProofItem('`node --test test/a.test.js` — 3 pass'), {
    refused: 'a proof command is written bare, with no backticks and no pipe: `node --test test/a.test.js`',
  });
});

test('readProofItem: backticks in the result are allowed', () => {
  assert.deepEqual(readProofItem('pnpm lint — `a.ts` is clean'), { command: 'pnpm lint', result: '`a.ts` is clean' });
});

test('readProofItem: a pipe in the result is allowed', () => {
  assert.deepEqual(readProofItem('pnpm lint — a | b'), { command: 'pnpm lint', result: 'a | b' });
});

test('testFilesIn: the changed files the command names, in its order, once each', () => {
  const changed = ['lib/a.ts', 'test/a.test.ts', 'test/b.test.ts'];
  const named = testFilesIn('node --test  ./test/b.test.ts test/a.test.ts test/b.test.ts test/c.test.ts', changed);
  assert.deepEqual(named, ['test/b.test.ts', 'test/a.test.ts']);
});

test('testFilesIn: only a whole token names a file', () => {
  assert.deepEqual(testFilesIn('node --test test/a.test.ts.bak x/test/a.test.ts', ['test/a.test.ts']), []);
});

for (const [what, command, planned] of [
  ['a relative folder', 'cd pkg && node --test test/a.test.js', 'pkg/test/a.test.js'],
  ['a folder written with ./ and a closing slash', 'cd ./pkg/ && node --test ./test/a.test.js', 'pkg/test/a.test.js'],
  ['a quoted folder', 'cd "my app" && node --test test/a.test.js', 'my app/test/a.test.js'],
  ['a path that climbs out of the folder', 'cd pkg && node --test ../test/a.test.js', 'test/a.test.js'],
  ['two folder changes', 'cd packages && cd a && node --test test/a.test.js', 'packages/a/test/a.test.js'],
  ['a second folder beside the first', 'cd packages/a && cd ../b && node --test a.test.js', 'packages/b/a.test.js'],
  ['the worktree itself', 'cd /work/tree && node --test test/a.test.js', 'test/a.test.js'],
  ['an absolute folder in the worktree', 'cd /work/tree/pkg && node --test test/a.test.js', 'pkg/test/a.test.js'],
  ['a folder worked out by a command', 'cd $(git rev-parse --show-toplevel) && node --test a.test.js', 'a.test.js'],
  ['a folder in the home', 'cd ~/tree && node --test test/a.test.js', 'test/a.test.js'],
] as const) {
  test(`testFilesIn: a file is found from ${what}`, () => {
    assert.deepEqual(testFilesIn(command, ['lib/a.js', planned]), [planned]);
  });
}

for (const [what, command, planned] of [
  ['in double quotes', 'pnpm vitest run "app/(shop)/cart.test.tsx"', 'app/(shop)/cart.test.tsx'],
  ['in single quotes', "pnpm vitest run './app/(shop)/cart.test.tsx'", 'app/(shop)/cart.test.tsx'],
  ['with backslashes', String.raw`pnpm vitest run app/\(shop\)/cart.test.tsx`, 'app/(shop)/cart.test.tsx'],
  ['with a space in it', 'node --test "test/a b.test.js"', 'test/a b.test.js'],
  ['in quotes, from a quoted folder', 'cd "my app" && node --test "test/a b.test.js"', 'my app/test/a b.test.js'],
] as const) {
  test(`testFilesIn: a path written ${what} names its file`, () => {
    assert.deepEqual(testFilesIn(command, ['lib/a.js', planned]), [planned]);
  });
}

for (const [what, command] of [
  ['a container', 'docker compose exec app sh -c "cd /app && vitest a.test.ts --run"'],
  ['another shell', 'bash -c "vitest a.test.ts --run"'],
  ['another shell, as its last word', 'sh -c "vitest a.test.ts"'],
  ['brackets', '(vitest a.test.ts --run)'],
  ['brackets, as its last word', '(vitest a.test.ts)'],
  ['curly brackets', '{ vitest a.test.ts; }'],
] as const) {
  test(`testFilesIn: a file is found in a command nested in ${what}`, () => {
    assert.deepEqual(testFilesIn(command, ['lib/a.ts', 'a.test.ts']), ['a.test.ts']);
  });
}

for (const [what, command] of [
  ['inside', 'sh -c "cd pkg && vitest a.test.ts"'],
  ['outside', 'cd pkg && sh -c "vitest a.test.ts"'],
  ['on both sides', 'cd packages && (cd ../pkg && vitest a.test.ts)'],
]) {
  test(`testFilesIn: a nested command with a folder change ${what} finds its file from there`, () => {
    assert.deepEqual(testFilesIn(command, ['a.test.ts', 'pkg/a.test.ts']), ['pkg/a.test.ts']);
  });
}

test('testFilesIn: a file in the text of an argument is not named', () => {
  assert.deepEqual(testFilesIn('node --test "x a.test.ts"', ['a.test.ts']), []);
});

for (const [what, command, planned] of [
  ['another package', 'cd other && node --test test/a.test.js', 'pkg/test/a.test.js'],
  ['another package, by its absolute folder', 'cd /work/other && node --test test/a.test.js', 'pkg/test/a.test.js'],
  ['a package, when the plan means the root', 'cd pkg && node --test test/a.test.js', 'test/a.test.js'],
  ['a folder whose name only ends the same', 'cd /work/my-pkg && node --test a.test.js', 'pkg/a.test.js'],
  ['the root, when the plan means a package', 'node --test test/a.test.js', 'pkg/test/a.test.js'],
] as const) {
  test(`testFilesIn: a file of the same name in ${what} is not the planned one`, () => {
    assert.deepEqual(testFilesIn(command, [planned]), []);
  });
}
