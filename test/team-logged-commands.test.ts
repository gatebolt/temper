import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readLoggedCommands } from '../lib/team/core/logged-commands.ts';
import { readSnapshots } from '../lib/team/worktree-snapshots.ts';

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/team/${name}`, import.meta.url));
const captured = () => readLoggedCommands({ session: readFileSync(fixture('session-log.jsonl'), 'utf8'), helpers: [] });

const use = (id: string, name: string, input: object) => ({
  type: 'assistant',
  message: { content: [{ type: 'tool_use', id, name, input }] },
});
const bash = (id: string, command = 'pnpm test') => use(id, 'Bash', { command });
const skill = (id: string, name: string) => use(id, 'Skill', { skill: name });
const result = (id: string, content: string, toolUseResult?: unknown, isError?: boolean) => ({
  type: 'user',
  message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] },
  toolUseResult,
});
const succeeded = (id: string, details: object = {}) => result(id, 'ok', { interrupted: false, ...details }, false);
const errored = (id: string, content: string) => result(id, content, `Error: ${content}`, true);

const text = (...lines: object[]) => lines.map((line) => `${JSON.stringify(line)}\n`).join('');
const read = (session: string, helpers: string[] = []) => readLoggedCommands({ session, helpers });
const exits = (...lines: object[]) => read(text(...lines)).commands.map(({ exit }) => exit);

test('a captured log gives each command with how it ended', () => {
  assert.deepEqual(
    captured().commands.map(({ command, exit }) => [command, exit]),
    [
      ['cat a.txt', 'passed'],
      ['node --test test/fail.test.mjs', 'failed'],
      ['sleep 2', 'background'],
      ['node --test test/fail.test.mjs | tail -3', 'passed'],
      ['grep nothing-like-this a.txt', 'failed'],
      ['echo script-edit >> a.txt', 'passed'],
      ['cat a.txt', 'passed'],
    ],
  );
});

test('a captured log lists the skill it loaded', () => {
  assert.deepEqual(captured().skills, ['superpowers:test-driven-development']);
});

test('the ids of a captured log are the ids its snapshots were saved under', () => {
  const snapshots = readSnapshots(fixture('session-log-snapshots.jsonl'));
  const ids = captured().commands.map(({ toolUseId }) => toolUseId);
  assert.deepEqual(ids, [...snapshots.keys()]);
});

const WITHOUT_RESULT: [string, object[]][] = [
  ['a command killed with 137', [errored('a', 'Exit code 137')]],
  ['a command killed with 143', [errored('a', 'Exit code 143\nCommand timed out after 10m 0s')]],
  ['a command the guard refused', [errored('a', 'PreToolUse:Bash hook error: temper guard: no')]],
  ['an interrupted command', [succeeded('a', { interrupted: true })]],
  ['a command with no result', []],
];
for (const [what, results] of WITHOUT_RESULT) {
  test(`${what} has no result`, () => {
    assert.deepEqual(exits(bash('a'), ...results), ['no-result']);
  });
}

test('only Bash calls are commands', () => {
  assert.deepEqual(exits(use('a', 'Monitor', { command: 'ls' }), succeeded('a')), []);
});

test('a last line cut in half is left out', () => {
  const cut = `${text(bash('a'))}${JSON.stringify(succeeded('a')).slice(0, 40)}`;
  assert.deepEqual(read(cut).commands, [{ toolUseId: 'a', command: 'pnpm test', exit: 'no-result' }]);
});

test('a result in a copy of a request is ignored', () => {
  const copy = { ...succeeded('a'), type: 'api-request-blob' };
  assert.deepEqual(exits(bash('a'), copy, errored('a', 'Exit code 1')), ['failed']);
});

test("a helper's commands count and its skills do not", () => {
  const helper = text(bash('h', 'pnpm lint'), succeeded('h'), skill('s', 'gates'), succeeded('s'));
  const { commands, skills } = read(text(bash('a'), succeeded('a')), [helper]);
  assert.deepEqual(
    commands.map(({ command }) => command),
    ['pnpm test', 'pnpm lint'],
  );
  assert.deepEqual(skills, []);
});

test("a call a helper's log repeats from the session counts once, as the session has it", () => {
  const replay = text(bash('a'), errored('a', 'Exit code 1'));
  assert.deepEqual(read(text(bash('a'), succeeded('a')), [replay]).commands, [
    { toolUseId: 'a', command: 'pnpm test', exit: 'passed' },
  ]);
});

test('a skill call that failed or has no result does not count', () => {
  const session = text(
    skill('a', 'loaded'),
    result('a', 'Launching skill: loaded'),
    skill('b', 'unknown'),
    errored('b', '<tool_use_error>Unknown skill: unknown</tool_use_error>'),
    skill('c', 'unanswered'),
  );
  assert.deepEqual(read(session).skills, ['loaded']);
});

test('a log with no readable line throws', () => {
  for (const session of ['', 'not JSON\n[1]\nnull\n']) {
    assert.throws(() => read(session), { message: "the session's log has no readable line" });
  }
});
