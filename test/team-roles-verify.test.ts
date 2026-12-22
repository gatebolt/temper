import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { ownQaNote } from '../lib/team/core/decisions/step-notes.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import type { Note, NoteHeader } from '../lib/team/core/types.ts';
import { assertRefused, facts, read, type Read } from './helpers/card-handoff.ts';

test('the verifying roles load their skills', () => {
  assert.deepEqual(ROLE_SPECS.qa.skills, []);
  assert.deepEqual(ROLE_SPECS.check.skills, ['temper:check']);
  assert.deepEqual(ROLE_SPECS.investigator.skills, ['superpowers:systematic-debugging']);
});

type Qa = { level?: string; result?: string; criteria?: string[]; docs?: string; screenshots?: string[] | string };

function qaLines({
  level = '1',
  result = 'pass',
  criteria = ['C1 pass — ok', 'C2 pass — ok'],
  docs = 'pass — matches',
  screenshots = 'none',
}: Qa): string[] {
  const shots =
    typeof screenshots === 'string'
      ? [`screenshots: ${screenshots}`]
      : ['screenshots:', ...screenshots.map((path) => `- ${path}`)];
  return [
    `level: ${level}`,
    `result: ${result}`,
    'criteria:',
    ...criteria.map((line) => `- ${line}`),
    `docs: ${docs}`,
    ...shots,
  ];
}

function qa(changes: Qa, note: Note | null = null): Read {
  return read('qa', qaLines(changes), { note });
}

const C2_FAILED = ['C1 pass — ok', 'C2 fail — empty file'];

for (const fileName of ['C2-empty.png', 'c2-empty.png']) {
  test(`QA: the id in the screenshot name ${fileName} matches whatever its case`, () => {
    const result = qa({ result: 'fail', criteria: C2_FAILED, screenshots: [`.scratch/x/qa/${fileName}`] });
    assert.equal('kind' in result, true);
  });
}

test('QA: failed docs make the result fail with no screenshot', () => {
  assert.equal('kind' in qa({ result: 'fail', docs: 'fail — the flag is not there' }), true);
});

for (const [what, changes, reason] of [
  ['a missing criterion', { criteria: ['C1 pass — ok'] }, 'criteria: C2 has no line'],
  [
    'an extra criterion',
    { criteria: ['C1 pass — ok', 'C2 pass — ok', 'C3 pass — ok'] },
    "criteria: C3 is not one of the card's criteria, C1, C2",
  ],
  [
    'a criterion listed twice',
    { criteria: ['C1 pass — ok', 'C1 pass — ok', 'C2 pass — ok'] },
    'criteria: C1 has two lines',
  ],
  [
    'a criterion line with a hyphen',
    { criteria: ['C1 pass - ok', 'C2 pass — ok'] },
    'criteria: expected "criteria:" then "- <id> pass|fail — <what>" lines: C1 pass - ok',
  ],
  ['docs with no reason', { docs: 'pass' }, 'docs: expected "docs: pass|fail — <what>": pass'],
  [
    'result pass with a failed criterion',
    { criteria: C2_FAILED, screenshots: ['c2-empty.png'] },
    'result: pass, but C2 failed',
  ],
  ['result pass with failed docs', { docs: 'fail — stale' }, 'result: pass, but the docs failed'],
  ['result fail with nothing failed', { result: 'fail' }, 'result: fail, but no criterion and no docs failed'],
  [
    'a screenshots value other than none',
    { screenshots: 'shot.png' },
    'screenshots: expected "screenshots: none" or "screenshots:" then "- <file>" lines: shot.png',
  ],
  [
    'a failed criterion with no screenshot',
    { result: 'fail', criteria: C2_FAILED },
    'screenshots: C2 failed and no file name starts c2-',
  ],
  [
    "a failed criterion with another's screenshot",
    { result: 'fail', criteria: C2_FAILED, screenshots: ['c2-x/c1-empty.png'] },
    'screenshots: C2 failed and no file name starts c2-',
  ],
] satisfies [string, Qa, string][]) {
  test(`QA: ${what} is refused`, () => {
    assertRefused(qa(changes), 'qa', reason);
  });
}

const toQa: NoteHeader = { from: 'watcher', to: 'qa', about: { role: null, task: 'card', round: 1 } };

