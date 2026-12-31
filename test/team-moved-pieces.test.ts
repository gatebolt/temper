import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEvent, Progress } from '../lib/team/core/decisions/history.ts';
import { nextStep, stepForUser } from '../lib/team/core/decisions/next-step.ts';
import { subTicketNeeded } from '../lib/team/core/decisions/piece-steps.ts';
import {
  cardSplitIn,
  criteriaOfPlan,
  criteriaThatCount,
  pieceOfTask,
  piecesOf,
  type Piece,
} from '../lib/team/core/decisions/pieces.ts';
import type { PlanTask } from '../lib/team/core/plan.ts';
import {
  follow,
  GATE_FAILED,
  nameOf,
  oneTask,
  orderAfter,
  stepNamed,
  testedAs,
  type Walk,
  planWith,
} from './helpers/follow-card.ts';
import { assertGoesOnTheSame } from './helpers/going-on.ts';
import {
  AT_LANDING,
  IMPORT_PLANNED,
  IN_THREE,
  leaveOut,
  moved,
  ONLY_EXPORT,
  stoppedAtWork,
  upTo,
  walkOn,
} from './helpers/moved-pieces.ts';
import { asks, roleAfter, taskFor } from './helpers/split-card.ts';

const [EXPORT, IMPORT, PRINT] = ['KAN-2', 'KAN-3', 'KAN-4'];
const [TASK_1, TASK_2, TASK_3] = IMPORT_PLANNED['tech-lead card r2'];
const IMPORT_AND_PRINT = [TASK_1, TASK_2, TASK_3, taskFor(4, 'C4')];

const statesIn = (progress: Progress) => piecesOf(progress)?.map(({ state }) => state);
const namesOf = (progress: Progress, tasks: number[]) => tasks.map((task) => pieceOfTask(progress, task)?.name ?? null);
const landed = ({ events }: Walk, tasks: PlanTask[]): Progress => ({ plan: planWith(tasks), events });
const engineersIn = ({ order }: Walk) => order.filter((name) => name.startsWith('engineer'));
function pieceOf(progress: Progress, ticket: string): Piece {
  const piece = piecesOf(progress)?.find((one) => one.ticket === ticket);
  assert.ok(piece, ticket);
  return piece;
}
function pieceToldTo(name: string, walk: Walk): string | null {
  const { note } = stepNamed(name, walk);
  return note?.reason === 'plan-piece' ? note.name : null;
}
function dropIn(progress: Progress) {
  const step = nextStep(progress);
  assertGoesOnTheSame(progress);
  assert.ok(step.kind === 'drop-piece', nameOf(step));
  return { name: step.piece.name, tasks: step.tasks };
}
function waitedFor(progress: Progress): string[] {
  const step = nextStep(progress);
  assertGoesOnTheSame(progress);
  assert.ok(step.kind === 'wait-for-sub-ticket', nameOf(step));
  return step.held.map(({ name }) => name);
}

test('a piece that is left out before its turn is passed over, and the next plan is of the piece after it', () => {
  const plan = [TASK_1, taskFor(2, 'C4')];
  const walk = walkOn(moved(IN_THREE, IMPORT, 'left-out'), { 'tech-lead card r2': plan });
  assert.equal(pieceToldTo('tech-lead card r2', walk), 'Print');
  assert.deepEqual(engineersIn(walk), ['engineer 1 r1', 'engineer 2 r1']);
  assert.deepEqual(statesIn(landed(walk, plan)), ['done', 'left-out', 'done']);
  assert.deepEqual(namesOf(landed(walk, plan), [1, 2]), ['Export', 'Print']);
});

test('a held piece that is back after the next one was planned is planned last, and has its own tasks', () => {
  const printFirst = [TASK_1, taskFor(2, 'C4')];
  const all = [...printFirst, taskFor(3, 'C2'), taskFor(4, 'C3')];
  const printIsBuilt = upTo('engineer 2 r1', moved(IN_THREE, IMPORT, 'held'), { 'tech-lead card r2': printFirst });
  assert.deepEqual(statesIn(printIsBuilt), ['done', 'held', 'being-built']);
  const walk = walkOn(moved(printIsBuilt, IMPORT, 'back'), { 'tech-lead card r3': all });
  assert.equal(pieceToldTo('tech-lead card r3', walk), 'Import');
  assert.deepEqual(statesIn(landed(walk, all)), ['done', 'done', 'done']);
  assert.deepEqual(namesOf(landed(walk, all), [1, 2, 3, 4]), ['Export', 'Print', 'Import', 'Import']);
});

const IMPORT_HALF_BUILT = stoppedAtWork(upTo('engineer 3 r1', IN_THREE, IMPORT_PLANNED));

