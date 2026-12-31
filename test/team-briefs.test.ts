import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { handoffKeyRules, keyShapes } from '../lib/team/core/done-handoff.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { SUMMARY } from '../lib/team/core/handoff-lines.ts';
import { handoffName } from '../lib/team/core/handoff-name.ts';
import { NOTE_PREFIXES } from '../lib/team/core/note.ts';
import { OWN_RESULT_WORDING, showsOwnResult } from '../lib/team/core/own-result.ts';
import { HEADER_KEYS } from '../lib/team/core/parties.ts';
import { PROOF_ITEM_SHAPE, readProofItem } from '../lib/team/core/proof.ts';
import { proseProblems } from '../lib/team/core/prose.ts';
import { retryNoteText } from '../lib/team/core/retry-note.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { RULES_MARKER, startMessage } from '../lib/team/core/start-message.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import {
  ROLES,
  type HandoffFacts,
  type Invocation,
  type KeyRule,
  type Note,
  type NoteFile,
  type Role,
  type RoleContext,
  type RoleSpec,
} from '../lib/team/core/types.ts';
import { reviewInput } from './helpers/review-input.ts';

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
  const { cardType, docsOnly, projectDesign, note, retryNotes, reviewRange, gates } = facts;
  const notePath = '.scratch/export-csv/notes/1.md';
  const newest = retryNotes.at(-1);
  const noteFile: NoteFile =
    newest !== undefined
      ? { note, retryNotes: [...retryNotes.slice(0, -1), newest], notePath }
      : note === null
        ? { note, retryNotes: [], notePath: null }
        : { note, retryNotes: [], notePath };
  return {
    ...reviewInput(role, reviewRange),
    ticket: 'KAN-12',
    slug: 'export-csv',
    task: 1,
    round: 1,
    sessionId: 's1',
    base: 'main',
    cardType,
    docsOnly,
    projectDesign,
    ...noteFile,
    gates,
  };
}

function messageFor(role: Role, facts: HandoffFacts): string {
  return startMessage({ shared: brief(SHARED), role: brief(role) }, invocationFor(role, facts));
}

function fixNoteFor(role: Role, findingPrefix: string): Note {
  return {
    from: 'check',
    to: role,
    about: { role: null, task: 'card', round: 2 },
    reason: 'check-blocking',
    findings: [{ id: `${findingPrefix}1`, severity: 'minor', location: null, text: 'a finding to answer' }],
  };
}

function contextsOf(role: Role): HandoffFacts[] {
  const fromExamples = ROLE_SPECS[role].examples.map(({ facts }) => facts);
  const { findingPrefix } = ROLE_SPECS[role];
  const fixRound = findingPrefix === null ? [] : [{ ...STORY_FACTS, note: fixNoteFor(role, findingPrefix) }];
  return [...fromExamples, ...fixRound];
}

function situationOf({ cardType, note, retryNotes }: HandoffFacts): string {
  const reasons = [...(note === null ? [] : [note]), ...retryNotes].map(({ reason }) => reason);
  return `${cardType} ${reasons.join(', ') || 'no note'}`;
}

function keyShapesOf(role: Role, context: RoleContext): string {
  return keyShapes(handoffKeyRules(ROLE_SPECS[role], context));
}

function shownExamples(role: Role, message: string): Example[] {
  return ROLE_SPECS[role].examples.filter(({ text }) => message.includes(text.trimEnd()));
}

const PROOF_RULES = [OWN_RESULT_WORDING, PROOF_ITEM_SHAPE];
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
// A line in each test of a QA card, the user's answer on a card, and an item of a question about a comment.
const NO_NOTE = ['Start:', 'Answer:', 'Meaning:'];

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
      assert.equal(keyShapesOf(role, shown[0].facts), keyShapesOf(role, context), `${role} in ${situationOf(context)}`);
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