for (const note of [
  { ...toQa, reason: 'qa-level', level: 1 },
  { ...toQa, reason: 'qa-failed', level: 1, failures: ['C1'] },
] satisfies Note[]) {
  test(`QA: a level other than the ${note.reason} note's is refused`, () => {
    assertRefused(qa({ level: '2' }, note), 'qa', 'level must be 1, as the note asked');
  });
}

test('QA: with no note level, any level is accepted', () => {
  assert.equal('kind' in qa({ level: '3' }, { ...toQa, reason: 'question', questions: ['which port?'] }), true);
});

const GATES = facts.gates.map((gate) => `${gate} — clean`);

const ASK_BY_VERDICT: Record<string, string[]> = { clean: [], blocking: ['ask: architect'] };

function check(gates: readonly string[], verdict = 'clean', findings = ['findings: none']): Read {
  return read('check', [
    `verdict: ${verdict}`,
    ...ASK_BY_VERDICT[verdict],
    'gates:',
    ...gates.map((gate) => `- ${gate}`),
    ...findings,
  ]);
}

test('Check: the gates become commands that must pass, in any order', () => {
  const result = check([...GATES].reverse());
  assert.deepEqual('proof' in result && result.proof.map(({ command, mustExit }) => [command, mustExit]), [
    ['pnpm test', 'pass'],
    ['pnpm lint', 'pass'],
    ['pnpm typecheck', 'pass'],
  ]);
});

test('Check: with a blocking verdict, a gate may exit either way, since a red gate is reported', () => {
  const result = check(GATES, 'blocking', ['findings:', '- blocking: C1 lib/csv.ts:3 pnpm lint fails']);
  assert.deepEqual('proof' in result && result.proof.map(({ mustExit }) => mustExit), ['any', 'any', 'any']);
});

for (const [what, gates, reason] of [
  ['a gate missing', GATES.slice(1), 'gates: pnpm typecheck is missing: give every gate once'],
  ['a gate listed twice', [...GATES, GATES[1]], 'gates: pnpm lint is extra: give only the gates, each once'],
  [
    'a command that is no gate',
    [...GATES, 'pnpm e2e — clean'],
    'gates: pnpm e2e is extra: give only the gates, each once',
  ],
] as const) {
  test(`Check: ${what} is refused`, () => {
    assertRefused(check(gates), 'check', reason);
  });
}

test('Check: clean with a blocking finding is refused', () => {
  const result = check(GATES, 'clean', ['findings:', '- blocking: C1 lib/csv.ts:3 wrong']);
  assertRefused(result, 'check', 'verdict: clean has no blocking findings, but C1 is blocking');
});

test('Check: blocking with no blocking finding is refused', () => {
  assertRefused(check(GATES, 'blocking'), 'check', 'verdict: blocking needs at least one blocking finding');
});

test('Check: the agreed blocking handoff is read', () => {
  const text = [
    'from: check',
    'to: watcher',
    'about: the whole card, round 2',
    'summary: The gates pass, but two files own the expiry rule.',
    'verdict: blocking',
    'ask: architect',
    'gates:',
    '- pnpm test — 42 pass',
    'findings:',
    '- blocking: C1 src/token.ts:4 two files both own the expiry rule',
    'done',
  ].join('\n');
  const result = readHandoff('card.check.r2.s1.md', text, { ...facts, gates: ['pnpm test'] });
  assert.equal('fields' in result && result.fields.ask, 'architect');
});

for (const [what, lines, reason] of [
  [
    'blocking with no ask',
    ['verdict: blocking'],
    'ask is missing, expected "ask: <value>", one of architect, tech-lead, when verdict is blocking',
  ],
  ['clean with an ask', ['verdict: clean', 'ask: architect'], 'ask is given only when verdict is blocking'],
  ['an ask of the user', ['verdict: blocking', 'ask: user'], 'ask: user is not one of architect, tech-lead'],
] satisfies [string, string[], string][]) {
  test(`Check: ${what} is refused`, () => {
    const gates = GATES.map((gate) => `- ${gate}`);
    assertRefused(read('check', [...lines, 'gates:', ...gates, 'findings: none']), 'check', reason);
  });
}

test('the example QA is shown gives the level that a card asks of it', () => {
  const note = ownQaNote(undefined)(1);
  assert.ok(note?.reason === 'qa-level');
  for (const { text } of ROLE_SPECS.qa.examples) assert.match(text, new RegExp(`^level: ${note.level}$`, 'm'));
});