test('of a piece that is half built only the tasks without a clean review are dropped, and nobody builds them', () => {
  const out = moved(IMPORT_HALF_BUILT, IMPORT, 'left-out');
  assert.deepEqual(dropIn(out), { name: 'Import', tasks: [3] });
  const walk = walkOn(out, { 'tech-lead card r3': IMPORT_AND_PRINT });
  assert.deepEqual(engineersIn(walk), ['engineer 4 r1']);
  assert.equal(pieceToldTo('tech-lead card r3', walk), 'Print');
  assert.deepEqual(statesIn(landed(walk, IMPORT_AND_PRINT)), ['done', 'left-out', 'done']);
});

test('a piece that is back after its tasks were dropped is planned again, and the old task stays unbuilt', () => {
  const out = upTo('tech-lead card r3', moved(IMPORT_HALF_BUILT, IMPORT, 'left-out'));
  const back = moved(out, IMPORT, 'back');
  assert.deepEqual(statesIn(back), ['done', 'waiting', 'waiting']);
  const importAgain = [TASK_1, TASK_2, TASK_3, taskFor(4, 'C2'), taskFor(5, 'C3')];
  const all = [...importAgain, taskFor(6, 'C4')];
  const walk = walkOn(back, { 'tech-lead card r3': importAgain, 'tech-lead card r4': all });
  assert.deepEqual(
    ['tech-lead card r3', 'tech-lead card r4'].map((name) => pieceToldTo(name, walk)),
    ['Import', 'Print'],
  );
  assert.deepEqual(engineersIn(walk), ['engineer 4 r1', 'engineer 5 r1', 'engineer 6 r1']);
  assert.equal(orderAfter('reviewer 6 r1', walk)[0], 'tech-writer card r1');
  assert.deepEqual(statesIn(landed(walk, all)), ['done', 'done', 'done']);
  assert.deepEqual(cardSplitIn(back)?.droppedTasks, [3]);
});

test('a half built piece that is back from hold goes on in its old round', () => {
  const back = moved(moved(IMPORT_HALF_BUILT, IMPORT, 'held'), IMPORT, 'back');
  assertGoesOnTheSame(back);
  const engineer = roleAfter(back);
  assert.deepEqual([nameOf(engineer), engineer.soFar?.startCommit], ['engineer 3 r1', 'before engineer 3 r1']);
});

const IMPORT_IS_PLANNED_NOW = stoppedAtWork(upTo('tech-lead card r2', IN_THREE, IMPORT_PLANNED));
const WHILE_PLANNED = { wasBeingPlanned: true };

for (const to of ['left-out', 'held'] as const) {
  test(`a piece that is ${to} while it is planned lets the Tech lead begin afresh on the next one`, () => {
    const away = moved(IMPORT_IS_PLANNED_NOW, IMPORT, to, WHILE_PLANNED);
    assert.deepEqual(dropIn(away), { name: 'Import', tasks: [] });
    const printFirst = [TASK_1, taskFor(2, 'C4')];
    const walk = walkOn(away, { 'tech-lead card r2': printFirst });
    assert.equal(pieceToldTo('tech-lead card r2', walk), 'Print');
    assert.equal(stepNamed('tech-lead card r2', walk).soFar, null);
    const printIsBuilt = upTo('engineer 2 r1', away, { 'tech-lead card r2': printFirst });
    const all = [...printFirst, taskFor(3, 'C2'), taskFor(4, 'C3')];
    const later = walkOn(moved(printIsBuilt, IMPORT, 'back'), { 'tech-lead card r3': all });
    assert.equal(pieceToldTo('tech-lead card r3', later), 'Import');
  });
}

test('a piece that is held while it is planned, and then left out before temper dropped it, is still dropped', () => {
  const held = moved(IMPORT_IS_PLANNED_NOW, IMPORT, 'held', WHILE_PLANNED);
  assert.deepEqual(dropIn(moved(held, IMPORT, 'left-out')), { name: 'Import', tasks: [] });
});

test('a piece that waits and is left out has nothing to drop', () => {
  assert.equal(nameOf(nextStep(moved(IN_THREE, IMPORT, 'left-out'))), 'engineer 1 r1');
});

test('the card waits for a held piece that is half built, and not for one that waits for its turn', () => {
  const bothHeld = moved(moved(IMPORT_HALF_BUILT, PRINT, 'held'), IMPORT, 'held');
  assert.deepEqual(waitedFor(bothHeld), ['Import']);
  assert.equal(nameOf(nextStep(moved(IMPORT_HALF_BUILT, PRINT, 'held'))), 'engineer 3 r1');
});

