import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rulesBlock } from '../lib/team/core/rules.ts';
import { RULES_MARKER, startMessage } from '../lib/team/core/start-message.ts';
import {
  ROLES,
  type HandoffFacts,
  type Invocation,
  type Note,
  type NoteFile,
  type NoteHeader,
  type Restart,
  type Role,
} from '../lib/team/core/types.ts';

type Changes = Partial<Pick<HandoffFacts, 'cardType'>> & (NoteFile | Record<never, never>);

const RANGE = '9b2e0d1..4f1c2ab';

function invocation(role: Role, changes: Changes = {}): Invocation {
  return {
    ...(role === 'reviewer' ? { role, reviewRange: RANGE } : { role, reviewRange: null }),
    ticket: 'KAN-12',
    slug: 'export-csv',
    task: 2,
    round: 1,
    sessionId: 's7',
    base: 'main',
    cardType: 'story',
    note: null,
    restarts: [],
    notePath: null,
    gates: ['pnpm typecheck', 'pnpm test'],
    ...changes,
  };
}

function noteFile(note: Note | null, restarts: readonly Restart[] = []): NoteFile {
  return { note, restarts, notePath: '.scratch/export-csv/note.md' };
}

const toInvestigator: NoteHeader = {
  from: 'watcher',
  to: 'investigator',
  about: { role: null, task: 'card', round: 1 },
};
const rootCauseNote: Note = { ...toInvestigator, reason: 'root-cause' };
const investigateNote: Note = { ...toInvestigator, reason: 'investigate', problem: 'x' };

const reviewNote: Note = {
  from: 'reviewer',
  to: 'reviewer',
  about: { role: 'engineer', task: 2, round: 2 },
  reason: 'review-blocking',
  task: 2,
  round: 1,
  findings: [
    { id: 'R1', severity: 'blocking', location: 'lib/export/csv.ts:12', text: 'a comma splits a field' },
    { id: 'R2', severity: 'minor', location: null, text: 'the test name is vague' },
  ],
};

const retry: Restart = {
  from: 'watcher',
  to: 'reviewer',
  about: { role: 'reviewer', task: 2, round: 2 },
  reason: 'retry',
  attempt: 2,
  why: 'the session crashed',
  savedCommit: null,
};

test('the rules name the handoff path from the slug and the handoff name', () => {
  assert.match(rulesBlock(invocation('engineer')), /`\.scratch\/export-csv\/handoffs\/2\.engineer\.r1\.s7\.md`/);
});

test('the rules say who the session is and where the card lands', () => {
  const block = rulesBlock(invocation('engineer'));
  assert.match(block, /You are the Engineer on card KAN-12, task 2, round 1/);
  assert.match(block, /`main`/);
});

for (const role of ROLES) {
  test(`${role}: the rules print the three lines its handoff starts with, done or stuck`, () => {
    const lines = `\nfrom: ${role}\nto: watcher\nabout: task 2, round 1\n`;
    assert.equal(rulesBlock(invocation(role)).split(lines).length - 1, 2);
  });
}

test('a session that cannot finish is told the three lines to start with', () => {
  assert.match(
    rulesBlock(invocation('engineer')),
    /When you cannot finish, the handoff starts with these three lines:\n/,
  );
});

test('a session that answers is told to write to the asker, about what the question is about, and to the watcher when stuck', () => {
  const question: Note = {
    from: 'engineer',
    to: 'architect',
    about: { role: null, task: 4, round: 3 },
    reason: 'question',
    questions: ['which port?'],
  };
  const block = rulesBlock(invocation('architect', noteFile(question)));
  assert.match(block, /^from: architect\nto: engineer\nabout: task 4, round 3$/m);
  assert.match(block, /^from: architect\nto: watcher\nabout: task 4, round 3$/m);
});

test("a spike's Researcher is told to write to the user", () => {
  const block = rulesBlock(invocation('researcher', { cardType: 'spike' }));
  assert.match(block, /^from: researcher\nto: user\nabout: task 2, round 1$/m);
});

