import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { lookToWrite, rootCauseIn } from '../lib/team/core/decisions/bug-steps.ts';
import type { CardEvent } from '../lib/team/core/decisions/history.ts';
import { nextStep, type Step } from '../lib/team/core/decisions/next-step.ts';
import type { RoleStep } from '../lib/team/core/decisions/role-step.ts';
import { turnAfter } from '../lib/team/core/decisions/turn-after.ts';
import type { PlanTask } from '../lib/team/core/plan.ts';
import { builtSoFar } from '../lib/team/core/ticket/built-so-far.ts';
import { turnAfterInWords } from '../lib/team/core/ticket/story-changes.ts';
import type { Fields } from '../lib/team/core/types.ts';
import {
  A_BUG,
  accepted,
  ANSWER,
  answersTo,
  asksFor,
  commented,
  follow,
  isPlanned,
  LOOK,
  nameOf,
  NEEDS_NEW_STRUCTURE,
  NEEDS_README,
  oneTask,
  ROOT_CAUSE,
  SECOND_TRY,
  stepNamed,
  STILL_R1,
  type Script,
  planWith,
} from './helpers/follow-card.ts';
import { assertGoesOnTheSame } from './helpers/going-on.ts';
import { answers, asks, BOTH_PIECES, FIRST_PIECE, SPLIT_IN_TWO } from './helpers/split-card.ts';

const TOLD = ['architect', 'tech-lead', 'engineer', 'reviewer'];
const NEW_STRUCTURE: Script = { rounds: { 'investigator card r1': NEEDS_NEW_STRUCTURE } };
const FROM_THE_PLAN = follow(oneTask).order.slice(1);

const followBug = (script: Script = {}, plan: PlanTask[] = oneTask) => follow(plan, script, [A_BUG]);

function stepAfter(events: readonly CardEvent[]): Step {
  const progress = { plan: isPlanned(events) ? planWith(oneTask) : null, events };
  assertGoesOnTheSame(progress);
  return nextStep(progress);
}

function roleAfter(events: readonly CardEvent[]): RoleStep {
  const step = stepAfter(events);
  assert.ok(step.kind === 'run', step.kind);
  return step;
}

function investigatorReported(fields: Fields): CardEvent[] {
  return [A_BUG, { kind: 'round', ...accepted(roleAfter([A_BUG]), { fields }) }];
}

test('a bug starts with the Investigator, and goes on with the Tech lead when the structure stays', () => {
  assert.deepEqual(followBug().order, ['investigator card r1', ...FROM_THE_PLAN]);
});

test('a bug whose structure must change gets a design after its cause', () => {
  assert.deepEqual(followBug(NEW_STRUCTURE).order, ['investigator card r1', 'architect card r1', ...FROM_THE_PLAN]);
});

test('the Investigator is on Sonnet, and its note asks for the root cause', () => {
  const { model, reason, note, rootCause } = roleAfter([A_BUG]);
  assert.deepEqual([model, reason, rootCause], ['Sonnet', 'a fix needs a proven cause', null]);
  assert.deepEqual(note, {
    from: 'watcher',
    to: 'investigator',
    about: { role: null, task: 'card', round: 1 },
    reason: 'root-cause',
  });
});

test('the root cause is in the report that says whether the structure changes, and in no other', () => {
  assert.equal(rootCauseIn([]), null);
  assert.equal(rootCauseIn(investigatorReported({ look: 'working', cause: 'slow', evidence: ['ps — it runs'] })), null);
  assert.equal(rootCauseIn(investigatorReported({ path: 'B', cause: 'red', evidence: ['pnpm test — 1 fail'] })), null);
  assert.deepEqual(rootCauseIn(investigatorReported(ROOT_CAUSE)), ROOT_CAUSE);
  assert.equal(rootCauseIn(investigatorReported({ ...ROOT_CAUSE, structure: 'yes' }))?.structure, 'yes');
});

test('every round that plans, builds or reviews a bug knows its root cause, also after the Check and a comment', () => {
  const checked = followBug({ rounds: { ...NEW_STRUCTURE.rounds, 'check card r1': asksFor('engineer', 'K1') } });
  const comment = commented({ id: 'line-1', author: 'ana', text: 'Say "Download"', place: null });
  const { order, roleSteps } = follow(oneTask, {}, [...checked.events, comment]);
  assert.equal(order[0], 'tech-lead card r2');
  assert.equal(order.includes('investigator card r2'), false);
  const told = [...checked.roleSteps, ...roleSteps].filter(({ role }) => TOLD.includes(role));
  assert.ok(told.some((step) => nameOf(step) === 'engineer card r1'));
  assert.ok(told.some((step) => nameOf(step) === 'engineer card r2'));
  for (const step of told) assert.deepEqual(step.rootCause, { ...ROOT_CAUSE, structure: 'yes' }, nameOf(step));
});

test('no step of a Story has a root cause', () => {
  for (const step of follow(oneTask).roleSteps) assert.equal(step.rootCause, null, nameOf(step));
});

test('the Tech lead of the second piece of a split bug knows the root cause', () => {
  const walk = followBug(
    {
      rounds: { 'tech-lead card r1': { fields: SPLIT_IN_TWO } },
      newPlans: { 'tech-lead card r2': BOTH_PIECES },
    },
    FIRST_PIECE,
  );
  const techLead = stepNamed('tech-lead card r2', walk);
  assert.equal(techLead.note?.reason, 'plan-piece');
  assert.deepEqual(techLead.rootCause, ROOT_CAUSE);
});

