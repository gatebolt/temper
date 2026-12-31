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
  assert.deepEqual([...new Set([...snapshots.values()].map(({ folder }) => folder))], ['/work/repo']);
});

test('a command that GNU timeout stopped ran out of time', () => {
  assert.deepEqual(exits(bash('a', 'timeout 60 pnpm test'), errored('a', 'Exit code 124')), ['timed-out']);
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

test('only a command that a hook refused before it started was refused', () => {
  const HOOK_ERROR = 'PreToolUse:Bash hook error: not allowed';
  const lines = [
    [bash('a'), errored('a', HOOK_ERROR)],
    [bash('b'), errored('b', `Exit code 1\n${HOOK_ERROR}`)],
    [bash('c'), succeeded('c'), result('c', HOOK_ERROR)],
    [bash('d'), result('d', HOOK_ERROR, {}, false)],
    [bash('e')],
  ].flat();
  assert.deepEqual(
    read(text(...lines)).commands.map(({ wasRefused }) => wasRefused),
    [true, false, false, false, false],
  );
});

test("a helper's result that does not say how the command ran is no result, not a pass", () => {
  const moved = 'Command did not finish in time and was moved to the background with ID: b1.';
  const helper = text(bash('a'), result('a', 'ok', undefined, false), bash('b'), result('b', moved));
  const { commands } = read(text(bash('s'), succeeded('s')), [helper]);
  assert.deepEqual(
    commands.map(({ toolUseId, exit }) => [toolUseId, exit]),
    [
      ['s', 'passed'],
      ['a', 'no-result'],
      ['b', 'no-result'],
    ],
  );
});

for (const details of [{ exitMeaning: 'no_match' }, { returnCodeInterpretation: 'Files differ' }]) {
  test(`a result with ${Object.keys(details)[0]} alone is failed`, () => {
    assert.deepEqual(exits(bash('a'), succeeded('a', details)), ['failed']);
  });
}

const ENDED = '2026-12-30T10:00:00.000Z';
const started = (id: string) => succeeded(id, { backgroundTaskId: 'b1' });
const ended = (id: string, ending: string) => ({
  type: 'queue-operation',
  operation: 'enqueue',
  timestamp: ENDED,
  content: `<task-notification>
<tool-use-id>${id}</tool-use-id>
<status>completed</status>
<summary>Background command "Run the test" ${ending}</summary>
</task-notification>`,
});
const outcomes = (...lines: object[]) =>
  read(text(...lines)).commands.map(({ exit, backgroundEndedAt }) => [exit, backgroundEndedAt]);

const ENDINGS: [string, string][] = [
  ['completed (exit code 0)', 'passed'],
  ['failed with exit code 1', 'failed'],
  ['failed with exit code 124', 'timed-out'],
  ['failed with exit code 129', 'no-result'],
  ['failed with exit code 137', 'no-result'],
  ['failed with exit code 143', 'no-result'],
  ['failed with exit code 144', 'no-result'],
  ['was stopped', 'no-result'],
];
for (const [ending, exit] of ENDINGS) {
  test(`a background command that ${ending} is ${exit}, at the time it ended`, () => {
    assert.deepEqual(outcomes(bash('a'), started('a'), ended('a', ending)), [[exit, Date.parse(ENDED)]]);
  });
}

for (const [how, input] of [
  ['the role asked for it', { run_in_background: true }],
  ['Claude Code moved it there by itself', {}],
] as const) {
  test(`a command counts by its background end when ${how}`, () => {
    const call = use('a', 'Bash', { command: 'pnpm test', ...input });
    const lines = [call, started('a'), ended('a', 'failed with exit code 1')];
    assert.deepEqual(outcomes(...lines), [['failed', Date.parse(ENDED)]]);
  });
}

test('a command with no recorded end has no end time, in the background or not', () => {
  const lines = [bash('a'), started('a'), bash('b'), succeeded('b')];
  assert.deepEqual(outcomes(...lines), [
    ['background', null],
    ['passed', null],
  ]);
});

test("a helper's command whose result has no details counts by the end in the helper's log", () => {
  const helper = text(bash('h'), result('h', 'ok', undefined, false), ended('h', 'completed (exit code 0)'));
  const { commands } = read(text(bash('a'), succeeded('a')), [helper]);
  assert.deepEqual(commands.at(-1), {
    toolUseId: 'h',
    command: 'pnpm test',
    exit: 'passed',
    startedAt: null,
    backgroundEndedAt: Date.parse(ENDED),
    wasRefused: false,
  });
});

test('a command started when the line that holds its call was written', () => {
  const at = '2026-12-30T09:00:00.000Z';
  const lines = [
    { ...bash('a'), timestamp: at },
    { ...succeeded('a'), timestamp: ENDED },
    bash('b'),
    { ...bash('c'), timestamp: 'soon' },
  ];
  assert.deepEqual(
    read(text(...lines)).commands.map(({ startedAt }) => startedAt),
    [Date.parse(at), null, null],
  );
});

test('only Bash calls are commands', () => {
  assert.deepEqual(exits(use('a', 'Monitor', { command: 'ls' }), succeeded('a')), []);
});

test('a last line cut in half is left out', () => {
  const cut = `${text(bash('a'))}${JSON.stringify(succeeded('a')).slice(0, 40)}`;
  assert.deepEqual(read(cut).commands, [
    {
      toolUseId: 'a',
      command: 'pnpm test',
      exit: 'no-result',
      startedAt: null,
      backgroundEndedAt: null,
      wasRefused: false,
    },
  ]);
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
  const replay = text(bash('a', 'pnpm lint'), errored('a', 'Exit code 1'));
  assert.deepEqual(read(text(bash('a'), succeeded('a')), [replay]).commands, [
    {
      toolUseId: 'a',
      command: 'pnpm test',
      exit: 'passed',
      startedAt: null,
      backgroundEndedAt: null,
      wasRefused: false,
    },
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
  for (const session of ['', '\n', '{"type":"user"']) {
    assert.throws(() => read(session), { message: "the session's log has no readable line" });
  }
});

const DAMAGED = ['not JSON', '[1]', 'null'];

test("a damaged line in the session's log throws", () => {
  for (const damaged of DAMAGED) {
    const session = `${text(bash('a'))}${damaged}\n${text(succeeded('a'))}`;
    assert.throws(() => read(session), { message: "the session's log has a line that is not a JSON object" });
    assert.throws(() => read(`${damaged}\n`), { message: "the session's log has a line that is not a JSON object" });
  }
});

test("a damaged line in a helper's log throws", () => {
  for (const damaged of DAMAGED) {
    const helper = `${text(bash('h'))}${damaged}\n${text(succeeded('h'))}`;
    assert.throws(() => read(text(bash('a')), [helper]), {
      message: "a helper's log has a line that is not a JSON object",
    });
  }
});

test("a helper's last line cut in half is left out, and its empty log holds nothing", () => {
  const cut = `${text(bash('h'))}{"type":"user"`;
  const { commands } = read(text(bash('a')), [cut, '']);
  assert.deepEqual(
    commands.map(({ toolUseId }) => toolUseId),
    ['a', 'h'],
  );
});
