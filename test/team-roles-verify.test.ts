import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { showsOwnResult } from '../lib/team/core/own-result.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import type { HandoffFacts, Note, Role } from '../lib/team/core/types.ts';
import { startLines } from './helpers/handoff-text.ts';

const facts: HandoffFacts = { ...STORY_FACTS, designFiles: null, changedFiles: [], committedFiles: [] };

type Read = ReturnType<typeof readHandoff>;

function read(role: Role, lines: readonly string[], changes: Partial<HandoffFacts> = {}): Read {
  const text = [...startLines(role), ...lines, 'done'].join('\n');
  return readHandoff(`card.${role}.r1.s1.md`, text, { ...facts, ...changes });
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

const header = { from: 'watcher', to: 'qa', about: { role: null, task: 'card', round: 1 } } as const;

function qa(changes: Qa, note: Note | null = null): Read {
  return read('qa', qaLines(changes), { note });
}

const SHOTS = '.scratch/export-csv/qa/';
const C2_FAILED = ['C1 pass — ok', 'C2 fail — empty file'];

for (const fileName of ['C2-empty.png', 'c2-empty.png']) {
  test(`QA: the id in the screenshot name ${fileName} matches whatever its case`, () => {
    const result = qa({ result: 'fail', criteria: C2_FAILED, screenshots: [`${SHOTS}${fileName}`] });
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
    "criteria: C3 is not one of the card's criteria",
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
    { result: 'fail', criteria: C2_FAILED, screenshots: [`${SHOTS}c2-x/c1-empty.png`] },
    'screenshots: C2 failed and no file name starts c2-',
  ],
  ...['/tmp/c2-empty.png', 'c2-empty.png', `${SHOTS}../design/c2-empty.png`, '.scratch/other-card/qa/c2-empty.png'].map(
    (elsewhere): [string, Qa, string] => [
      `a screenshot at ${elsewhere}`,
      { result: 'fail', criteria: C2_FAILED, screenshots: [`${SHOTS}c2-first.png`, elsewhere] },
      `screenshots: ${elsewhere} is not in ${SHOTS}: save every screenshot there, and name it by its path from the top of the worktree`,
    ],
  ),
] satisfies [string, Qa, string][]) {
  test(`QA: ${what} is refused`, () => {
    assertRefused(qa(changes), 'qa', reason);
  });
}

for (const note of [
  { ...header, reason: 'qa-level', level: 1 },
  { ...header, reason: 'qa-failed', level: 1, failures: ['C1'], findings: [] },
] satisfies Note[]) {
  test(`QA: a level other than the ${note.reason} note's is refused`, () => {
    assertRefused(qa({ level: '2' }, note), 'qa', 'level must be 1, as the note asked');
  });
}

test('QA: with no note level, any level is accepted', () => {
  assert.equal('kind' in qa({ level: '3' }, { ...header, reason: 'root-cause' }), true);
});

const GATES = facts.gates.map((gate) => `${gate} — clean`);

const CLEAN = ['verdict: clean'];
const BLOCKING = ['verdict: blocking', 'ask: architect'];
const A_BLOCKING_FINDING = ['findings:', '- blocking: K1 lib/csv.ts:3 pnpm lint fails'];

function check(
  gates: readonly string[],
  verdict = CLEAN,
  findings = ['findings: none'],
  changes: Partial<HandoffFacts> = {},
): Read {
  return read('check', [...verdict, 'gates:', ...gates.map((gate) => `- ${gate}`), ...findings], changes);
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
  const result = check(GATES, BLOCKING, A_BLOCKING_FINDING);
  assert.deepEqual('proof' in result && result.proof.map(({ mustExit }) => mustExit), ['any', 'any', 'any']);
});

