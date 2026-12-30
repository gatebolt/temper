import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type { RoleStep } from '../lib/team/core/decisions/role-step.ts';
import { handoffName } from '../lib/team/core/handoff-name.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import { startMessage } from '../lib/team/core/start-message.ts';
import type { Invocation, Note, Role, RoleSpec } from '../lib/team/core/types.ts';
import {
  asksFor,
  blockingFinding,
  CI_FAILED,
  commented,
  CONFLICT,
  DOCS_ONLY,
  follow,
  found,
  GATE_FAILED,
  minorFinding,
  oneTask,
  STILL_R1,
  testedAs,
  type Script,
} from './helpers/follow-card.ts';
import { reviewInput } from './helpers/review-input.ts';
import { followSplit } from './helpers/split-card.ts';

type Example = RoleSpec['examples'][number];

const BRIEFS = new URL('../lib/team/briefs/', import.meta.url);
const brief = (name: string) => readFileSync(new URL(`${name}.md`, BRIEFS), 'utf8');

// Between them, these cards give each role every note that it can get.
const CARDS: Script[] = [
  {},
  { rounds: { 'reviewer 1 r1': found(blockingFinding('R1')), 'reviewer 1 r2': STILL_R1 } },
  { rounds: { 'tech-writer card r1': found(blockingFinding('W1'), minorFinding('W2')) } },
  { rounds: { 'qa card r1': testedAs('fail', 'fail') } },
  { rounds: { 'tech-writer card r1': found(minorFinding('W1')), 'qa card r1': testedAs('pass', 'fail') } },
  { rounds: { 'check card r1': asksFor('architect', 'K1'), 'check card r2': asksFor('architect', 'K2') } },
  { landings: [GATE_FAILED] },
  { landings: [CI_FAILED] },
  { landings: [CONFLICT] },
];
const DOCS_ONLY_CARDS: Script[] = [
  { rounds: { 'check card r1': found(blockingFinding('K1')) } },
  { landings: [GATE_FAILED] },
  { landings: [CI_FAILED] },
  { landings: [CONFLICT] },
];
const EVERY_NOTE = [
  'architect: decision-needed',
  'architect: no note',
  'check: check-blocking',
  'check: no note',
  'engineer: changes-requested',
  'engineer: check-blocking',
  'engineer: ci-failed',
  'engineer: conflict',
  'engineer: docs-blocking',
  'engineer: land-failed',
  'engineer: no note',
  'engineer: qa-failed',
  'engineer: review-blocking',
  'qa: qa-level',
  'reviewer: no note',
  'reviewer: review-blocking',
  'tech-lead: changes-requested',
  'tech-lead: decision-needed',
  'tech-lead: no note',
  'tech-lead: plan-piece',
  'tech-writer: changes-requested',
  'tech-writer: check-blocking',
  'tech-writer: ci-failed',
  'tech-writer: conflict',
  'tech-writer: docs-blocking',
  'tech-writer: land-failed',
  'tech-writer: no note',
  'tech-writer: qa-failed',
  'tech-writer: qa-failed, findings',
];

function situationOf({ role, note }: RoleStep): string {
  if (note === null) return `${role}: no note`;
  const hasOwnFindings = note.reason === 'qa-failed' && note.findings.length > 0;
  return `${role}: ${note.reason}${hasOwnFindings ? ', findings' : ''}`;
}

const cardSteps = [...CARDS.flatMap((card) => follow(oneTask, card).roleSteps), ...followSplit().roleSteps];
const comment = { id: 'comment-1', author: 'ana', text: 'Why not JSON?', place: null };
const commentSteps = follow(oneTask, {}, [...follow(oneTask).events, commented(comment)]).roleSteps;
const docsOnlySteps = [
  ...DOCS_ONLY_CARDS.flatMap((card) => follow([], card, [DOCS_ONLY]).roleSteps),
  ...follow([], {}, [...follow([], {}, [DOCS_ONLY]).events, commented(comment)]).roleSteps,
];
// Where a docs-only Chore and a Story have the same situation, the Story's step is the one that is tested here.
const steps = new Map([...docsOnlySteps, ...cardSteps, ...commentSteps].map((step) => [situationOf(step), step]));

function messageFor({ role, task, round, note, builtAs }: RoleStep): string {
  const { gates, slug } = STORY_FACTS;
  const noteFile = note === null ? { note, notePath: null } : { note, notePath: '.scratch/export-csv/notes/1.md' };
  const invocation: Invocation = {
    ...reviewInput(role),
    ...noteFile,
    retryNotes: [],
    ticket: 'KAN-12',
    sessionId: 's1',
    base: 'main',
    cardType: builtAs.type,
    docsOnly: builtAs.docsOnly,
    projectDesign: null,
    gates,
    slug,
    task,
    round,
  };
  return startMessage({ shared: brief('shared'), role: brief(role) }, invocation);
}

function shownExample(role: Role, message: string): Example {
  const [shown, ...others] = ROLE_SPECS[role].examples.filter(({ text }) => message.includes(text.trimEnd()));
  assert.ok(shown !== undefined && others.length === 0, `${others.length + 1} examples`);
  return shown;
}

// The example is another session's, so its work, its finding ids and its comments are too. All else is as the session's own note has it.
function noteOfTheExample(note: Note | null, { facts }: Example): Note | null {
  if (note === null || facts.note === null) return note;
  const ofTheExample = { ...note, about: facts.note.about };
  if (note.reason === 'changes-requested' && facts.note.reason === 'changes-requested') {
    return { ...note, about: facts.note.about, comments: facts.note.comments };
  }
  const itsFindings = 'findings' in facts.note ? facts.note.findings : [];
  const hasFindings = 'findings' in note && note.findings.length > 0 && itsFindings.length > 0;
  return hasFindings ? ({ ...ofTheExample, findings: itsFindings } as Note) : ofTheExample;
}

test('the cards here give every note that a role can get', () => {
  assert.deepEqual([...steps.keys()].sort(), EVERY_NOTE);
});

for (const [situation, step] of steps) {
  test(`the example report in the start message is one that temper accepts there: ${situation}`, () => {
    const { role, builtAs } = step;
    const example = shownExample(role, messageFor(step));
    const { text, facts, task, round } = example;
    const { type: cardType, docsOnly } = builtAs;
    const { gates } = STORY_FACTS;
    const name = handoffName({ task, role, round, sessionId: 's1' });
    const read = readHandoff(name, text, {
      ...facts,
      cardType,
      docsOnly,
      gates,
      note: noteOfTheExample(step.note, example),
    });
    assert.equal('refused' in read ? read.refused : read.kind, 'done');
  });
}
