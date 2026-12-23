import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hidesItsResult, joinsCommands, mentions, showsOwnResult } from '../lib/team/core/own-result.ts';

const WORKTREE = '/w';
const TEST = 'node --test a.test.ts';
const TEST_IN_FOLDER = 'cd a && node --test';

const SHOWN: [written: string, logged: string][] = [
  [TEST, TEST],
  [TEST, `${TEST} 2>&1`],
  [TEST, `cd /w && ${TEST}`],
  [TEST, `cd /w && ${TEST} 2>&1`],
  [TEST, `  ${TEST}\n`],
  [`${TEST} 2>&1`, TEST],
  [TEST_IN_FOLDER, 'cd /w/a && node --test'],
  [TEST_IN_FOLDER, 'cd /w && cd a && node --test'],
  ['cd /w/a && node --test', TEST_IN_FOLDER],
];

for (const [written, logged] of SHOWN) {
  test(`the call ${JSON.stringify(logged)} shows the result of ${written}`, () => {
    assert.equal(showsOwnResult(written, logged, WORKTREE), true);
  });
}

const NOT_SHOWN = [
  `${TEST} | tail -30`,
  `${TEST} 2>&1 | tail -30`,
  `${TEST}; echo $?`,
  `${TEST} || true`,
  `${TEST} &`,
  `${TEST} > out.txt`,
  `cd /tmp/copy && ${TEST}`,
  `cd /w-copy && ${TEST}`,
  `cd /w/a && ${TEST}`,
  `cd /w; ${TEST}`,
  `${TEST} b.test.ts`,
];

for (const logged of NOT_SHOWN) {
  test(`the call "${logged}" does not show the result of ${TEST}`, () => {
    assert.equal(showsOwnResult(TEST, logged, WORKTREE), false);
  });
}

test('a logged call mentions the command it holds, with or without 2>&1', () => {
  assert.equal(mentions(TEST, `cd /w && ${TEST} | tail -30`), true);
  assert.equal(mentions(`${TEST} 2>&1`, `${TEST} | tail -30`), true);
  assert.equal(mentions(TEST, 'node --test b.test.ts'), false);
});

const HIDING = [
  'npm test | tail',
  'npm test || true',
  'npm test; echo $?',
  'npm test &',
  'npm test & npm run lint',
  'npm test 2>&1 && npm run lint',
  '`npm test`',
  'npm test\nnpm run lint',
  '! npm test',
  'cd a && ! npm test',
];

for (const written of HIDING) {
  test(`${JSON.stringify(written)} hides its result`, () => {
    assert.equal(hidesItsResult(written), true);
  });
}

for (const written of ['npm test', 'npm test 2>&1', 'npm run build && npm test', "git log --grep='fix!'"]) {
  test(`"${written}" shows its result`, () => {
    assert.equal(hidesItsResult(written), false);
  });
}

const JOINED: [written: string, joined: boolean][] = [
  ['npm test', false],
  ['cd a && npm test', false],
  ['cd "my folder" && npm test', false],
  ['npm run build && npm test', true],
  ['cd a && npm run build && npm test', true],
];

for (const [written, joined] of JOINED) {
  test(`"${written}" ${joined ? 'joins commands' : 'is one command'}`, () => {
    assert.equal(joinsCommands(written), joined);
  });
}