test('Check: a gate run from the worktree with 2>&1 counts, written as the gate alone', () => {
  const result = check(GATES);
  assert.ok('proof' in result, JSON.stringify(result));
  for (const { command } of result.proof) {
    assert.ok(showsOwnResult(command, { command: `cd /w && ${command} 2>&1`, folder: '/w/a' }, '/w'), command);
  }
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

test('Check: in a repo without gates the report has no gates list, and is accepted', () => {
  const result = read('check', [...CLEAN, 'findings: none'], { gates: [] });
  assert.ok('kind' in result && result.kind === 'done', JSON.stringify(result));
  assert.deepEqual(result.proof, []);
});

test('Check: in a repo without gates a gate it lists anyway is refused', () => {
  const result = read('check', [...CLEAN, 'gates:', `- ${GATES[0]}`, 'findings: none'], { gates: [] });
  assertRefused(result, 'check', 'unknown key gates; the keys are verdict, ask, findings');
});

test('Check: its findings are numbered K, as the criteria are numbered C', () => {
  const result = check(GATES, CLEAN, ['findings:', '- minor: C1 the button has no hover text']);
  assertRefused(result, 'check', 'findings: finding ids here are K<n>: C1');
});

test('Check: clean with a blocking finding is refused', () => {
  const result = check(GATES, CLEAN, A_BLOCKING_FINDING);
  assertRefused(result, 'check', 'verdict: clean has no blocking findings, but K1 is blocking');
});

test('Check: blocking with no blocking finding is refused', () => {
  assertRefused(check(GATES, BLOCKING), 'check', 'verdict: blocking needs at least one blocking finding');
});

for (const who of ['architect', 'tech-lead']) {
  test(`Check: a blocking verdict names the ${who} to decide`, () => {
    const result = check(GATES, ['verdict: blocking', `ask: ${who}`], A_BLOCKING_FINDING);
    assert.equal('fields' in result && result.fields.ask, who);
  });
}

for (const [what, verdict, reason] of [
  [
    'a blocking verdict that names nobody to decide',
    ['verdict: blocking'],
    'ask is missing, expected "ask: <value>", one of architect|tech-lead, when verdict is blocking',
  ],
  [
    'a clean verdict that names who decides',
    [...CLEAN, 'ask: architect'],
    'ask is given only when verdict is blocking',
  ],
  ['the user named to decide', ['verdict: blocking', 'ask: user'], 'ask: user is not one of architect|tech-lead'],
] satisfies [string, string[], string][]) {
  test(`Check: ${what} is refused`, () => {
    assertRefused(check(GATES, verdict, A_BLOCKING_FINDING), 'check', reason);
  });
}

test('Check: on a docs-only Chore a blocking verdict names nobody to decide', () => {
  const docsOnly: Partial<HandoffFacts> = { cardType: 'chore', docsOnly: true };
  const named = check(GATES, BLOCKING, A_BLOCKING_FINDING, docsOnly);
  assertRefused(named, 'check', 'unknown key ask; the keys are verdict, gates, findings');
  const blocked = check(GATES, ['verdict: blocking'], A_BLOCKING_FINDING, docsOnly);
  assert.equal('fields' in blocked && blocked.fields.verdict, 'blocking');
});

const investigatorHeader = { ...header, to: 'investigator' } as const;
const ROOT_CAUSE: Note = { ...investigatorHeader, reason: 'root-cause' };
const INVESTIGATE: Note = { ...investigatorHeader, reason: 'investigate', problem: 'the watcher stops' };
const EVIDENCE = ['evidence:', '- lib/csv.ts:3 — the comma is written raw', '- git log -1 -- lib/csv.ts – one commit'];
const ROOT_CAUSE_LINES = [
  'cause: fields are not quoted',
  'reproduce: node --test test/csv.test.ts — 1 fail',
  ...EVIDENCE,
  'structure: no',
];
const INVESTIGATE_LINES = ['path: B', 'affects: every card', 'cause: the token expires', ...EVIDENCE];

function investigator(lines: readonly string[], note: Note): Read {
  return read('investigator', lines, { note });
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

test('Investigator: an evidence command that hides its result is refused, naming both shapes', () => {
  const reason =
    'evidence: a proof command must show its own result, so it is written with no backtick, pipe, ;, ||, &, !, $(, <(, >( or line break, even inside quotes (&& is allowed): git log | head (or <file>:<line> — <what>)';
  assertRefused(evidence('git log | head — one commit'), 'investigator', reason);
});

const HIDES_RESULT =
  'a proof command must show its own result, so it is written with no backtick, pipe, ;, ||, &, !, $(, <(, >( or line break, even inside quotes (&& is allowed)';
const BAD_REPRODUCE = String.raw`node -e "const r=require('node:child_process').spawnSync('npx',['greet','\u200b'],{encoding:'utf8'});require('node:assert/strict').equal(r.status,1)"`;
const BAD_EVIDENCE = String.raw`node --input-type=module -e "import assert from 'node:assert/strict'; assert.equal('\u200b'.trim(), '')"`;
const GOOD_REPRODUCE = String.raw`node -e "require('node:assert/strict').equal(require('node:child_process').spawnSync('npx',['greet','\u200b']).status,1)"`;

function rootCause(reproduce: string, evidenceItems: readonly string[]): Read {
  const items = evidenceItems.map((item) => `- ${item}`);
  const lines = ['cause: trim() keeps it', `reproduce: ${reproduce} — 0 !== 1`, 'evidence:', ...items, 'structure: no'];
  return investigator(lines, ROOT_CAUSE);
}

test('Investigator: one refusal names every bad proof item with its key, and says a shared rule once', () => {
  const inBoth = rootCause(BAD_REPRODUCE, ['src/cli.ts:19 — the only cleaning step', `${BAD_EVIDENCE} — fails`]);
  assertRefused(
    inBoth,
    'investigator',
    `reproduce: ${HIDES_RESULT}: ${BAD_REPRODUCE} — and evidence: the same is wrong with ${BAD_EVIDENCE} (or <file>:<line> — <what>)`,
  );
});

test('Investigator: bad proof items that break different rules are each refused with their own', () => {
  const read = rootCause(GOOD_REPRODUCE, ['src/cli.ts:19-20 — the check', `${BAD_EVIDENCE} — fails`]);
  assertRefused(
    read,
    'investigator',
    `evidence: a location is <file>:<line> — <what>: src/cli.ts:19-20 — the check — and evidence: ${HIDES_RESULT}: ${BAD_EVIDENCE} (or <file>:<line> — <what>)`,
  );
});

test('Investigator: a rule is said again when an item that breaks another one stands in between', () => {
  const read = rootCause(BAD_REPRODUCE, ['src/cli.ts:19-20 — the check', `${BAD_EVIDENCE} — fails`]);
  assertRefused(
    read,
    'investigator',
    `reproduce: ${HIDES_RESULT}: ${BAD_REPRODUCE} — and evidence: a location is <file>:<line> — <what>: src/cli.ts:19-20 — the check — and evidence: ${HIDES_RESULT}: ${BAD_EVIDENCE} (or <file>:<line> — <what>)`,
  );
});

test('Investigator: with one bad proof item, only that one is named', () => {
  assertRefused(
    rootCause(GOOD_REPRODUCE, [`${BAD_EVIDENCE} — fails`]),
    'investigator',
    `evidence: ${HIDES_RESULT}: ${BAD_EVIDENCE} (or <file>:<line> — <what>)`,
  );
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
    'unknown keys reproduce, structure; the keys are path, ask, affects, cause, evidence',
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

function investigate(path: string, ...ask: string[]): Read {
  return investigator([`path: ${path}`, ...ask, ...INVESTIGATE_LINES.slice(1)], INVESTIGATE);
}

test('Investigator: path C names who decides', () => {
  const result = investigate('C', 'ask: tech-lead');
  assert.equal('fields' in result && result.fields.ask, 'tech-lead');
});

test('Investigator: path C that names nobody to decide is refused', () => {
  const reason = 'ask is missing, expected "ask: <value>", one of architect|tech-lead, when path is C';
  assertRefused(investigate('C'), 'investigator', reason);
});

for (const path of ['A', 'B']) {
  test(`Investigator: path ${path} that names who decides is refused`, () => {
    assertRefused(investigate(path, 'ask: architect'), 'investigator', 'ask is given only when path is C');
  });
}

const QUIET: Note = {
  ...investigatorHeader,
  about: { role: 'engineer', task: 2, round: 1 },
  reason: 'quiet-session',
  quietMinutes: 15,
  runningNow: 'node --test test/import.test.ts, for 14 minutes',
  log: '~/.claude/projects/x/3f2a.jsonl',
  worktree: '/w/.claude/worktrees/kan-1-export-csv',
  lastLook: null,
};
const PROOF_OF_LOOK = ['cause: the import test is slow', ...EVIDENCE];

function look(lines: readonly string[], about = 'engineer, task 2, round 1'): Read {
  const text = [...startLines('investigator', { about }), ...lines, 'done'].join('\n');
  return readHandoff('card.investigator.r1.s1.md', text, { ...facts, note: QUIET });
}

for (const [what, lines] of [
  ['working with progress', ['look: working', 'progress: yes']],
  ['working with no progress', ['look: working', 'progress: no']],
  ['stuck', ['look: stuck']],
] satisfies [string, string[]][]) {
  test(`Investigator: a quiet session found ${what} is read`, () => {
    const result = look([...lines, ...PROOF_OF_LOOK]);
    assert.equal('kind' in result && result.kind, 'done');
  });
}

for (const [what, lines, reason] of [
  [
    'working that does not say whether there is progress',
    ['look: working', ...PROOF_OF_LOOK],
    'progress is missing, expected "progress: <value>", one of yes|no, when look is working',
  ],
  [
    'stuck that reports progress',
    ['look: stuck', 'progress: no', ...PROOF_OF_LOOK],
    'progress is given only when look is working',
  ],
  [
    'a look that is neither working nor stuck',
    ['look: idle', ...PROOF_OF_LOOK],
    'look: idle is not one of working|stuck',
  ],
  [
    'a look with no evidence',
    ['look: stuck', 'cause: the import test is slow'],
    'evidence is missing, expected "evidence:" then "- <item>" lines',
  ],
  [
    'a path for a quiet session',
    ['path: A', 'look: stuck', ...PROOF_OF_LOOK],
    'unknown key path; the keys are look, progress, cause, evidence',
  ],
] satisfies [string, string[], string][]) {
  test(`Investigator: ${what} is refused`, () => {
    assertRefused(look(lines), 'investigator', reason);
  });
}

test("Investigator: a look that is not about the note's work is refused", () => {
  const result = look(['look: stuck', ...PROOF_OF_LOOK], 'the whole card, round 1');
  assertRefused(result, 'investigator', 'about: expected "about: engineer, task 2, round 1"');
});

for (const [role, name, lines, note] of [
  ['investigator', 'Investigator', INVESTIGATE_LINES, INVESTIGATE],
  ['check', 'Check', [...CLEAN, 'gates:', ...GATES.map((gate) => `- ${gate}`), 'findings: none'], null],
  ['qa', 'QA', qaLines({}), null],
] as const) {
  test(`${name}: a commit of another file than its handoff is refused`, () => {
    assertRefused(
      read(role, lines, { note, committedFiles: ['lib/csv.ts'] }),
      role,
      `the ${name} commits nothing outside .scratch/: undo your changes to lib/csv.ts with a new commit, such as git revert <commit>, and never rewrite commits, as they may be on GitHub already`,
    );
  });
}
