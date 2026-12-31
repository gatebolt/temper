import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readSessionLog } from '../lib/team/session-log.ts';
import { tempDir } from './helpers/temp-dir.ts';

const SESSION = '11111111-1111-4111-8111-111111111111';

const line = (id: string, command: string) =>
  `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } })}\n`;

function rig() {
  const home = tempDir('session-log-');
  const project = join(home, '.claude', 'projects', '-tmp-project');
  const helpers = join(project, SESSION, 'subagents');
  mkdirSync(helpers, { recursive: true });
  return { home, log: join(project, `${SESSION}.jsonl`), helper: join(helpers, 'agent-a1.jsonl'), helpers };
}

test("the session's commands and its helpers' are read from their files", () => {
  const { home, log, helper } = rig();
  writeFileSync(log, line('a', 'pnpm test'));
  writeFileSync(helper, line('b', 'pnpm lint'));
  assert.deepEqual(readSessionLog(home, SESSION, {}), {
    commands: [
      {
        toolUseId: 'a',
        command: 'pnpm test',
        exit: 'no-result',
        startedAt: null,
        backgroundEndedAt: null,
        wasRefused: false,
      },
      {
        toolUseId: 'b',
        command: 'pnpm lint',
        exit: 'no-result',
        startedAt: null,
        backgroundEndedAt: null,
        wasRefused: false,
      },
    ],
    skills: [],
  });
});

test('a session with no log throws', () => {
  const { home } = rig();
  assert.throws(() => readSessionLog(home, SESSION, {}), { message: `no log for session ${SESSION}` });
});

test("a folder in the log's place throws", () => {
  const { home, log } = rig();
  mkdirSync(log);
  assert.throws(() => readSessionLog(home, SESSION, {}), { message: `${log} is not a regular file` });
});

test("a helper's log that cannot be read throws", () => {
  const { home, log, helper } = rig();
  writeFileSync(log, line('a', 'ls'));
  writeFileSync(helper, line('b', 'ls'), { mode: 0 });
  assert.throws(() => readSessionLog(home, SESSION, {}), { code: 'EACCES', path: helper });
});

test('a session with no helpers folder has no helpers', () => {
  const { home, log, helpers } = rig();
  rmSync(helpers, { recursive: true });
  writeFileSync(log, line('a', 'ls'));
  assert.equal(readSessionLog(home, SESSION, {}).commands.length, 1);
});

test("a link in place of a helper's log throws", () => {
  const { home, log, helper } = rig();
  writeFileSync(log, line('a', 'ls'));
  const elsewhere = join(tempDir('elsewhere-'), 'log.jsonl');
  writeFileSync(elsewhere, line('b', 'ls'));
  symlinkSync(elsewhere, helper);
  assert.throws(() => readSessionLog(home, SESSION, {}), { message: `${helper} is not a regular file` });
});

test('a helpers folder that cannot be opened throws', () => {
  const { home, log, helper, helpers } = rig();
  writeFileSync(log, line('a', 'ls'));
  writeFileSync(helper, line('b', 'ls'));
  const sessionFolder = join(helpers, '..');
  for (const closed of [helpers, sessionFolder]) {
    chmodSync(closed, 0);
    try {
      assert.throws(() => readSessionLog(home, SESSION, {}), { code: 'EACCES', path: helpers });
    } finally {
      chmodSync(closed, 0o700);
    }
  }
});