test('the Investigator asks the user twice and then the Architect in one round, and each answer reaches it', () => {
  const events: CardEvent[] = [A_BUG];
  const said = ['Paste a field with a comma.', 'Use the import page.'];
  for (const [index, answer] of said.entries()) {
    events.push(asks(roleAfter(events), 'user'));
    assert.equal(stepAfter(events).kind, 'ask-question');
    events.push({ kind: 'user-answered', answer, comments: ['m1'] });
    const goesOn = roleAfter(events);
    assert.deepEqual([nameOf(goesOn), goesOn.note?.reason], ['investigator card r1', 'root-cause']);
    assert.deepEqual(
      answersTo(goesOn).map((told) => told.answer),
      said.slice(0, index + 1),
    );
  }
  events.push(asks(roleAfter(events), 'architect'));
  assert.equal(nameOf(roleAfter(events)), 'architect card r1');
  events.push(answers(roleAfter(events)));
  const investigator = roleAfter(events);
  assert.equal(nameOf(investigator), 'investigator card r1');
  assert.equal(answersTo(investigator).at(-1)?.answer, ANSWER);
  events.push({ kind: 'round', ...accepted(investigator, NEEDS_NEW_STRUCTURE) });
  const design = roleAfter(events);
  assert.deepEqual([nameOf(design), design.note], ['architect card r2', null]);
});

test('a file that a fix needs goes to the Architect without a design too, and a second one to the user', () => {
  const sentUp = { 'reviewer 1 r1': STILL_R1, 'engineer 1 r2': NEEDS_README };
  const decided = followBug({ rounds: sentUp });
  const architect = stepNamed('architect card r1', decided);
  assert.equal(architect.note?.reason, 'decision-needed');
  assert.equal(stepNamed('engineer 1 r3', decided).decision?.answer, ANSWER);
  assert.equal(decided.order.at(-1), 'land');
  const again = followBug({ rounds: { ...sentUp, 'engineer 1 r3': NEEDS_README } });
  assert.equal(again.order.at(-1), 'ask-user');
  assert.equal(again.asked?.what, 'The Engineer (task 1) needs a file outside the design, again after a decision');
});

test('what comes after the Investigator is not known, as its report says it', () => {
  const progress = { plan: null, events: [A_BUG] };
  const investigator = roleAfter(progress.events);
  assert.equal(turnAfter(progress, investigator), null);
  assert.equal(
    turnAfterInWords(progress, investigator),
    'the Tech lead, or the Architect first when the structure must change',
  );
  const techLead = roleAfter(investigatorReported(ROOT_CAUSE));
  assert.equal(
    turnAfterInWords({ plan: null, events: investigatorReported(ROOT_CAUSE) }, techLead),
    'the first task of the plan',
  );
});

describe('the second try at a bug', () => {
  const ended = (events: readonly CardEvent[]): CardEvent => ({ kind: 'round', ...accepted(roleAfter(events)) });
  const LOOKED: CardEvent[] = [...SECOND_TRY, ended(SECOND_TRY)];

  test('starts with one look of the Tech lead, whose plan is then its second round', () => {
    const { order, roleSteps } = follow(oneTask, {}, SECOND_TRY);
    assert.deepEqual(order, [
      'tech-lead card r1',
      'investigator card r1',
      'tech-lead card r2',
      ...FROM_THE_PLAN.slice(1),
    ]);
    const [look, , plan] = roleSteps;
    assert.deepEqual(look.note, {
      from: 'watcher',
      to: 'tech-lead',
      about: { role: null, task: 'card', round: 1 },
      reason: 'fix-did-not-help',
    });
    assert.deepEqual(
      [look.model, look.reason],
      ['Opus', 'the first fix did not help, so someone senior finds out why'],
    );
    assert.deepEqual([plan.note, plan.rootCause], [null, ROOT_CAUSE]);
  });

  test('goes on with the same look after the answer of the user, and not with a second one', () => {
    const events: CardEvent[] = [...SECOND_TRY, asks(roleAfter(SECOND_TRY), 'user')];
    assert.equal(stepAfter(events).kind, 'ask-question');
    events.push({ kind: 'user-answered', answer: ANSWER, comments: ['m1'] });
    const look = roleAfter(events);
    assert.deepEqual([nameOf(look), look.note?.reason], ['tech-lead card r1', 'fix-did-not-help']);
    assert.equal(answersTo(look).at(-1)?.answer, ANSWER);
    assert.equal(nameOf(roleAfter([...events, ended(events)])), 'investigator card r1');
  });

  test('has a look to write from its report until the Investigator has reported', () => {
    assert.equal(lookToWrite(SECOND_TRY), null);
    assert.deepEqual(lookToWrite(LOOKED), LOOK);
    assert.deepEqual(lookToWrite([...LOOKED, asks(roleAfter(LOOKED), 'user')]), LOOK);
    assert.equal(lookToWrite([...LOOKED, ended(LOOKED)]), null);
    assert.equal(lookToWrite(followBug().events), null);
  });

  test('has no plan yet after the look, and the Investigator comes next', () => {
    assert.equal(turnAfterInWords({ plan: null, events: SECOND_TRY }, roleAfter(SECOND_TRY)), 'the Investigator');
    assert.equal(builtSoFar({ plan: null, events: LOOKED }), 'Nothing yet.');
  });
});

test('at a second try, only the Tech writer is given what docs alone can meet, and not the Tech lead who looks first', () => {
  const docsCriteria = [{ id: 'C3', file: 'README.md', what: 'explain the export' }];
  const { roleSteps } = follow(planWith(oneTask, docsCriteria), {}, SECOND_TRY);
  assert.equal(nameOf(roleSteps[0]), 'tech-lead card r1');
  const told = roleSteps.filter((step) => step.docsCriteria.length > 0);
  assert.deepEqual(told.map(nameOf), ['tech-writer card r1']);
  assert.deepEqual(told[0].docsCriteria, docsCriteria);
});
