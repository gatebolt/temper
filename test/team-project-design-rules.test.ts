import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { projectDesignPath } from '../lib/team/core/card-files.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { handoffName } from '../lib/team/core/handoff-name.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import { rulesBlock } from '../lib/team/core/rules.ts';
import { ROLES, type HandoffFacts, type Invocation, type Note, type Role } from '../lib/team/core/types.ts';
import { readEvalCase } from '../scripts/eval-case.ts';
import { EVALS_DIR } from '../scripts/eval-files.ts';
import { reviewInput } from './helpers/review-input.ts';

const DESIGN = projectDesignPath('project/KAN-1-ship-it');
const PLACE = `This card is part of a project. The project's design is at \`${DESIGN}\`.`;
const TOLD: Role[] = ['architect', 'tech-lead', 'check'];
const OWN_DESIGN = ['design: .scratch/export-csv/design.md', 'files: 4'];
const FOLLOWED = 'project-design: followed';

const decisionNeeded: Note = {
  from: 'watcher',
  to: 'architect',
  about: { role: 'engineer', task: 2, round: 3 },
  reason: 'decision-needed',
  mayMakeCard: false,
  why: 'two blocks in a row',
  open: ['blocking: R1 lib/export/csv.ts:12 a field is cut short'],
};
const questionOfTechLead: Note = {
  from: 'tech-lead',
  to: 'architect',
  about: { role: 'tech-lead', task: 'card', round: 1 },
  reason: 'question',
  questions: ['Which file quotes a field?'],
};
const aboutPlace: Note = {
  from: 'watcher',
  to: 'architect',
  about: { role: null, task: 'card', round: 3 },
  reason: 'question',
  questions: ['What of that step is finished?'],
};

function invocationOf(role: Role, over: Partial<Invocation> = {}): Invocation {
  return {
    ...reviewInput(role),
    ticket: 'KAN-3',
    slug: 'kan-3-export-csv',
    task: 'card',
    round: 1,
    sessionId: 's7',
    base: 'project/KAN-1-ship-it',
    cardType: 'story',
    docsOnly: false,
    projectDesign: DESIGN,
    note: null,
    notePath: null,
    retryNotes: [],
    gates: ['pnpm test'],
    ...over,
  } as Invocation;
}
const withNote = (note: Note, over: Partial<Invocation> = {}) =>
  invocationOf('architect', { note, notePath: 'n.md', ...over } as Partial<Invocation>);

function readArchitect(facts: Partial<HandoffFacts>, ...keys: string[]): string {
  const about = facts.note === decisionNeeded ? 'engineer, task 2, round 3' : 'the whole card, round 1';
  const text = ['from: architect', 'to: watcher', `about: ${about}`, 'summary: Did it.', ...keys, 'done', ''];
  const read = readHandoff('card.architect.r1.s1.md', text.join('\n'), {
    ...STORY_FACTS,
    changedFiles: [],
    committedFiles: [],
    ...facts,
  });
  return 'refused' in read ? read.refused : read.kind;
}

