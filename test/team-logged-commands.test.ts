import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readLoggedCommands, type SessionLog } from '../lib/team/core/logged-commands.ts';

const FIXTURE = readFileSync(new URL('./fixtures/team/session-log.jsonl', import.meta.url), 'utf8');

const use = (id: string, name: string, input: object) => ({
  type: 'assistant',
  message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
});
const bash = (id: string, command = 'pnpm test') => use(id, 'Bash', { command });
const result = (id: string, content: unknown, toolUseResult?: unknown, fields: object = {}) => ({
  type: 'user',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...fields }] },
  toolUseResult,
});
const ran = { stdout: '', stderr: '', interrupted: false };
const succeeded = (id: string, details: object = {}) => result(id, 'ok', { ...ran, ...details }, { is_error: false });
const errored = (id: string, content: unknown) => result(id, content, `Error: ${String(content)}`, { is_error: true });

const text = (...lines: object[]) => lines.map((line) => `${JSON.stringify(line)}\n`).join('');

function read(session: string, helpers: string[] = []): SessionLog {
  const log = readLoggedCommands({ session, helpers });
  assert.ok(!('unreadable' in log), JSON.stringify(log));
  return log;
}
const exits = (...lines: object[]) => read(text(...lines)).commands.map(({ exit }) => exit);

test("the probe's real log gives each command with how it ended", () => {
  const { commands, skills } = read(FIXTURE);
  assert.deepEqual(
    commands.map(({ command, exit }) => [command, exit]),
    [
      ["cat > new.js <<'X'\nexport const n = 1;\nX", 'passed'],
      ["sed -i.bak 's/1/2/' a.js", 'passed'],
      ["node -e \"require('fs').writeFileSync('made-by-node.js','x')\"", 'passed'],
      ['node -e "process.exit(1)"', 'failed'],
      ['node -e "process.exit(1)" | tail -5', 'passed'],
      ['cd /tmp && node -e "process.exit(3)"; echo "exit $?"', 'passed'],
      ['mkdir -p ignored && echo hi > ignored/x.txt', 'passed'],
      ['grep -n nothing-here a.js', 'failed'],
      ['git add -A && git -c user.name=t -c user.email=t@example.com commit -qm change', 'passed'],
      ['echo z > new.js && node -e "process.exit(1)"', 'failed'],
      ['sleep 1 && node -e "process.exit(1)"', 'background'],
    ],
  );
  assert.equal(new Set(commands.map(({ toolUseId }) => toolUseId)).size, commands.length);
  assert.deepEqual(skills, []);
});

test("an error result's content may be a list of text blocks", () => {
  assert.deepEqual(exits(bash('a'), errored('a', [{ type: 'text', text: 'Exit code 2\nboom' }])), ['failed']);
});

const UNCERTAIN: [string, object[]][] = [
  ['a command the guard denied', [errored('a', 'PreToolUse:Bash hook error: temper guard: no')]],
  ['a command that timed out', [errored('a', 'Exit code 143\nCommand timed out after 10m 0s')]],
  ['a command that was killed', [errored('a', 'Exit code 137')]],
  ['a command that was told to stop', [errored('a', 'Exit code 143\nstopping')]],
  ['a call with no result', []],
  ['an interrupted command', [succeeded('a', { interrupted: true })]],
  ['a result that says nothing of how the command ran', [result('a', 'ok')]],
  [
    'an exit code read in words only, as older Claude Code wrote it',
    [succeeded('a', { returnCodeInterpretation: 'No matches found' })],
  ],
];
for (const [what, results] of UNCERTAIN) {
  test(`${what} has no result`, () => {
    assert.deepEqual(exits(bash('a'), ...results), ['no-result']);
  });
}

test('only Bash calls are commands', () => {
  assert.deepEqual(exits(use('a', 'Read', { command: 'ls' }), succeeded('a')), []);
});

test("lines that only repeat a request's messages are not read", () => {
  assert.deepEqual(exits({ ...bash('a'), type: 'api-request-blob' }), []);
});

test('a skill counts only when its call succeeded', () => {
  const loaded = use('a', 'Skill', { skill: 'superpowers:test-driven-development' });
  const failed = use('b', 'Skill', { skill: 'no-such-skill' });
  const unanswered = use('c', 'Skill', { skill: 'never-answered' });
  const { skills } = read(
    text(
      loaded,
      result('a', 'Launching skill', { success: true }),
      failed,
      errored('b', '<tool_use_error>Unknown skill: no-such-skill</tool_use_error>'),
      unanswered,
    ),
  );
  assert.deepEqual(skills, ['superpowers:test-driven-development']);
});

test("a helper agent's commands are included, its skills are not", () => {
  const helper = text(
    bash('h', 'pnpm lint'),
    succeeded('h'),
    use('s', 'Skill', { skill: 'gates' }),
    result('s', 'Launching skill', { success: true }),
  );
  const { commands, skills } = read(text(bash('a'), succeeded('a')), [helper]);
  assert.deepEqual(
    commands.map(({ command }) => command),
    ['pnpm test', 'pnpm lint'],
  );
  assert.deepEqual(skills, []);
});

test("a call that a helper's log replays from the session counts once", () => {
  const session = text(bash('a'), succeeded('a'));
  const replay = text(bash('a'), result('a', 'replayed'));
  assert.deepEqual(read(session, [replay]).commands, [{ toolUseId: 'a', command: 'pnpm test', exit: 'passed' }]);
});

test('a cut-off last line is skipped', () => {
  const cut = `${text(bash('a'))}${JSON.stringify(succeeded('a')).slice(0, 40)}`;
  assert.deepEqual(read(cut).commands, [{ toolUseId: 'a', command: 'pnpm test', exit: 'no-result' }]);
});

test("a session's log with no readable line is unreadable", () => {
  for (const session of ['', 'not JSON\n[1]\nnull\n']) {
    assert.deepEqual(readLoggedCommands({ session, helpers: [] }), {
      unreadable: "the session's log has no readable line",
    });
  }
});

test("a helper's log with lines but none readable makes the whole log unreadable", () => {
  assert.deepEqual(readLoggedCommands({ session: text(bash('a')), helpers: ['not JSON\n'] }), {
    unreadable: "a helper agent's log has no readable line",
  });
});

test("a helper's empty log holds nothing", () => {
  assert.equal(read(text(bash('a')), ['']).commands.length, 1);
});
