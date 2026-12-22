import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { handoffKeyRules, keyNames } from '../lib/team/core/done-handoff.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { handoffName } from '../lib/team/core/handoff-name.ts';
import { NOTE_PREFIXES } from '../lib/team/core/note.ts';
import { BARE_COMMAND, PROOF_ITEM_SHAPE, readProofItem } from '../lib/team/core/proof.ts';
import { proseProblems } from '../lib/team/core/prose.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { RULES_MARKER, startMessage } from '../lib/team/core/start-message.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import {
  ROLES,
  type HandoffFacts,
  type Invocation,
  type Note,
  type Role,
  type RoleContext,
  type RoleSpec,
} from '../lib/team/core/types.ts';
import { roleInput } from './helpers/role-input.ts';

const BRIEFS = new URL('../lib/team/briefs/', import.meta.url);
const SHARED = 'shared';

function brief(name: string): string {
  return readFileSync(new URL(`${name}.md`, BRIEFS), 'utf8');
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter((word) => word !== '' && word !== RULES_MARKER).length;
}

type Example = RoleSpec['examples'][number];

function invocationFor(role: Role, facts: HandoffFacts): Invocation {
  const { cardType, note, reviewRange, gates } = facts;
  const noteFile = note === null ? { note, notePath: null } : { note, notePath: '.scratch/export-csv/notes/1.md' };
  return {
    ...roleInput(role),
    ticket: 'KAN-12',
    slug: 'export-csv',
    task: 1,
    round: 1,
    sessionId: 's1',
    base: 'main',
    cardType,
    ...noteFile,
    reviewRange,
    gates,
  };
}

function messageFor(role: Role, facts: HandoffFacts): string {
  return startMessage({ shared: brief(SHARED), role: brief(role) }, invocationFor(role, facts));
}

const fixNote: Note = {
  reason: 'check-blocking',
  findings: [{ id: 'X1', severity: 'minor', location: null, text: 'a finding to answer' }],
};

function contextsOf(role: Role): HandoffFacts[] {
  const fromExamples = ROLE_SPECS[role].examples.map(({ facts }) => facts);
  const fixRound = ROLE_SPECS[role].findingPrefix === null ? [] : [{ ...STORY_FACTS, note: fixNote }];
  return [...fromExamples, ...fixRound];
}

function situationOf({ cardType, note }: HandoffFacts): string {
  return `${cardType} ${note?.reason ?? 'no note'}`;
}

function keyNamesOf(role: Role, context: RoleContext): string {
  return keyNames(handoffKeyRules(ROLE_SPECS[role], context));
}

function shownExamples(role: Role, message: string): Example[] {
  return ROLE_SPECS[role].examples.filter(({ text }) => message.includes(text.trimEnd()));
}

