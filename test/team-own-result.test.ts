import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hidesItsResult, joinsCommands, mentions, mentionsToRun, showsOwnResult } from '../lib/team/core/own-result.ts';

const TEST = 'node --test a.test.ts';
const TEST_IN_FOLDER = 'cd a && node --test';

type Row = { written: string; command: string; folder?: string; worktree?: string };

const SHOWN: Row[] = [
  { written: TEST, command: TEST },
  { written: TEST, command: `${TEST} 2>&1` },
  { written: TEST, command: `${TEST}  2>&1` },
  { written: TEST, command: `cd /w && ${TEST}` },
  { written: TEST, command: `cd /w/ && ${TEST} 2>&1`, folder: '/w/a' },
  { written: TEST, command: `cd .. && ${TEST}`, folder: '/w/a' },
  { written: TEST, command: `  ${TEST}\n` },
  { written: `${TEST} 2>&1`, command: TEST },
  { written: TEST_IN_FOLDER, command: TEST_IN_FOLDER },
  { written: TEST_IN_FOLDER, command: 'cd a/ && node --test' },
  { written: TEST_IN_FOLDER, command: 'cd "a" && node --test' },
  { written: TEST_IN_FOLDER, command: 'cd /w/a && node --test', folder: '/elsewhere' },
  { written: TEST_IN_FOLDER, command: 'cd /w && cd a && node --test', folder: '/w/a' },
  { written: TEST_IN_FOLDER, command: 'node --test', folder: '/w/a' },
  { written: 'cd /w/a && node --test', command: TEST_IN_FOLDER },
  { written: TEST, command: `cd "/my w" && ${TEST}`, folder: '/', worktree: '/my w' },
  { written: TEST, command: `cd '/my w' && ${TEST}`, folder: '/', worktree: '/my w' },
];

for (const { written, command, folder = '/w', worktree = '/w' } of SHOWN) {
  test(`${JSON.stringify(command)} started in ${folder} shows the result of ${written} in ${worktree}`, () => {
    assert.equal(showsOwnResult(written, { command, folder }, worktree), true);
  });
}

const NOT_SHOWN: Row[] = [
  { written: TEST, command: `${TEST} | tail -30` },
  { written: TEST, command: `${TEST} 2>&1 | tail -30` },
  { written: TEST, command: `${TEST}; echo $?` },
  { written: TEST, command: `${TEST} || true` },
  { written: TEST, command: `${TEST} &` },
  { written: TEST, command: `${TEST} > out.txt` },
  { written: TEST, command: `${TEST}\n2>&1` },
  { written: TEST, command: `cd /w &&\u00a0${TEST}` },
  { written: TEST, command: `${TEST}\u00a0` },
  { written: TEST, command: `${TEST}\u00a02>&1` },
  { written: TEST, command: `${TEST} b.test.ts` },
  { written: TEST, command: TEST, folder: '/w/a' },
  { written: TEST, command: `cd /tmp/copy && ${TEST}` },
  { written: TEST, command: `cd /wX && ${TEST}` },
  { written: TEST, command: `cd /w/a && ${TEST}` },
  { written: TEST, command: `cd /w; ${TEST}` },
  { written: TEST, command: `cd - && ${TEST}` },
  { written: TEST, command: `cd ~ && ${TEST}` },
  { written: TEST, command: `cd $PWD && ${TEST}` },
  { written: TEST, command: `cd /my w && ${TEST}`, folder: '/', worktree: '/my w' },
  { written: TEST_IN_FOLDER, command: TEST_IN_FOLDER, folder: '/w/a' },
];

for (const { written, command, folder = '/w', worktree = '/w' } of NOT_SHOWN) {
  test(`${JSON.stringify(command)} started in ${folder} does not show the result of ${written} in ${worktree}`, () => {
    assert.equal(showsOwnResult(written, { command, folder }, worktree), false);
  });
}

const MENTIONS: [written: string, logged: string, mentioned: boolean][] = [
  ['npm test', 'cd /w && npm test | tail -30', true],
  ['npm test', '(npm test); echo $?', true],
  ['npm test', 'npm test:unit; npm test', true],
  ['npm test 2>&1', 'npm test | tail -30', true],
  ['cd a && npm test', 'cd /w/a && npm test | tail', true],
  ['npm test', 'npm test:unit | tail', false],
  ['npm test', 'npm test-all', false],
  ['npm test', 'pnpm test | tail', false],
  ['npm test', 'npm run lint', false],
];

for (const [written, logged, mentioned] of MENTIONS) {
  test(`"${logged}" ${mentioned ? 'mentions' : 'does not mention'} ${written}`, () => {
    assert.equal(mentions(written, logged), mentioned);
  });
}

const MENTIONS_TO_RUN: [logged: string, mentioned: boolean][] = [
  ['npm run lint; npm test', true],
  ["cat > a.md <<'EOF'\n- npm test — 1 fail\nEOF", false],
  ["cat > a.md <<'EOF'\nEOF\nnpm test", true],
  ["cat > a.md <<'EOF'\nnot EOF\nnpm test\nEOF", false],
  ['cat > a.md <<-EOF\n\t- npm test\n\tEOF', false],
  ["cat > a.js <<'EOF'\ntest();\nEOF\nnpm test", true],
  ["cat > a.js <<'EOF' && npm test\ntest();\nEOF", true],
  ['cat > a.js <<A\nnpm test\nA\ncat > b.js <<B\nnpm test\nB', false],
];

for (const [logged, mentioned] of MENTIONS_TO_RUN) {
  test(`${JSON.stringify(logged)} ${mentioned ? 'mentions' : 'does not mention'} npm test as a command to run`, () => {
    assert.equal(mentionsToRun('npm test', logged), mentioned);
  });
}

const HIDING = [
  'npm test | tail',
  'npm test || true',
  'npm test; echo $?',
  'npm test &',
  'npm test & npm run lint',
  'npm test 2>&1 && npm run lint',
  '`npm test`',
  'npm test\nnpm run lint',
  'npm test\n2>&1',
  '! npm test',
  'cd a && ! npm test',
  '(! npm test)',
  '( ! npm test)',
  'echo $(npm test)',
  'cat <(npm test)',
  'npm run list > >(npm test)',
];

for (const written of HIDING) {
  test(`${JSON.stringify(written)} hides its result`, () => {
    assert.equal(hidesItsResult(written), true);
  });
}

const SHOWING = [
  'npm test',
  'npm test 2>&1',
  'npm run build && npm test',
  '(npm test)',
  "git log --grep='fix!'",
  'echo $HOME',
];

for (const written of SHOWING) {
  test(`"${written}" shows its result`, () => {
    assert.equal(hidesItsResult(written), false);
  });
}

const JOINED: [written: string, joined: boolean][] = [
  ['npm test', false],
  ['cd a && npm test', false],
  ['cd "/my w" && npm test', false],
  ["cd '/my w' && npm test", false],
  ['cd /my w && npm test', true],
  ['cd - && npm test', true],
  ['npm run build && npm test', true],
  ['cd a && npm run build && npm test', true],
];

for (const [written, joined] of JOINED) {
  test(`'${written}' ${joined ? 'joins commands' : 'is one command'}`, () => {
    assert.equal(joinsCommands(written), joined);
  });
}