test('the card waits for every held piece once nothing else is left to build', () => {
  const held = moved(moved(IN_THREE, IMPORT, 'held'), PRINT, 'held');
  assert.equal(nameOf(nextStep(held)), 'engineer 1 r1');
  assert.deepEqual(waitedFor(upTo('wait-for-sub-ticket', held)), ['Import', 'Print']);
});

test('a held piece that is half built and is then left out is dropped', () => {
  const out = moved(moved(IMPORT_HALF_BUILT, IMPORT, 'held'), IMPORT, 'left-out');
  assert.deepEqual(dropIn(out), { name: 'Import', tasks: [3] });
});

test('with every piece left out the card waits for a sub-ticket, and never comes to QA', () => {
  const { order } = walkOn(leaveOut(stoppedAtWork(IN_THREE), EXPORT, IMPORT, PRINT));
  assert.deepEqual(order, ['drop-piece', 'wait-for-sub-ticket']);
});

test('with one piece built and the others left out, the card is finished by the criteria of that one', () => {
  const left = leaveOut(IN_THREE, IMPORT, PRINT);
  const walk = walkOn(left);
  assert.deepEqual(walk.order.slice(0, 3), ['engineer 1 r1', 'reviewer 1 r1', 'tech-writer card r1']);
  assert.deepEqual(criteriaThatCount(left, []), ['C1']);
  assert.deepEqual(stepNamed('qa card r1', walk).cardSplit?.criteria, ['C1']);
  assert.deepEqual(criteriaOfPlan(left, []), ['C1', 'C2', 'C3', 'C4']);
});

const LANDED: Progress = { ...AT_LANDING, events: [...AT_LANDING.events, { kind: 'ready-to-merge' }] };
const ROLES_ON_CARD = ['tech-writer', 'qa', 'check'];

for (const [when, progress] of [
  ['before temper merges main', upTo('merge-base', ONLY_EXPORT)],
  ['before QA', upTo('qa card r1', ONLY_EXPORT)],
  ['before the Check', upTo('check card r1', ONLY_EXPORT)],
  ['before it lands', AT_LANDING],
  ['once it has landed', LANDED],
] satisfies [string, Progress][]) {
  test(`a piece that is back ${when} is planned and built, and then the docs, QA and the Check are done once more`, () => {
    const walk = walkOn(moved(progress, IMPORT, 'back'), IMPORT_PLANNED);
    assert.equal(walk.order[0], 'tech-lead card r2');
    assert.equal(pieceToldTo('tech-lead card r2', walk), 'Import');
    assert.deepEqual(engineersIn(walk), ['engineer 2 r1', 'engineer 3 r1']);
    const onCard = walk.roleSteps.filter(({ role }) => ROLES_ON_CARD.includes(role));
    assert.deepEqual(
      onCard.map(({ role }) => role),
      ROLES_ON_CARD,
    );
    assert.equal(nameOf(onCard[0]), 'tech-writer card r2');
    assert.equal(orderAfter('reviewer 3 r1', walk)[0], 'tech-writer card r2');
    assert.equal(walk.order.at(-1), 'land');
  });
}

test('of two pieces that are back once the card has landed, both are built before the docs, QA and the Check', () => {
  const importIsPlanned = upTo('engineer 2 r1', moved(LANDED, IMPORT, 'back'), IMPORT_PLANNED);
  const all = [...IMPORT_PLANNED['tech-lead card r2'], taskFor(4, 'C4')];
  const walk = walkOn(moved(importIsPlanned, PRINT, 'back'), { 'tech-lead card r3': all });
  assert.deepEqual(engineersIn(walk), ['engineer 2 r1', 'engineer 3 r1', 'engineer 4 r1']);
  assert.equal(orderAfter('reviewer 4 r1', walk)[0], 'tech-writer card r2');
  assert.deepEqual(statesIn(landed(walk, all)), ['done', 'done', 'done']);
});

test('the docs after a piece that is back right after QA failed on them have what QA found, and are written once', () => {
  const { plan, events } = upTo('qa card r1', ONLY_EXPORT);
  const failed = follow(plan ?? [], { rounds: { 'qa card r1': testedAs('pass', 'fail') } }, events);
  const qaFailed = { plan, events: failed.events.slice(0, events.length + 1) };
  const walk = walkOn(moved(qaFailed, IMPORT, 'back'), IMPORT_PLANNED);
  assert.equal(stepNamed('tech-writer card r2', walk).note?.reason, 'qa-failed');
  assert.equal(walk.roleSteps.filter(({ role }) => role === 'tech-writer').length, 1);
});

