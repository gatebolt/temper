import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { handoffKeyRules } from '../lib/team/core/done-handoff.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { handoffName } from '../lib/team/core/handoff-name.ts';
import { NOTE_PREFIXES, type Note } from '../lib/team/core/note.ts';
import { proseProblems } from '../lib/team/core/prose.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { RULES_MARKER, startMessage } from '../lib/team/core/start-message.ts';
import { ROLES, type HandoffFacts, type Invocation, type Role, type RoleContext } from '../lib/team/core/types.ts';

const BRIEFS = new URL('../lib/team/briefs/', import.meta.url);
const SHARED = 'shared';

function brief(name: string): string {
  return readFileSync(new URL(`${name}.md`, BRIEFS), 'utf8');
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter((word) => word !== '' && word !== RULES_MARKER).length;
}

function invocationFor(role: Role, { cardType, note }: RoleContext): Invocation {
  const notePath = note === null ? null : '.scratch/export-csv/notes/1.md';
  return {
    role,
    ticket: 'KAN-12',
    slug: 'export-csv',
    task: 1,
    round: 1,
    sessionId: 's1',
    base: 'main',
    cardType,
    note,
    notePath,
  };
}

function messageFor(role: Role, context: RoleContext): string {
  return startMessage({ shared: brief(SHARED), role: brief(role) }, invocationFor(role, context));
}

const fixNote: Note = {
  reason: 'check-blocking',
  findings: [{ id: 'X1', severity: 'minor', location: null, text: 'a finding to answer' }],
};

function contextsOf(role: Role): RoleContext[] {
  const fromExamples = ROLE_SPECS[role].examples.map(({ facts }) => facts);
  const fixRound = ROLE_SPECS[role].findingPrefix === null ? [] : [{ cardType: 'story' as const, note: fixNote }];
  return [...fromExamples, ...fixRound];
}

const ALWAYS_ALLOWED_KEYS = ['question', 'stuck', 'command', 'commit', 'done'];
const SEVERITIES = ['blocking', 'minor'];
const KEY_MENTION = /(?:^|[`"])([a-z][a-z-]*):(?=[\s"`]|$)/gm;
const SKILL_MENTION = /`([a-z0-9-]+:[a-z0-9-]+)`/g;
const NOTE_PREFIX_MENTION = /`([A-Z][^`]*:[^`]*)`/g;

function mentions(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map(([, name]) => name);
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

test("every example is in its role's start message and parses there", () => {
  for (const role of ROLES) {
    ROLE_SPECS[role].examples.forEach(({ text, facts }: { text: string; facts: HandoffFacts }, index) => {
      assert.ok(messageFor(role, facts).includes(text.trimEnd()), `${role} example ${index} is not in its message`);
      const name = handoffName({ task: 1, role, round: 1, sessionId: 's1' });
      const read = readHandoff(name, text, facts);
      assert.ok(!('refused' in read), `${role} example ${index}: ${'refused' in read ? read.refused : ''}`);
    });
  }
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
  const prefixes: string[] = Object.values(NOTE_PREFIXES);
  for (const role of ROLES) {
    for (const context of [...contextsOf(role), { cardType: 'story' as const, note: fixNote }]) {
      const unknown = mentions(messageFor(role, context), NOTE_PREFIX_MENTION).filter(
        (text) => !prefixes.includes(text),
      );
      assert.deepEqual(unknown, [], `${role} names a note prefix that does not exist`);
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
    const typed = [KEY_MENTION, NOTE_PREFIX_MENTION, SKILL_MENTION].flatMap((pattern) => mentions(text, pattern));
    assert.deepEqual(typed, [], `the ${name} brief`);
  }
});

test('each role brief has the rules marker once, and the shared brief has none', () => {
  assert.ok(!brief(SHARED).includes(RULES_MARKER), 'the shared brief has the rules marker');
  for (const role of ROLES) {
    assert.equal(brief(role).split(RULES_MARKER).length - 1, 1, `the ${role} brief`);
  }
});
