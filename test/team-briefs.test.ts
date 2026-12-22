import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { handoffKeyRules, keyNames } from '../lib/team/core/done-handoff.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { SUMMARY } from '../lib/team/core/handoff-lines.ts';
import { handoffName } from '../lib/team/core/handoff-name.ts';
import { NOTE_PREFIXES } from '../lib/team/core/note.ts';
import { HEADER_KEYS } from '../lib/team/core/parties.ts';
import { BARE_COMMAND, PROOF_ITEM_SHAPE, readProofItem } from '../lib/team/core/proof.ts';
import { proseProblems } from '../lib/team/core/prose.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { RULES_MARKER, startMessage } from '../lib/team/core/start-message.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import {
  ROLES,
  type HandoffFacts,
  type Invocation,
  type KeyRule,
  type Note,
  type Role,
  type RoleContext,
  type RoleSpec,
} from '../lib/team/core/types.ts';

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
    role,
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

function fixNoteFor(role: Role): Note {
  return {
    from: 'check',
    to: role,
    about: { role: null, task: 'card', round: 2 },
    reason: 'check-blocking',
    findings: [{ id: 'X1', severity: 'minor', location: null, text: 'a finding to answer' }],
  };
}

function contextsOf(role: Role): HandoffFacts[] {
  const fromExamples = ROLE_SPECS[role].examples.map(({ facts }) => facts);
  const fixRound = ROLE_SPECS[role].findingPrefix === null ? [] : [{ ...STORY_FACTS, note: fixNoteFor(role) }];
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
const ALWAYS_ALLOWED_KEYS = [...HEADER_KEYS, SUMMARY, 'question', 'stuck', 'command', 'commit', 'done'];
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
    ROLE_SPECS[role].examples.forEach(({ text, facts, task, round }, index) => {
      const read = readHandoff(handoffName({ task, role, round, sessionId: 's1' }), text, facts);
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

test('an Engineer who proves a failing test is told its command names a test file this task changes', () => {
  const rule = 'Each test-failed-before-code command names a test file this task changes.';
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

const CHOICE_LINE = /^- ([a-z-]+)\b.*, one of ([^;\n]+)$/gm;

function shownChoices(message: string): [string, string[]][] {
  return [...message.matchAll(CHOICE_LINE)].map(([, key, choices]) => [key, choices.split('|')]);
}

// A key that depends on another is read only when the other key has a value that calls for it.
function withKey(text: string, rules: readonly KeyRule[], key: string, value: string): string {
  const required = rules.find((rule) => rule.key === key)?.required;
  const base = typeof required === 'object' ? withKey(text, rules, required.key, required.values[0]) : text;
  const line = `${key}: ${value}`;
  const written = new RegExp(`^${key}: .*$`, 'm');
  return written.test(base) ? base.replace(written, line) : base.replace(/^done$/m, `${line}\ndone`);
}

test('the parser refuses no choice a start message lists', () => {
  for (const role of ROLES) {
    for (const { text, facts, task, round } of ROLE_SPECS[role].examples) {
      const rules = handoffKeyRules(ROLE_SPECS[role], facts);
      const shown = shownChoices(messageFor(role, facts));
      const keysWithChoices = rules.filter(({ choices }) => choices !== undefined).map(({ key }) => key);
      assert.deepEqual(
        shown.map(([key]) => key),
        keysWithChoices,
        `${role} in ${situationOf(facts)}`,
      );
      const refusalOf = (key: string, value: string): string => {
        const name = handoffName({ task, role, round, sessionId: 's1' });
        const read = readHandoff(name, withKey(text, rules, key, value), facts);
        return 'refused' in read ? read.refused : '';
      };
      for (const [key, choices] of shown) {
        // A word outside the list shows that the parser gets as far as this key's choices.
        assert.match(refusalOf(key, 'neither'), new RegExp(`${key}: neither is not one of`), `${role} ${key}`);
        for (const choice of choices) assert.doesNotMatch(refusalOf(key, choice), /is not one of/, `${role} ${key}`);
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

test('the Check and the Investigator are told how to choose who decides', () => {
  for (const name of ['check', 'investigator']) {
    assert.match(
      brief(name),
      /the Architect when the trouble is in the structure, and the Tech lead when it is in the plan or its tasks/,
      name,
    );
  }
  assert.match(brief('check'), /Your choice is used if the next Check fails too\./);
});

test('the Investigator is told how to look at a quiet session', () => {
  const investigator = brief('investigator');
  assert.match(investigator, /Leave it running\./);
  assert.match(investigator, /stuck only when it cannot finish however long it waits/);
  assert.match(
    investigator,
    /Read its log, then the machine, because a command's output reaches the log only when it ends\./,
  );
  assert.match(investigator, /Compare what you see with the last look\./);
  assert.match(investigator, /With no proof of progress, say there is none\./);
});

test("the tech lead plans no docs-only task: the docs are the Tech writer's", () => {
  assert.match(
    brief('tech-lead'),
    /The docs belong to the Tech writer, who runs after the tasks, so no task is only docs\./,
  );
});

test('the tech lead splits a card over five points, and asks the user only when no split works', () => {
  const techLead = brief('tech-lead');
  assert.match(techLead, /When your estimate is over five, split the card in place of writing a plan\./);
  assert.match(techLead, /Make each piece five points or less, and make each one work on its own\./);
  assert.match(techLead, /Put each unfinished criterion in exactly one piece, and add no new ones\./);
  assert.match(techLead, /Put the piece to build first at the top\./);
  assert.match(techLead, /The card's size goes to the user only when you cannot split it that way\./);
  assert.match(techLead, /When you split the card, the handoff is all you write: no plan\./);
});

test('the Architect and the Tech lead are told to answer in one line that the asker can act on', () => {
  for (const name of ['architect', 'tech-lead']) {
    assert.match(
      brief(name),
      /Answer in one line the asker can act on, and name the file or interface\. The asker starts with no memory\./,
      name,
    );
  }
});