const PROOF_RULES = [BARE_COMMAND, PROOF_ITEM_SHAPE];
const ALWAYS_ALLOWED_KEYS = ['question', 'stuck', 'command', 'commit', 'done'];
const SEVERITIES = ['blocking', 'minor'];
const KEY_MENTION = /(?:^|[`"])([a-z][a-z-]*):(?=[\s"`]|$)/gm;
const SKILL_MENTION = /`([a-z0-9-]+:[a-z0-9-]+)`/g;
const BACKTICKED_PREFIX = /`([A-Z][^`]*:[^`]*)`/g;
const PREFIX_HEADS = Object.values(NOTE_PREFIXES).map((prefix) => prefix.slice(0, prefix.indexOf(':') + 1));
const PLACEHOLDER = /<[a-z]>/g;
const REAL_PREFIX_HEADS = PREFIX_HEADS.map(
  (head) => new RegExp(`^${escapedForRegExp(head).replace(PLACEHOLDER, '(?:<[a-z]>|\\d+)')}$`),
);

function mentions(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map(([, name]) => name);
}

function escapedForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// A prefix typed as plain text counts too.
function typedPrefixes(text: string): string[] {
  const leads = PREFIX_HEADS.map((head) => escapedForRegExp(head.split(/ <|:/)[0]));
  const plain = leads.flatMap((lead) =>
    [...text.matchAll(new RegExp(`\\b${lead}\\b[^\\n:]{0,30}:`, 'g'))].map(([found]) => found),
  );
  const backticked = mentions(text, BACKTICKED_PREFIX).map((span) => span.slice(0, span.indexOf(':') + 1));
  return [...plain, ...backticked];
}

function allowedKeys(role: Role, context: RoleContext): string[] {
  const keys = handoffKeyRules(ROLE_SPECS[role], context).map(({ key }) => key);
  const severities = ROLE_SPECS[role].findingPrefix === null ? [] : SEVERITIES;
  return [...keys, ...ALWAYS_ALLOWED_KEYS, ...severities];
}

test('every role has a spec and a brief, and every brief is a role or the shared one', () => {
  const files = readdirSync(BRIEFS).map((file) => file.replace(/\.md$/, ''));
  for (const role of ROLES) {
    assert.ok(ROLE_SPECS[role], `${role} has no role spec`);
    assert.ok(files.includes(role), `${role} has no brief`);
  }
  const strays = files.filter((file) => file !== SHARED && !ROLES.some((role) => role === file));
  assert.deepEqual(strays, [], `briefs with no role: ${strays.join(', ')}`);
});

test('every example parses under its facts', () => {
  for (const role of ROLES) {
    ROLE_SPECS[role].examples.forEach(({ text, facts }, index) => {
      const read = readHandoff(handoffName({ task: 1, role, round: 1, sessionId: 's1' }), text, facts);
      assert.ok(!('refused' in read), `${role} example ${index}: ${'refused' in read ? read.refused : ''}`);
    });
  }
});

test("each start message shows exactly one example, written for the session's keys", () => {
  for (const role of ROLES) {
    for (const context of contextsOf(role)) {
      const shown = shownExamples(role, messageFor(role, context));
      assert.equal(shown.length, 1, `${role} in ${situationOf(context)} shows ${shown.length} examples`);
      assert.equal(keyNamesOf(role, shown[0].facts), keyNamesOf(role, context), `${role} in ${situationOf(context)}`);
    }
  }
});

test('every example is shown in the situation it was written for, unless an earlier one covers it', () => {
  for (const role of ROLES) {
    const covered = new Set<string>();
    ROLE_SPECS[role].examples.forEach(({ text, facts }, index) => {
      if (covered.has(situationOf(facts))) return;
      covered.add(situationOf(facts));
      assert.ok(messageFor(role, facts).includes(text.trimEnd()), `${role} example ${index} is never shown`);
    });
  }
});

test('the Tech writer is told the nothing-to-change form, and that it takes no commit', () => {
  const message = messageFor('tech-writer', STORY_FACTS);
  assert.ok(message.includes('"docs: none — <why>", and no commit'));
});

test('an Engineer with red proof is told each red command names a test file this task changes', () => {
  const rule = 'Each red command names a test file this task changes.';
  assert.ok(messageFor('engineer', STORY_FACTS).includes(rule));
  assert.ok(!messageFor('engineer', { ...STORY_FACTS, cardType: 'chore' }).includes(rule));
});

test('an Engineer with red proof is told to list every failing run, the first included', () => {
  const rule = 'List every failing run of such a file, the first included.';
  assert.ok(messageFor('engineer', STORY_FACTS).includes(rule));
  assert.ok(!messageFor('engineer', { ...STORY_FACTS, cardType: 'chore' }).includes(rule));
});

test('a start message names only keys its role may write', () => {
  for (const role of ROLES) {
    for (const context of contextsOf(role)) {
      const unknown = mentions(messageFor(role, context), KEY_MENTION).filter(
        (key) => !allowedKeys(role, context).includes(key),
      );
      assert.deepEqual(unknown, [], `${role} names keys it may not write`);
    }
  }
});

test('a start message names only real note prefixes', () => {
  for (const role of ROLES) {
    for (const context of contextsOf(role)) {
      const unknown = typedPrefixes(messageFor(role, context)).filter(
        (text) => !REAL_PREFIX_HEADS.some((head) => head.test(text)),
      );
      assert.deepEqual(unknown, [], `${role} names a note prefix that does not exist`);
    }
  }
});

test('every value and item format the parser holds a key to is printed in the start message', () => {
  for (const role of ROLES) {
    for (const context of contextsOf(role)) {
      const message = messageFor(role, context);
      for (const rule of handoffKeyRules(ROLE_SPECS[role], context)) {
        for (const format of [rule.valueFormat, rule.itemFormat]) {
          if (format !== undefined) assert.ok(message.includes(format.shape), `${role} never shows ${format.shape}`);
        }
      }
    }
  }
});

test('every proof refusal names a rule the start message prints', () => {
  const bad = ['pnpm lint', '`pnpm lint` — clean', 'pnpm lint | tail — clean'];
  for (const role of ROLES) {
    for (const context of contextsOf(role)) {
      const hasProof = handoffKeyRules(ROLE_SPECS[role], context).some(({ proof }) => proof !== undefined);
      if (!hasProof) continue;
      const message = messageFor(role, context);
      for (const item of bad) {
        const read = readProofItem(item);
        assert.ok('refused' in read, item);
        const rule = PROOF_RULES.find((printed) => read.refused.includes(printed));
        assert.ok(rule !== undefined && message.includes(rule), `${role}: ${read.refused}`);
      }
    }
  }
});

test('a start message names only the skills its role loads', () => {
  for (const role of ROLES) {
    for (const context of contextsOf(role)) {
      const unknown = mentions(messageFor(role, context), SKILL_MENTION).filter(
        (skill) => !ROLE_SPECS[role].skills.includes(skill),
      );
      assert.deepEqual(unknown, [], `${role} names a skill it does not load`);
    }
  }
});

test('the shared brief is 600 to 800 words and each role brief 300 to 500', () => {
  const shared = wordCount(brief(SHARED));
  assert.ok(shared >= 600 && shared <= 800, `the shared brief has ${shared} words`);
  for (const role of ROLES) {
    const words = wordCount(brief(role));
    assert.ok(words >= 300 && words <= 500, `the ${role} brief has ${words} words`);
  }
});

test('no brief shouts', () => {
  for (const name of [SHARED, ...ROLES]) {
    assert.doesNotMatch(brief(name), /\b(?:IMPORTANT|MUST|NEVER|ALWAYS|CRITICAL)\b|\*\*/, `the ${name} brief shouts`);
  }
});

test('the briefs are plain prose: short sentences and no filler words', () => {
  for (const name of [SHARED, ...ROLES]) {
    assert.deepEqual(proseProblems(brief(name)), [], `the ${name} brief`);
  }
});

test('a brief types no key, note prefix or skill: those come from the rules block', () => {
  for (const name of [SHARED, ...ROLES]) {
    const text = brief(name);
    const typed = [KEY_MENTION, SKILL_MENTION]
      .flatMap((pattern) => mentions(text, pattern))
      .concat(typedPrefixes(text));
    assert.deepEqual(typed, [], `the ${name} brief`);
  }
});

test('each role brief has the rules marker once, and the shared brief has none', () => {
  assert.ok(!brief(SHARED).includes(RULES_MARKER), 'the shared brief has the rules marker');
  for (const role of ROLES) {
    assert.equal(brief(role).split(RULES_MARKER).length - 1, 1, `the ${role} brief`);
  }
});

test('the shared brief shows how to call temper-board, and no brief sends a role to a --help it lacks', () => {
  assert.match(brief(SHARED), /temper-board card-get --project <id> --json '\{"ref":/);
  for (const name of [SHARED, ...ROLES]) {
    assert.doesNotMatch(brief(name), /temper-board --help/, `the ${name} brief`);
  }
});

test("the reviewer sees the task's tests fail at the commit before it, in a worktree it removes", () => {
  const reviewer = brief('reviewer');
  // A card session has no TMPDIR: the live test's Reviewer got /rev-red and was stuck.
  assert.match(
    reviewer,
    /make a temporary folder with `mktemp -d`, and add a worktree there at the commit before the task/,
  );
  assert.doesNotMatch(reviewer, /\$TMPDIR/);
  assert.match(reviewer, /copy in the task's test files, run them, and see them fail for the reason the task states/);
  assert.match(reviewer, /Then remove the worktree/);
  assert.match(reviewer, /You change no file in the card's worktree/);
});

test("the tech lead plans no docs-only task: the docs are the Tech writer's", () => {
  assert.match(
    brief('tech-lead'),
    /The docs belong to the Tech writer, who runs after the tasks, so no task is only docs\./,
  );
});

test('the engineer is told which files are its tests, and who adds one the plan lacks', () => {
  const engineer = brief('engineer');
  assert.match(engineer, /The task's tests are the files under `- Tests:` in the plan\. Every other file is code\./);
  assert.match(engineer, /goes to the Tech lead\. So does a test file the design has but the plan lacks\./);
});

test('the engineer clears its leftover files before the last run, not after it', () => {
  assert.match(brief('engineer'), /5\. Delete any new file you will not commit\. Then run the tests again/);
});

test('an engineer on a chore that no test names is told what to run', () => {
  const engineer = brief('engineer');
  assert.match(engineer, /When no test names the chore's files, list one command that shows the repo still works/);
  assert.match(engineer, /Apart from a chore's one command, leave the gates and the full suite to the Check/);
});

test('the check is told to clear what one gate leaves before it runs the next', () => {
  assert.match(
    brief('check'),
    /Run each on the code as committed, and undo or delete whatever a gate leaves before you run the next\./,
  );
});