test('a role is told the to line of each person it may ask, and of no one else', () => {
  assert.match(
    rulesBlock(invocation('reviewer')),
    /the one person you ask: `to: architect`, `to: tech-lead`, `to: researcher`\./,
  );
  assert.match(rulesBlock(invocation('researcher')), /the one person you ask: `to: user`\./);
});

test("the example is marked as another session's, so a role keeps its own first three lines", () => {
  const block = rulesBlock(invocation('engineer'));
  assert.match(block, /The example below is another session's, so keep your own first three lines\./);
});

test('each key is listed with its shape and whether it is required', () => {
  const block = rulesBlock(invocation('tech-writer'));
  assert.match(block, /- commit, optional: "commit: <sha>" or "commit:" then "- <sha>" lines/);
});

test('the Tech writer is told docs is paths or "none — <why>", and no other value', () => {
  const block = rulesBlock(invocation('tech-writer'));
  assert.match(block, /- docs, required: "docs: none — <why>" or "docs:" then "- <path>" lines/);
  assert.doesNotMatch(block, /"docs: <value>"/);
});

test('QA is told the shape of each criterion, the docs and the screenshots', () => {
  const block = rulesBlock(invocation('qa'));
  assert.match(block, /- criteria, required: "criteria:" then "- <id> pass\|fail — <what>" lines/);
  assert.match(block, /- docs, required: "docs: pass\|fail — <what>"/);
  assert.match(block, /- screenshots, required: "screenshots: none" or "screenshots:" then "- <file>" lines/);
  assert.match(
    block,
    /A failed criterion needs a screenshot whose file name starts with its id and a dash, such as `c2-`/,
  );
});

test('QA is told the level its note asks for', () => {
  const qaNote: Note = {
    from: 'watcher',
    to: 'qa',
    about: { role: null, task: 'card', round: 1 },
    reason: 'qa-level',
    level: 3,
  };
  const block = rulesBlock(invocation('qa', noteFile(qaNote)));
  assert.match(block, /Give "level: 3", the level the note asks for\./);
  assert.doesNotMatch(rulesBlock(invocation('qa')), /the level the note asks for/);
});

test('the Researcher is told the shape of a source, how many options, and where its notes go', () => {
  const block = rulesBlock(invocation('researcher', { cardType: 'spike' }));
  assert.match(block, /- sources, required: "sources:" then "- <https link> — "<quote>"" lines/);
  assert.match(block, /Give at least 2 options\./);
  assert.match(block, /Write the research notes at `\.scratch\/export-csv\/research\/<short-name>\.md`/);
});

test('the Architect and the Tech lead are told the file they write', () => {
  assert.match(rulesBlock(invocation('architect')), /Write the design at `\.scratch\/export-csv\/design\.md`/);
  assert.match(rulesBlock(invocation('tech-lead')), /Write the plan at `\.scratch\/export-csv\/plan\.md`/);
});

test('each role that reads the design or the plan is told where they are, and QA is not', () => {
  const design = /When the card has a design, it is at `\.scratch\/export-csv\/design\.md`\./;
  const plan = /The plan is at `\.scratch\/export-csv\/plan\.md`\./;
  for (const role of ['tech-lead', 'engineer', 'reviewer', 'check', 'tech-writer'] as const) {
    assert.match(rulesBlock(invocation(role)), design, role);
  }
  for (const role of ['engineer', 'reviewer', 'check'] as const) {
    assert.match(rulesBlock(invocation(role)), plan, role);
  }
  assert.match(
    rulesBlock(invocation('tech-lead')),
    /Research notes, if any, are in `\.scratch\/export-csv\/research\/`\./,
  );
  assert.doesNotMatch(rulesBlock(invocation('qa')), /design|plan\.md/);
});

test('a key with choices lists them', () => {
  assert.match(rulesBlock(invocation('reviewer')), /- verdict, required: "verdict: <value>", one of clean, blocking/);
});

test('a proof key asks for the command and its result, and whether the command must fail or pass', () => {
  const block = rulesBlock(invocation('engineer'));
  assert.match(block, /- red, required: "red:" then "- <command> — <result>" lines; each command must fail/);
  assert.match(block, /- tests, required: "tests:" then "- <command> — <result>" lines; each command must pass/);
});

test('a proof key that takes locations says so, and that the command may pass or fail', () => {
  const block = rulesBlock(invocation('investigator', noteFile(rootCauseNote)));
  assert.match(block, /- reproduce, required: "reproduce: <command> — <result>"; the command must fail/);
  assert.match(
    block,
    /- evidence, required: .*; each command may pass or fail; an item may be "<file>:<line> — <what>"/,
  );
});

test('the check is told its gates must pass unless its verdict is blocking', () => {
  assert.match(
    rulesBlock(invocation('check')),
    /- gates, required: "gates:" then "- <command> — <result>" lines; each command must pass, or may pass or fail when verdict is blocking/,
  );
});

test('a role with proof is told to run and write each command bare, since its exit code is the proof', () => {
  assert.match(
    rulesBlock(invocation('engineer')),
    /Run and write each proof command bare, with no backticks and no pipe\. Its exit code in the session log is the proof\./,
  );
  assert.doesNotMatch(rulesBlock(invocation('architect')), /bare/);
});

test('a chore engineer is not told about red', () => {
  assert.doesNotMatch(rulesBlock(invocation('engineer', { cardType: 'chore' })), /\bred\b/);
});

test('a role that writes findings gets their formats and its id prefix', () => {
  const block = rulesBlock(invocation('check'));
  assert.match(block, /"blocking: <id> <file:line> <what>" or "minor: <id> <what>"/);
  assert.match(block, /ids C1, C2 and on/);
  assert.match(block, /"findings: none"/);
  assert.doesNotMatch(block, /previous/);
});

test('a role that writes no findings is not told their format', () => {
  assert.doesNotMatch(rulesBlock(invocation('engineer')), /blocking/);
});

test('a fix round answers every finding in the note under previous', () => {
  const block = rulesBlock(invocation('reviewer', noteFile(reviewNote)));
  assert.match(block, /- previous, required: "previous:" then "- <item>" lines/);
  assert.match(
    block,
    /The note lists R1, R2: answer each one under previous, as "<id> fixed" or "<id> still — <what>"/,
  );
});

test('the rules give the stuck and question formats', () => {
  const block = rulesBlock(invocation('architect'));
  assert.match(block, /"command: <the command that failed>"/);
  assert.match(block, /"commit: <sha>"/);
  assert.match(block, /"stuck: <the raw error>"/);
  assert.match(block, /"question:" then "- <item>" lines/);
});

test('done comes after every key', () => {
  const block = rulesBlock(invocation('architect'));
  assert.ok(block.indexOf('`done`') > block.indexOf('- files, required'));
});

test('the rules name the skills to load, and none when the role has none', () => {
  assert.match(rulesBlock(invocation('engineer')), /`superpowers:test-driven-development`, `temper:stack-skills`/);
  assert.doesNotMatch(rulesBlock(invocation('qa')), /skills/i);
});

test('the rules give the note path and its first line', () => {
  const block = rulesBlock(invocation('reviewer', noteFile(reviewNote)));
  assert.match(block, /`\.scratch\/export-csv\/note\.md`/);
  assert.match(block, /Its first line is `Review blocking on task 2, round 1:`\./);
  assert.doesNotMatch(rulesBlock(invocation('reviewer')), /note/);
});

test('a restarted session is told the first line of its restart, and still answers the findings of its note', () => {
  const block = rulesBlock(invocation('reviewer', noteFile(reviewNote, [retry])));
  assert.match(block, /Its first line is `Retry:`\./);
  assert.match(block, /The note lists R1, R2: answer each one under previous/);
});

test('a restarted session with no job note is still sent to its note', () => {
  const block = rulesBlock(invocation('engineer', noteFile(null, [retry])));
  assert.match(
    block,
    /Read the note at `\.scratch\/export-csv\/note\.md` before anything else\. Its first line is `Retry:`\./,
  );
});

function examplesIn(block: string): number {
  return block.split('A finished handoff looks like this:').length - 1;
}

test('each session sees exactly one example, the one that best matches it', () => {
  const rootCause = rulesBlock(invocation('investigator', noteFile(rootCauseNote)));
  assert.match(rootCause, /^reproduce: /m);
  assert.doesNotMatch(rootCause, /^path: /m);
  const investigate = rulesBlock(invocation('investigator', noteFile(investigateNote)));
  assert.match(investigate, /^path: B$/m);
  const chore = rulesBlock(invocation('engineer', { cardType: 'chore' }));
  assert.doesNotMatch(chore, /^red:$/m);
  assert.match(chore, /^tests:$/m);
  const fixRound = rulesBlock(invocation('reviewer', noteFile(reviewNote)));
  assert.match(fixRound, /^previous:$/m);
  for (const block of [rootCause, investigate, chore, fixRound, rulesBlock(invocation('tech-writer'))]) {
    assert.equal(examplesIn(block), 1);
  }
});

test("a session that matches no example closely gets the role's first", () => {
  const block = rulesBlock(invocation('qa', { cardType: 'bug' }));
  assert.equal(examplesIn(block), 1);
  assert.match(block, /^level: 2$/m);
});

test('the Architect is given the design file line that code reads', () => {
  assert.match(rulesBlock(invocation('architect')), /"<path> — new\|change — <job>"/);
});

test('the Tech lead is given the plan lines that code reads', () => {
  const block = rulesBlock(invocation('tech-lead'));
  for (const line of [
    '### Task N: <name>',
    '- Model: Haiku|Sonnet|Opus — <reason>',
    '- Files: <path>, <path>',
    '- Criteria: C1, C2',
  ]) {
    assert.ok(block.includes(line), line);
  }
  assert.doesNotMatch(rulesBlock(invocation('engineer')), /### Task N/);
});

test('the Reviewer is given the range its diff is checked against', () => {
  assert.match(rulesBlock(invocation('reviewer')), /`9b2e0d1\.\.4f1c2ab`/);
});

test('the Check is given the gate commands its proof is checked against', () => {
  assert.match(rulesBlock(invocation('check')), /`pnpm typecheck`, `pnpm test`/);
  assert.doesNotMatch(rulesBlock(invocation('engineer')), /pnpm typecheck/);
});

test('an optional findings key may be left out', () => {
  assert.match(rulesBlock(invocation('tech-writer')), /"findings: none", or leave it out/);
  assert.doesNotMatch(rulesBlock(invocation('check')), /leave it out/);
});

test('the start message is the shared text, a blank line, then the role text with the rules in place of the marker', () => {
  const run = invocation('architect');
  const message = startMessage({ shared: 'Shared rules.\n', role: `Your job.\n${RULES_MARKER}\nMore.\n` }, run);
  assert.equal(message, `Shared rules.\n\nYour job.\n${rulesBlock(run)}\nMore.\n`);
});

test('a role text with no marker is a programming error', () => {
  assert.throws(() => startMessage({ shared: 'Shared.', role: 'Your job.' }, invocation('qa')), {
    message: 'the qa template has no rules marker',
  });
});

test('the rules say the handoff holds only its keys, and anything else goes in the summary line', () => {
  for (const role of ['check', 'architect'] as const) {
    assert.match(
      rulesBlock(invocation(role)),
      /After its first three lines, the handoff holds only these keys and their `- ` items, nothing else\. Say anything else in your summary line\./,
      role,
    );
  }
});

test('the check lists every gate under gates once, a failing one too, explained by a finding', () => {
  assert.match(
    rulesBlock(invocation('check')),
    /The gates are `pnpm typecheck`, `pnpm test`\. Run each once and list every one under gates, once, even a failing one: a failing gate stays in gates, and a finding explains it\./,
  );
});

function questionTo(role: 'architect' | 'tech-lead'): Note {
  return {
    from: 'engineer',
    to: role,
    about: { role: null, task: 2, round: 1 },
    reason: 'question',
    questions: ['Its own file?'],
  };
}

function decisionFor(role: 'architect' | 'tech-lead'): Note {
  return {
    from: 'watcher',
    to: role,
    about: { role: 'engineer', task: 2, round: 3 },
    reason: 'decision-needed',
    why: 'the same finding is still open after 2 rounds',
    findings: [],
  };
}

const quietNote: Note = {
  ...toInvestigator,
  reason: 'quiet-session',
  quietMinutes: 15,
  runningNow: null,
  log: 'a.jsonl',
  lastLook: null,
};

for (const [what, role, note, shown] of [
  ['an Architect asked a question', 'architect', questionTo('architect'), /^to: engineer\n[^`]*^answer: /m],
  ['an Architect who decides', 'architect', decisionFor('architect'), /^about: engineer, task 2, round 3\nanswer: /m],
  ['a Tech lead asked a question', 'tech-lead', questionTo('tech-lead'), /^to: engineer\n[^`]*^answer: /m],
  ['a Tech lead who decides', 'tech-lead', decisionFor('tech-lead'), /^to: watcher\n[^`]*^answer: /m],
  ['an Investigator who looks', 'investigator', quietNote, /^look: working\nprogress: no\ncause: /m],
] satisfies [string, Role, Note, RegExp][]) {
  test(`${what} is shown the example written for its note`, () => {
    const block = rulesBlock(invocation(role, noteFile(note)));
    assert.match(block.slice(block.indexOf('A finished handoff looks like this:')), shown);
  });
}

test('a key needed only with some values of another key says so', () => {
  assert.match(
    rulesBlock(invocation('check')),
    /- ask, required when verdict is blocking and left out otherwise: "ask: <value>", one of architect, tech-lead\n/,
  );
  assert.match(
    rulesBlock(invocation('investigator', noteFile(investigateNote))),
    /- ask, required when path is C and left out otherwise: /,
  );
  assert.match(
    rulesBlock(invocation('investigator', noteFile(quietNote))),
    /- progress, required when look is working and left out otherwise: "progress: <value>", one of yes, no\n/,
  );
  const techLead = rulesBlock(invocation('tech-lead'));
  assert.match(techLead, /- plan, required when points is 1, 2, 3 or 5 and left out otherwise: /);
  assert.match(techLead, /- tasks, required when points is 1, 2, 3 or 5 and left out otherwise: /);
  assert.match(techLead, /- split, required when points is 8 or 13 and left out otherwise: /);
});

test('the Tech lead is told what a split holds', () => {
  assert.match(
    rulesBlock(invocation('tech-lead')),
    /A split has at least 2 pieces, each of 1, 2, 3 or 5 points, with each unfinished criterion in exactly one piece\./,
  );
});

test('an Architect and a Tech lead are told what to leave out when they only answer, and only when asked', () => {
  const architect =
    /When you only answer, give answer alone\. When the design changes too, give design and files as well\./;
  const techLead =
    /When you only answer, give answer alone\. When the plan changes too, give points and the keys that go with it as well\./;
  assert.match(rulesBlock(invocation('architect', noteFile(questionTo('architect')))), architect);
  assert.match(rulesBlock(invocation('tech-lead', noteFile(decisionFor('tech-lead')))), techLead);
  assert.doesNotMatch(rulesBlock(invocation('architect')), /only answer/);
  assert.doesNotMatch(rulesBlock(invocation('tech-lead')), /only answer/);
});

test('the Architect and the Tech lead are told their counts are whole numbers', () => {
  assert.match(rulesBlock(invocation('architect')), /- files, required: "files: <a whole number above 0>"/);
  assert.match(rulesBlock(invocation('tech-lead')), /- tasks, required when .*: "tasks: <a whole number above 0>"/);
});

test('each role with a verdict, and no other, is told which findings go with it', () => {
  const rule = /A blocking verdict needs at least one blocking finding, and a clean verdict has none\./;
  for (const role of ROLES) {
    const block = rulesBlock(invocation(role));
    if (role === 'reviewer' || role === 'check') assert.match(block, rule, role);
    else assert.doesNotMatch(block, rule, role);
  }
});