for (const role of ['architect', 'tech-lead'] as const) {
  test(`the ${role} with a decision to make sees the report of one, and has one with changed work too`, () => {
    const decisions = ROLE_SPECS[role].examples.filter(
      ({ facts: { note } }) => note?.reason === 'decision-needed' && !note.mayMakeCard,
    );
    assert.equal(decisions.length, 2);
    const workKey = role === 'architect' ? /^design: /m : /^plan: /m;
    assert.deepEqual(
      decisions.map(({ text }) => workKey.test(text)),
      [false, true],
    );
    for (const { text } of decisions) assert.match(text, /\nto: watcher\nabout: engineer, .*\n[^]*\nanswer: /);
    assert.ok(messageFor(role, decisions[0].facts).includes(decisions[0].text.trimEnd()));
    assert.match(brief(role), /^## When your note says a decision is needed$/m);
  });
}

test('the Tech writer is told the nothing-to-change form, and that it takes no commit', () => {
  const message = messageFor('tech-writer', STORY_FACTS);
  assert.ok(message.includes('"docs: none — <why>", and no commit'));
});

test('the Engineer is told in the steps to run each proof command on its own, with a real mistake that counts for nothing', () => {
  const message = messageFor('engineer', STORY_FACTS);
  const step = message.split('\n').find((line) => line.startsWith('2. ')) ?? '';
  assert.match(
    step,
    /^2\. Run each proof command on its own, never joined to another command, the failing run before the/,
  );
  assert.match(step, /temper counts a command only when your log shows it ran alone/);
  const [, joined] = /`(npm test [^`]+)`/.exec(step) ?? [];
  const call = { command: joined, folder: '/w' };
  for (const proof of ['npm test', 'node --test test/cli.test.ts']) {
    assert.ok(joined.includes(proof), proof);
    assert.equal(showsOwnResult(proof, call, '/w'), false, proof);
  }
});

test('the Engineer is told to run the quick gates before its last test run, and to leave the slow ones', () => {
  const message = messageFor('engineer', STORY_FACTS);
  const step = message.split('\n').find((line) => line.startsWith('6. ')) ?? '';
  assert.match(
    step,
    /^6\. Run the repo's quick gates, such as types, lint and formatting\. Fix what they find in your files/,
  );
  assert.match(step, /Then run the tests again/);
  assert.match(message, /Leave the slow gates and the full suite to the Check/);
});

test('the Engineer is told that no file may change while a slow test runs in the background', () => {
  assert.match(
    brief('engineer'),
    /A slow test may run in the background\. Change no file until it ends, or it does not count\./,
  );
});

test('the Engineer may run the Docker test of its task as often as its proof needs, and never the whole suite', () => {
  const text = brief('engineer');
  assert.doesNotMatch(text, /at most once/);
  assert.match(
    text,
    /In Docker, run only your task's tests: once before the code, once after your last edit, and again after a fix\. Write them all first, so that one run shows each fail\. Never run the whole Docker suite\./,
  );
});

test('an Engineer who proves a failing test is told the plan decides what a test is', () => {
  const rule =
    "Each test-failed-before-code command names a file listed under your task's `- Tests:` in the plan, and that file has changed before the command runs. List each command, written the same, under test-passed-after-code too.";
  assert.ok(messageFor('engineer', STORY_FACTS).includes(rule));
  assert.ok(!messageFor('engineer', { ...STORY_FACTS, cardType: 'chore' }).includes(rule));
});

test('the Engineer brief leaves the branch to merge and the tests that count to the rules', () => {
  const text = brief('engineer');
  assert.match(text, /For a conflict, merge what your rules name and resolve it, or end stuck\./);
  assert.match(text, /any file not listed under `- Tests:`/);
  assert.doesNotMatch(text, /merge the base|your task's `- Tests:`/);
});

test('the Engineer is told what proves a task that has no tests', () => {
  assert.match(brief('engineer'), /`- Tests: none`, list one command that shows the repo works/);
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
      const standing = context.retryNotes.map((note) => retryNoteText(note).split('\n')[0]);
      const unknown = typedPrefixes(messageFor(role, context)).filter(
        (text) =>
          !NO_NOTE.includes(text) && !standing.includes(text) && !REAL_PREFIX_HEADS.some((head) => head.test(text)),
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
  const base =
    typeof required === 'object' && 'values' in required
      ? withKey(text, rules, required.key, required.values[0])
      : text;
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
  const bad = ['pnpm lint', '`pnpm lint` — clean', 'pnpm lint | tail — clean', 'echo $(pnpm lint) — clean'];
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

test('the shared brief names the base branch that GitHub has, as the local one may be old', () => {
  assert.match(brief(SHARED), /`origin\/<base>`[^.]*\. The local base branch may be old/);
  assert.doesNotMatch(brief(SHARED), /base branch is current/);
});

test("the reviewer sees the task's tests fail at the commit before it, in a folder it removes", () => {
  const reviewer = brief('reviewer');
  // A card session has no TMPDIR: the live test's Reviewer got /rev-red and was stuck.
  assert.match(
    reviewer,
    /make a temporary folder with `mktemp -d`, and unpack the commit before the task there with `git archive <commit> \| tar -x -C <folder>`/,
  );
  assert.doesNotMatch(reviewer, /\$TMPDIR/);
  assert.match(reviewer, /copy in the task's test files, run them, and see them fail for the reason the task states/);
  assert.match(
    reviewer,
    /a file or a dependency the task did not add is missing, copy it into the folder and run them again/,
  );
  assert.match(reviewer, /Then remove the folder/);
  // Claude Code's sandbox keeps .git/worktrees read-only.
  assert.doesNotMatch(reviewer, /git worktree/);
  assert.match(reviewer, /You change no file in the card's worktree/);
});

test('the researcher saves the page itself, not a summary of it, and quotes from the copy', () => {
  const researcher = brief('researcher');
  assert.match(researcher, /`curl -sSL <link> -o <copy>`/);
  assert.match(researcher, /as a reader sees them, without its tags/);
  assert.match(
    researcher,
    /codes such as `&#x27;` can split a sentence, so search for one or two of its rarer words with `grep -no`/,
  );
  assert.match(researcher, /A hit can be on a later line than the quote's start: give the starting line\./);
  assert.match(researcher, /Keep a quote inside one paragraph\./);
  assert.match(researcher, /Quote code and Markdown as they are written/);
  assert.match(researcher, /WebFetch returns a rewritten summary/);
  assert.match(researcher, /choose another source/);
});

