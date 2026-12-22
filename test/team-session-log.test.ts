import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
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

const unreadableFor = (home: string) => {
  const read = readSessionLog(home, SESSION, {});
  assert.ok('unreadable' in read, JSON.stringify(read));
  return read.unreadable;
};

test("the session's commands and its helper agents' are read from their files", () => {
  const { home, log, helper } = rig();
  writeFileSync(log, line('a', 'pnpm test'));
  writeFileSync(helper, line('b', 'pnpm lint'));
  assert.deepEqual(readSessionLog(home, SESSION, {}), {
    commands: [
      { toolUseId: 'a', command: 'pnpm test', exit: 'no-result' },
      { toolUseId: 'b', command: 'pnpm lint', exit: 'no-result' },
    ],
    skills: [],
  });
});

test("the log is found under CLAUDE_CONFIG_DIR when it's set", () => {
  const { home, log } = rig();
  writeFileSync(log, line('a', 'ls'));
  const read = readSessionLog(tempDir('elsewhere-'), SESSION, { CLAUDE_CONFIG_DIR: join(home, '.claude') });
  assert.ok(!('unreadable' in read));
});

test('a session with no log is unreadable', () => {
  const { home } = rig();
  assert.equal(unreadableFor(home), `no log for session ${SESSION} in Claude Code's projects folder`);
});

test("a folder in the log's place is unreadable", () => {
  const { home, log } = rig();
  mkdirSync(log);
  assert.equal(unreadableFor(home), `${log} is not a regular file`);
});

test('a log with no readable line is unreadable', () => {
  const { home, log } = rig();
  writeFileSync(log, 'not JSON\n');
  assert.equal(unreadableFor(home), "the session's log has no readable line");
});

test("a log that can't be opened is unreadable", () => {
  const { home, log } = rig();
  writeFileSync(log, line('a', 'ls'), { mode: 0 });
  assert.match(unreadableFor(home), new RegExp(`^the session's log couldn't be read: EACCES.*'${log}'$`));
});

test("a helper agent's log that can't be opened makes the whole log unreadable", () => {
  const { home, log, helper } = rig();
  writeFileSync(log, line('a', 'ls'));
  writeFileSync(helper, line('b', 'ls'), { mode: 0 });
  assert.match(unreadableFor(home), new RegExp(`^the session's log couldn't be read: EACCES.*'${helper}'$`));
});

test("a helper folder that can't be listed makes the whole log unreadable", () => {
  const { home, log, helpers } = rig();
  writeFileSync(log, line('a', 'ls'));
  chmodSync(helpers, 0);
  try {
    assert.match(unreadableFor(home), new RegExp(`^the session's log couldn't be read: EACCES.*'${helpers}'$`));
  } finally {
    chmodSync(helpers, 0o700);
  }
});
