import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import type { HandoffFacts, Note, NoteHeader } from '../lib/team/core/types.ts';
import { handoffText } from './helpers/handoff-text.ts';

const facts: HandoffFacts = { ...STORY_FACTS, designFiles: null, changedFiles: [] };

type Read = ReturnType<typeof readHandoff>;

function read(role: string, lines: readonly string[], changes: Partial<HandoffFacts> = {}): Read {
  return readHandoff(`card.${role}.r1.s1.md`, handoffText({ from: role }, lines), { ...facts, ...changes });
}

function assertRefused(result: Read, role: string, reason: string): void {
  assert.deepEqual(result, { refused: `${role} handoff: ${reason}` });
}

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

const toInvestigator: NoteHeader = {
  from: 'watcher',
  to: 'investigator',
  about: { role: null, task: 'card', round: 1 },
};
const ROOT_CAUSE: Note = { ...toInvestigator, reason: 'root-cause' };
const INVESTIGATE: Note = { ...toInvestigator, reason: 'investigate', problem: 'the watcher stops' };
const EVIDENCE = ['evidence:', '- lib/csv.ts:3 — the comma is written raw', '- git log -1 -- lib/csv.ts – one commit'];
const ROOT_CAUSE_LINES = [
  'cause: fields are not quoted',
  'reproduce: node --test test/csv.test.ts — 1 fail',
  ...EVIDENCE,
  'structure: no',
];
const INVESTIGATE_LINES = ['path: B', 'affects: every card', 'cause: the token expires', ...EVIDENCE];

function investigator(lines: readonly string[], note: Note, changedFiles: string[] = []): Read {
  return read('investigator', lines, { note, changedFiles });
}

test('Investigator: a root cause runs the reproduction and each command in the evidence', () => {
  const result = investigator(ROOT_CAUSE_LINES, ROOT_CAUSE);
  assert.deepEqual('proof' in result && result.proof, [
    { key: 'reproduce', command: 'node --test test/csv.test.ts', mustExit: 'fail' },
    { key: 'evidence', command: 'git log -1 -- lib/csv.ts', mustExit: 'any' },
  ]);
});

function evidence(item: string): Read {
  return investigator(['path: A', 'affects: this card', 'cause: x', 'evidence:', `- ${item}`], INVESTIGATE);
}

test('Investigator: evidence that is neither a location nor a command is refused', () => {
  const reason = 'evidence: a proof item is <command> — <result>: the comma is raw (or <file>:<line> — <what>)';
  assertRefused(evidence('the comma is raw'), 'investigator', reason);
});

for (const item of ['lib/a.ts:3-9 — x', 'lib/a.ts:3:4 — x', 'lib/a.ts:3 - x', 'lib/a.ts:3']) {
  test(`Investigator: the near-miss location "${item}" is refused, not run`, () => {
    assertRefused(evidence(item), 'investigator', `evidence: a location is <file>:<line> — <what>: ${item}`);
  });
}

test('Investigator: a bare path before the dash is read as a command', () => {
  const result = evidence('lib/a.ts — x');
  assert.deepEqual('proof' in result && result.proof, [{ key: 'evidence', command: 'lib/a.ts', mustExit: 'any' }]);
});

test('Investigator: root-cause keys are refused under an investigate note', () => {
  const result = investigator(ROOT_CAUSE_LINES, INVESTIGATE);
  assertRefused(
    result,
    'investigator',
    'unknown keys reproduce, structure; the keys are path, affects, ask, cause, evidence',
  );
});

test('Investigator: investigate keys are refused under a root-cause note', () => {
  const result = investigator(INVESTIGATE_LINES, ROOT_CAUSE);
  assertRefused(
    result,
    'investigator',
    'unknown keys path, affects; the keys are cause, reproduce, evidence, structure',
  );
});

test('Investigator: a commit is refused', () => {
  assertRefused(
    investigator(INVESTIGATE_LINES, INVESTIGATE, ['lib/csv.ts']),
    'investigator',
    'the investigator commits nothing',
  );
});

const aboutTheEngineer: NoteHeader = { ...toInvestigator, about: { role: 'engineer', task: 2, round: 1 } };
const STUCK_ENGINEER: Note = { ...aboutTheEngineer, reason: 'investigate', problem: 'the Engineer got stuck' };
const QUIET_ENGINEER: Note = {
  ...aboutTheEngineer,
  reason: 'quiet-session',
  quietMinutes: 15,
  runningNow: 'node --test test/import.test.ts, for 14 minutes',
  log: '~/.claude/projects/…/3f2a.jsonl',
  lastLook: null,
};

function aboutEngineer(note: Note, lines: readonly string[]): Read {
  const text = ['from: investigator', 'to: watcher', 'about: engineer, task 2, round 1', ...lines, 'done'].join('\n');
  return readHandoff('card.investigator.r1.s1.md', text, { ...facts, note });
}

test('Investigator: the agreed path C handoff is read', () => {
  const result = aboutEngineer(STUCK_ENGINEER, [
    'path: C',
    'affects: this card',
    'ask: tech-lead',
    'cause: tasks 2 and 3 both change the same function',
    'evidence:',
    '- src/token.ts:12 — both tasks edit this function',
  ]);
  assert.equal('fields' in result && result.fields.ask, 'tech-lead');
});