for (const [what, plan, events] of [
  ['is split', [...(IN_THREE.plan?.tasks ?? [])], IN_THREE.events],
  ['is not split', oneTask, []],
] satisfies [string, PlanTask[], readonly CardEvent[]][]) {
  test(`the docs of a card that ${what} are written once when no piece is planned after them`, () => {
    const { roleSteps } = follow(plan, { landings: [GATE_FAILED] }, events);
    assert.equal(roleSteps.filter(({ role }) => role === 'tech-writer').length, 1);
  });
}

test('the notes on a split card say which piece is left out, and not that one is held', () => {
  const { pieces } = cardSplitIn(moved(leaveOut(IN_THREE, IMPORT), PRINT, 'held')) ?? {};
  assert.deepEqual(
    pieces?.map(({ isLeftOut }) => isLeftOut),
    [false, true, false],
  );
});

const AT_TASK_2 = upTo('engineer 2 r1', IN_THREE, IMPORT_PLANNED);
const { model, reason } = roleAfter(AT_TASK_2);
const FULL: CardEvent = {
  kind: 'memory-full',
  worker: { role: 'engineer', task: 2, round: 1 },
  soFar: { startCommit: 'before engineer 2 r1', sessions: ['s1'], failedTries: [], model, reason },
  tip: 'the saved work',
  tokens: null,
  next: 'split',
};
const after = ({ plan, events }: Progress, event: CardEvent): Progress => ({ plan, events: [...events, event] });

for (const [what, atWork] of [
  ['a question for you', after(AT_TASK_2, asks(roleAfter(AT_TASK_2), 'user'))],
  ['a question for the Architect', after(AT_TASK_2, asks(roleAfter(AT_TASK_2), 'architect'))],
  ['a paused round', stoppedAtWork(AT_TASK_2)],
  ['a full memory', after(AT_TASK_2, FULL)],
] satisfies [string, Progress][]) {
  test(`once a piece with ${what} is dropped, the next role begins a round of its own`, () => {
    const out = moved(atWork, IMPORT, 'left-out');
    assert.deepEqual(dropIn(out), { name: 'Import', tasks: [2, 3] });
    const next = roleAfter(upTo('tech-lead card r3', out));
    assert.deepEqual([nameOf(next), next.soFar, next.answers], ['tech-lead card r3', null, []]);
  });
}

test('an open look of the Architect goes before a piece is dropped', () => {
  const lost = after(moved(stoppedAtWork(AT_TASK_2), IMPORT, 'left-out'), {
    kind: 'place-unclear',
    what: 'its report is gone',
  });
  assertGoesOnTheSame(lost);
  assert.equal(roleAfter(lost).role, 'architect');
});

test('a card that waits for a sub-ticket has something for the user, so that Ready alone does not bring it on', () => {
  assert.equal(stepForUser(moved(IMPORT_HALF_BUILT, IMPORT, 'held'))?.kind, 'wait-for-sub-ticket');
});

const FOR_LATER = {
  want: 'Leave it for later',
  steps: ['Move this card to Backlog'],
  then: 'temper does nothing with this card until you move it to Ready.',
};

test('the card says which sub-ticket it waits for, and each way on', () => {
  assert.deepEqual(subTicketNeeded([pieceOf(moved(IMPORT_HALF_BUILT, IMPORT, 'held'), IMPORT)]), {
    happened: 'This card waits for KAN-3 (Import), as you moved it to a column where temper builds nothing.',
    wayOn: 'sub-ticket',
    choices: [
      {
        want: 'Build that too',
        steps: ['Move KAN-3 (Import) to Ready'],
        then: 'temper goes on with this card by itself.',
      },
      {
        want: 'Build this card without it',
        steps: ['Move KAN-3 (Import) to Backlog or Done'],
        then: 'temper builds this card without it.',
      },
      FOR_LATER,
    ],
  });
});

test('the steps name every sub-ticket that the card waits for, with markup shown as written', () => {
  const piece = pieceOf(IN_THREE, IMPORT);
  const [{ steps }] = subTicketNeeded([piece, { ...pieceOf(IN_THREE, PRINT), name: 'Print [a4]' }]).choices;
  assert.deepEqual(steps, ['Move KAN-3 (Import), KAN-4 (Print \\[a4\\]) to Ready']);
});

test('with nothing left to build the card says so, and how to go on', () => {
  assert.deepEqual(subTicketNeeded([]), {
    happened: 'You took out every sub-ticket that was not finished, so this card has nothing left to build.',
    wayOn: 'sub-ticket',
    choices: [
      {
        want: 'Build a part after all',
        steps: ['Move a sub-ticket back to Ready'],
        then: 'temper goes on with this card by itself.',
      },
      FOR_LATER,
    ],
  });
});