test('the check tells a refused handoff by the first line of its note, and takes no decision for a refusal', () => {
  assert.match(
    brief('check'),
    /count only the second\. Its namesake in `notes\/` says on its first line that a handoff was refused\. A first line about a decision does not mean that\./,
  );
});

test('the tech lead is told which tasks may have no tests', () => {
  assert.match(
    brief('tech-lead'),
    /On any card but a chore, [^.]*\. There, write `- Tests: none` when no test can fail, as for setup, and another task has tests\./,
  );
  assert.match(brief('tech-lead'), /On a chore, write it when no existing test covers the task\./);
});

test("the tech lead is told that a test file is one of the task's files", () => {
  assert.match(brief('tech-lead'), /Code goes under `- Files:`, tests under `- Tests:`; both are the task's files\./);
});

test('the tech lead is told how to write a task that only adds tests', () => {
  assert.match(brief('tech-lead'), /On any card but a chore, a task that only adds tests names them under both\./);
});

test("the tech lead plans no docs-only task: the docs are the Tech writer's", () => {
  assert.match(
    brief('tech-lead'),
    /No task is only docs, and your rules say which files are docs\. The Tech writer runs after the tasks\./,
  );
});

test('the tech lead is told that a criterion never goes to both a task and the Tech writer', () => {
  assert.match(
    brief('tech-lead'),
    /Every acceptance criterion you plan for goes to tasks or to the Tech writer, never to both\. Your rules say which\./,
  );
});