for (const [what, lines, reason] of [
  [
    'path C with no ask',
    ['path: C'],
    'ask is missing, expected "ask: <value>", one of architect, tech-lead, when path is C',
  ],
  ['path A with an ask', ['path: A', 'ask: tech-lead'], 'ask is given only when path is C'],
  ['path B with an ask', ['path: B', 'ask: tech-lead'], 'ask is given only when path is C'],
] satisfies [string, string[], string][]) {
  test(`Investigator: ${what} is refused`, () => {
    const result = aboutEngineer(STUCK_ENGINEER, [...lines, 'affects: this card', 'cause: x', ...EVIDENCE]);
    assertRefused(result, 'investigator', reason);
  });
}

for (const [what, look, lines] of [
  [
    'working and moving',
    { look: 'working', progress: 'yes' },
    [
      'look: working',
      'progress: yes',
      'cause: the tests are slow but moving, from 140 of 800 at the last look to 210 now',
      'evidence:',
      '- tail -n 5 /tmp/import-test.log — the last line is test 210 of 800',
      '- ps -o etime,pcpu -p 4121 — running for 31 minutes at 98% CPU',
    ],
  ],
  [
    'working but not moving',
    { look: 'working', progress: 'no' },
    [
      'look: working',
      'progress: no',
      'cause: still on test 140 of 800, the same as the last look',
      'evidence:',
      '- tail -n 5 /tmp/import-test.log — the last line is still test 140 of 800',
      '- ps -o etime,pcpu -p 4121 — running for 46 minutes at 0% CPU',
    ],
  ],
  [
    'cannot tell',
    { look: 'working', progress: 'no' },
    [
      'look: working',
      'progress: no',
      'cause: the process is alive, but nothing shows whether it is moving',
      'evidence:',
      '- ps -o etime,pcpu -p 4121 — running for 20 minutes at 3% CPU',
    ],
  ],
  [
    'stuck',
    { look: 'stuck', progress: undefined },
    [
      'look: stuck',
      'cause: the test is waiting for a database that never started',
      'evidence:',
      '- docker ps — no database container is running',
    ],
  ],
] satisfies [string, { look: string; progress: string | undefined }, string[]][]) {
  test(`Investigator: the agreed look that is ${what} is read`, () => {
    const result = aboutEngineer(QUIET_ENGINEER, lines);
    assert.ok('fields' in result, 'refused' in result ? result.refused : '');
    assert.deepEqual({ look: result.fields.look, progress: result.fields.progress }, look);
  });
}

for (const [what, lines, reason] of [
  ['no look', [], 'look is missing, expected "look: <value>", one of working, stuck'],
  ['another look', ['look: slow'], 'look: slow is not one of working, stuck'],
  [
    'working with no progress line',
    ['look: working'],
    'progress is missing, expected "progress: <value>", one of yes, no, when look is working',
  ],
  ['another progress', ['look: working', 'progress: maybe'], 'progress: maybe is not one of yes, no'],
  ['stuck with a progress line', ['look: stuck', 'progress: no'], 'progress is given only when look is working'],
  ['a path', ['look: stuck', 'path: B'], 'unknown key path; the keys are look, progress, cause, evidence'],
] satisfies [string, string[], string][]) {
  test(`Investigator: on a quiet session, ${what} is refused`, () => {
    assertRefused(aboutEngineer(QUIET_ENGINEER, [...lines, 'cause: x', ...EVIDENCE]), 'investigator', reason);
  });
}

const FIRST_REVIEW: Note = {
  from: 'reviewer',
  to: 'reviewer',
  about: { role: 'engineer', task: 1, round: 2 },
  reason: 'review-blocking',
  task: 1,
  round: 1,
  findings: [{ id: 'R1', severity: 'blocking', location: 'lib/export/rows.ts:8', text: 'the quoting is repeated' }],
};

test('Reviewer: a finding still open in a file the fix did not touch is read, since the range is the whole task', () => {
  const lines = [
    'diff: 9b2e0d1..7a3c9e2',
    'verdict: blocking',
    'previous:',
    '- R1 still — the quoting is repeated',
    'findings:',
    '- blocking: R1 lib/export/rows.ts:8 the quoting is repeated',
  ];
  const result = readHandoff(
    '1.reviewer.r2.s1.md',
    handoffText({ from: 'reviewer', about: 'task 1, round 2' }, lines),
    {
      ...facts,
      note: FIRST_REVIEW,
      reviewRange: '9b2e0d1..7a3c9e2',
      changedFiles: ['lib/export/csv.ts', 'lib/export/rows.ts'],
    },
  );
  assert.deepEqual('previous' in result && result.previous, [
    { id: 'R1', status: 'still', text: 'the quoting is repeated' },
  ]);
});

test('Reviewer: the second-round example has the range of the whole task', () => {
  const [firstRound, secondRound] = ROLE_SPECS.reviewer.examples;
  assert.equal(firstRound.facts.reviewRange, '9b2e0d1..4f1c2ab');
  assert.equal(secondRound.facts.reviewRange, '9b2e0d1..7a3c9e2');
});