describe("a ticket's design in a project", () => {
  const inProject = { projectDesign: DESIGN };

  test("says that it follows the project's, or is refused", () => {
    assert.match(readArchitect(inProject, ...OWN_DESIGN), /project-design is missing/);
    assert.equal(readArchitect(inProject, ...OWN_DESIGN, FOLLOWED), 'done');
    assert.match(readArchitect(inProject, ...OWN_DESIGN, 'project-design: changed'), /changed is not/);
  });

  test('is accepted without it outside a project, where the key is unknown', () => {
    assert.equal(readArchitect({}, ...OWN_DESIGN), 'done');
    assert.match(readArchitect({}, ...OWN_DESIGN, FOLLOWED), /unknown key project-design/);
  });

  test('says so in an answer too, when that gives a design', () => {
    const answered = { ...inProject, note: decisionNeeded };
    const ANSWER = 'answer: Double each quote.';
    assert.equal(readArchitect(answered, ANSWER), 'done');
    assert.equal(
      readArchitect(answered, ANSWER, ...OWN_DESIGN),
      'architect handoff: project-design is missing: give "project-design: followed" with the design, or ask the user',
    );
    assert.equal(readArchitect(answered, ANSWER, ...OWN_DESIGN, FOLLOWED), 'done');
    assert.equal(readArchitect({ note: decisionNeeded }, ANSWER, ...OWN_DESIGN), 'done');
  });

  for (const [what, invocation] of [
    ['a first design', invocationOf('architect')],
    ['an answer', withNote(questionOfTechLead)],
    ['a decision', withNote(decisionNeeded)],
    ['an answer on a bug', withNote(questionOfTechLead, { cardType: 'bug' })],
  ] satisfies [string, Invocation][]) {
    test(`the example shown for ${what} is one that temper accepts in a project`, () => {
      const rules = rulesBlock(invocation);
      const [shown, ...others] = ROLE_SPECS.architect.examples.filter(({ text }) => rules.includes(text.trimEnd()));
      assert.ok(shown !== undefined && others.length === 0, `${others.length + 1} examples`);
      const { text, facts, task, round } = shown;
      const name = handoffName({ task, role: 'architect', round, sessionId: 's1' });
      const read = readHandoff(name, text, { ...facts, ...inProject });
      assert.equal('refused' in read ? read.refused : read.kind, 'done');
    });
  }
});

describe("what a ticket's team is told of its project's design", () => {
  test('where it is: the Architect, the Tech lead and the Check, and nobody else', () => {
    const told = ROLES.filter((role) => rulesBlock(invocationOf(role)).includes(PLACE));
    assert.deepEqual(told.sort(), [...TOLD].sort());
    const named = ROLES.filter((role) => rulesBlock(invocationOf(role)).includes(DESIGN));
    assert.deepEqual(named.sort(), [...TOLD].sort());
  });

  test('not on a chore that changes only docs', () => {
    const check = invocationOf('check', { cardType: 'chore', docsOnly: true });
    assert.doesNotMatch(rulesBlock(check), /project's design/);
  });

  test('the Architect follows it, asks when it cannot, and never changes it', () => {
    const rules = rulesBlock(invocationOf('architect'));
    assert.match(
      rules,
      /Read the project's design first, and follow it: this ticket's design only fills in its details\./,
    );
    assert.match(rules, /For new or change, go by the repo as it is now\. Never change the project's design\./);
    assert.match(rules, /When this ticket can't follow it, ask the user and write no design\./);
    assert.match(rules, /"followed" means followed but for what their answer changes/);
  });

  test('the Architect who looks for a lost place gets nothing of it', () => {
    assert.doesNotMatch(rulesBlock(withNote(aboutPlace)), /project's design/);
  });

  test('the Tech lead plans by it, and the Check blocks a break from it', () => {
    assert.match(
      rulesBlock(invocationOf('tech-lead')),
      /The plan keeps to the project's design too\. Where the card's design differs from it without saying that the user agreed, ask the Architect\./,
    );
    assert.match(
      rulesBlock(invocationOf('check')),
      /A break from the project's design is blocking, unless the card's design says that the user agreed to it\./,
    );
  });
});

describe('a card outside a project', () => {
  for (const name of ['architect-small-story', 'architect-question', 'tech-lead-small-story', 'check-clean']) {
    test(`gets the message that it got before: ${name}`, () => {
      const { invocation } = readEvalCase(join(EVALS_DIR, name, 'invocation.json'));
      assert.equal(invocation.projectDesign, null);
      assert.ok(
        readFileSync(join(EVALS_DIR, name, 'prompt.md'), 'utf8')
          .trimEnd()
          .endsWith(rulesBlock(invocation)),
      );
    });
  }

  test('is told nothing of a project, whatever its role', () => {
    for (const role of ROLES) {
      assert.doesNotMatch(
        rulesBlock(invocationOf(role, { projectDesign: null })),
        /project's design|project-design/,
        role,
      );
    }
  });
});
