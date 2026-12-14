import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ancestors, descendants, parsePs, reapRun } from '../lib/reap.mjs';

// The runner is 100 (under 50, under 1); the run's root is 200, with a child 201 and a grandchild 202 that
// called setsid; 300 is a stranger, 400 a zombie under the root, and 500 an orphan holding the marker.
const PS = `    1     0 Ss
   50     1 S
  100    50 S
  200   100 S
  201   200 S
  202   201 Ss
  300     1 S
  400   200 Z
  500     1 Ss
`;

test('the process tree walk finds the root, its descendants, and the runner\'s ancestors; zombies are left out', () => {
  const rows = parsePs(PS);
  assert.ok(!rows.some((r) => r.pid === 400));
  assert.deepEqual([...descendants(rows, 200)].sort(), [200, 201, 202]);
  assert.deepEqual([...ancestors(rows, 100)].sort((a, b) => a - b), [1, 50, 100]);
});

test('a reap kills the descendants and the marked processes, never the runner or its ancestors', () => {
  const killed = [];
  const exec = (cmd, args) => {
    if (cmd === 'ps' && args[0] === '-axo') return killed.length ? PS.split('\n').filter((l) => !killed.includes(Number(l.trim().split(/\s+/)[0]))).join('\n') : PS;
    if (cmd === 'ps' && args[0] === '-E') return '  500 node -e x HOME=/h TEMPER_RUN_ID=abc PATH=/bin\n  300 node TEMPER_RUN_ID=abcd\n  100 node runner TEMPER_RUN_ID=abc\n';
    throw new Error(`unexpected ${cmd}`);
  };
  const got = reapRun({ rootPid: 200, runId: 'abc', platform: 'darwin', exec, kill: (pid) => killed.push(pid), self: 100 });
  assert.deepEqual(got.sort((a, b) => a - b), [200, 201, 202, 500]);
  assert.deepEqual(killed.sort((a, b) => a - b), [200, 201, 202, 500]);
});
