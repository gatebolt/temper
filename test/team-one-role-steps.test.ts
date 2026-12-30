import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Card } from '../lib/board.ts';
import { awaitsDesign, buildQueue } from '../lib/build-queue.ts';
import {
  builtAs,
  eventsAtStart,
  isOneRoleCard,
  isOneRoleRun,
  isRunOver,
  needsQaFile,
  routeIn,
} from '../lib/team/core/decisions/built-as.ts';
import type { AcceptedRound, CardEvent, RoundSoFar } from '../lib/team/core/decisions/history.ts';
import { nextStep, type Step } from '../lib/team/core/decisions/next-step.ts';
import { oneRoleStep } from '../lib/team/core/decisions/one-role-steps.ts';
import type { OpenQuestion } from '../lib/team/core/decisions/questions.ts';
import { cardStep, NO_NOTE } from '../lib/team/core/decisions/role-step.ts';
import {
  failedTwice,
  leftToUser,
  memoryFullAgain,
  notStarted,
  questionForUser,
  stopped,
  withoutBranchChoices,
  worktreeFolderTaken,
} from '../lib/team/core/decisions/stops.ts';
import { turnAfter } from '../lib/team/core/decisions/turn-after.ts';
import { clashProblem, whyNotBuildable } from '../lib/team/core/decisions/type-stops.ts';
import { DESIGN_FILES_HEADING } from '../lib/team/core/design.ts';
import { projectDesignPath } from '../lib/team/core/card-files.ts';
import { rulesBlock } from '../lib/team/core/rules.ts';
import type { NeedsYou } from '../lib/team/core/ticket/needs-you.ts';
import { progressLines } from '../lib/team/core/ticket/progress.ts';
import { readProgress } from '../lib/team/core/ticket/read-progress.ts';
import { turnInWords } from '../lib/team/core/ticket/story-changes.ts';
import type { DoneHandoff, Fields, Invocation, QuestionHandoff } from '../lib/team/core/types.ts';
import { commitOf, sessionOf } from './helpers/going-on.ts';

const RUN = 'run/KAN-1-ship-it';
const INITIATIVE = { type: 'initiative', labels: [] };
const START = eventsAtStart(INITIATIVE);
const SO_FAR: RoundSoFar = {
  startCommit: commitOf('start'),
  sessions: [sessionOf('s1')],
  failedTries: [],
  model: 'Opus',
  reason: 'every later step builds on the design',
};
const DESIGNED: CardEvent = { kind: 'round', ...roundOf('architect', 1) };

function roundOf(role: 'architect' | 'researcher', round: number): AcceptedRound {
  const fields: Fields =
    role === 'architect'
      ? { design: 'design.md', files: '2' }
      : { answer: 'Yes.', recommendation: 'One file.', research: 'notes.md' };
  const start = {
    role,
    task: 'card',
    round,
    sessionId: sessionOf(`${role} ${round}`),
    summary: 'Did the job.',
  } as const;
  const handoff: DoneHandoff = { ...start, kind: 'done', fields, proof: [], findings: [], previous: [] };
  return { handoff, startCommit: commitOf('start'), endCommit: commitOf('end') };
}

function asked(to: 'user' | 'researcher'): CardEvent & { kind: 'asked' } {
  const about = { role: 'architect', task: 'card', round: 1, sessionId: sessionOf('s1'), summary: 'Asked.' } as const;
  const handoff: QuestionHandoff = { ...about, kind: 'question', to, questions: ['One file, or a database?'] };
  return { kind: 'asked', handoff, soFar: SO_FAR, endCommit: commitOf('asked') };
}

const stepAfter = (...events: CardEvent[]): Step => nextStep({ plan: null, events: [...START, ...events] });
const whoIsNext = (...events: CardEvent[]): string => {
  const step = stepAfter(...events);
  return step.kind === 'run' ? step.role : step.kind;
};

describe('the steps of a run without a pull request', () => {
  test('the Architect designs, and then the run ends', () => {
    assert.equal(whoIsNext(), 'architect');
    assert.deepEqual(stepAfter(DESIGNED), { kind: 'end-run' });
    assert.deepEqual(oneRoleStep([...START, DESIGNED]), { kind: 'end-run' });
  });

  test('a question goes to whom it is for, and its answer brings the Architect on', () => {
    assert.equal(whoIsNext(asked('user')), 'ask-question');
    const answer: CardEvent = { kind: 'user-answered', answer: 'One file.', comments: ['c1'] };
    assert.equal(whoIsNext(asked('user'), answer), 'architect');
    assert.equal(whoIsNext(asked('researcher')), 'researcher');
    const found: CardEvent = { kind: 'answered', ...roundOf('researcher', 1) };
    assert.equal(whoIsNext(asked('researcher'), found), 'architect');
  });

  test('a full memory gives the round a fresh session, and a stop in between changes nothing', () => {
    const worker = { role: 'architect', task: 'card', round: 1 } as const;
    const full: CardEvent = {
      kind: 'memory-full',
      worker,
      soFar: SO_FAR,
      tip: commitOf('tip'),
      tokens: 9,
      next: 'fresh',
    };
    assert.equal(whoIsNext(full), 'architect');
    assert.equal(whoIsNext(DESIGNED, { kind: 'stopped', soFar: null }, { kind: 'retried' }), 'end-run');
  });

  test('the card says what comes next, and nothing comes after the end', () => {
    assert.equal(turnInWords({ kind: 'end-run' }), 'temper finishes this run');
    assert.equal(turnAfter({ plan: null, events: [...START, DESIGNED] }, { kind: 'end-run' }), null);
    assert.deepEqual(turnAfter({ plan: null, events: START }, cardStep(START, 'architect', NO_NOTE)), {
      kind: 'end-run',
    });
  });
});

describe('what an Initiative is built as', () => {
  test('the design of a project, whatever its labels', () => {
    assert.deepEqual(builtAs(INITIATIVE), { type: 'project', docsOnly: false });
    assert.deepEqual(builtAs({ ...INITIATIVE, labels: ['docs-only'] }), { type: 'project', docsOnly: false });
    assert.equal(clashProblem({ ...INITIATIVE, labels: ['docs-only'] }), null);
    assert.equal(routeIn(START), 'project-design');
  });

  test('only its run has one role, and needs no QA file', () => {
    const story = eventsAtStart({ type: 'story', labels: [] });
    const docsOnly = eventsAtStart({ type: 'chore', labels: ['docs-only'] });
    assert.deepEqual([START, story, docsOnly].map(isOneRoleRun), [true, false, false]);
    assert.deepEqual([START, story, docsOnly].map(needsQaFile), [false, true, false]);
    assert.deepEqual(
      ['initiative', 'epic', 'story'].map((type) => isOneRoleCard({ type })),
      [true, false, false],
    );
  });

  test('its run is over once it has the label', () => {
    assert.equal(isRunOver(INITIATIVE), false);
    assert.equal(isRunOver({ ...INITIATIVE, labels: ['designed'] }), true);
    assert.equal(isRunOver({ type: 'story', labels: ['designed'] }), false);
  });

  test('PROGRESS says so, and is read back', () => {
    const place = {
      ticket: 'KAN-1',
      branch: RUN,
      events: START,
      now: { kind: 'temper' },
      because: 'x',
      next: 'y',
    } as const;
    const lines = progressLines(place);
    assert.ok(lines.includes('- temper: builds it as the design of a project'), lines.join('\n'));
    const read = readProgress(lines);
    assert.ok(!('refused' in read), JSON.stringify(read));
    assert.deepEqual(read.events, START);
  });

  test('it is built from In Progress too, where no other card is', () => {
    const place = { labels: [], isUnderAnotherCard: false, column: 'In Progress' };
    assert.equal(whyNotBuildable({ type: 'initiative', ...place }), null);
    assert.match(whyNotBuildable({ type: 'story', ...place })?.happened ?? '', /builds only cards in Ready/);
    assert.match(whyNotBuildable({ type: 'initiative', ...place, column: 'Testing' })?.happened ?? '', /is in Testing/);
  });
});

function cardOf(id: string, over: Partial<Card>): Card {
  const defaults = { ticket: `KAN-${id}`, title: id, column: 'Ready', type: 'story', labels: [], description: '' };
  return { id, number: 1, position: null, parentId: null, blockedBy: [], ...defaults, ...over } as unknown as Card;
}
const initiative = (over: Partial<Card> = {}) => cardOf('init', { type: 'initiative', column: 'In Progress', ...over });
// The last QA card needs a link to each ticket, or its mistake would hold that card up as well.
const treeWith = (top: Card, ...below: Card[]) => [top, ...below, lastQaCard];
const lastQaCard = cardOf('qa', { type: 'qa', parentId: 'init', column: 'Backlog' });
const ticket = (over: Partial<Card> = {}) => cardOf('s', { parentId: 'init', ...over });
const awaits = (top: Card, ...below: Card[]) => awaitsDesign(top, [top, ...below]);

describe('an Initiative awaits its design', () => {
  test('in Ready or In Progress, while a ticket below it is in Ready', () => {
    for (const [column, expected] of [
      ['Ready', true],
      ['In Progress', true],
      ['Grilling', false],
      ['Backlog', false],
      ['Testing', false],
      ['In Review', false],
      ['Done', false],
      ['Blocked', false],
    ] as const) {
      assert.equal(awaits(initiative({ column }), ticket()), expected, column);
    }
  });

  test('until it has the label', () => {
    assert.equal(awaits(initiative({ labels: ['designed'] }), ticket()), false);
  });

  test('not while only cards that no team builds are in Ready', () => {
    assert.equal(awaits(initiative()), false);
    assert.equal(awaits(initiative(), ticket({ column: 'In Progress' })), false);
    assert.equal(awaits(initiative(), ticket({ type: 'qa' })), false);
    assert.equal(awaits(initiative(), ticket({ type: null })), false);
    assert.equal(awaits(initiative(), cardOf('epic', { type: 'epic', parentId: 'init' })), false);
  });

  test('also for a ticket in an Epic', () => {
    const epic = cardOf('epic', { type: 'epic', parentId: 'init' });
    assert.equal(awaits(initiative(), epic, ticket({ parentId: 'epic' })), true);
    assert.equal(awaitsDesign(epic, [initiative(), epic, ticket({ parentId: 'epic' })]), false, 'an Epic never does');
  });

  test('not when it is below another card', () => {
    const above = cardOf('above', { type: 'initiative', column: 'In Progress' });
    const top = initiative({ parentId: 'above' });
    assert.equal(awaitsDesign(top, [above, top, ticket()]), false);
    assert.equal(awaitsDesign(above, [above, top, ticket()]), true);
  });
});

describe('the queue of a project', () => {
  const queued = (cards: Card[]) => buildQueue(cards).map(({ id }) => id);

  test('has the Initiative and none of its tickets, until it is designed', () => {
    assert.deepEqual(queued(treeWith(initiative(), ticket())), ['init']);
    assert.deepEqual(queued(treeWith(initiative({ labels: ['designed'] }), ticket())), ['s']);
  });

  test('keeps a ticket that has started', () => {
    const started = ticket({ id: 'started', column: 'In Progress', position: 1 });
    assert.deepEqual(queued(treeWith(initiative({ position: 0 }), ticket(), started)), ['init', 'started']);
  });

  test('does not hold the tickets of an Initiative that nobody designs', () => {
    for (const column of ['Testing', 'In Review']) {
      assert.deepEqual(queued(treeWith(initiative({ column }), ticket())), ['s'], column);
    }
  });

  test('lacks an Initiative that waits for another card, and its tickets', () => {
    const blocker = cardOf('blocker', { column: 'Backlog' });
    assert.deepEqual(queued([...treeWith(initiative({ blockedBy: ['blocker'] }), ticket()), blocker]), []);
  });
});

describe('the ways on that temper offers for a run without a pull request', () => {
  const step = cardStep(START, 'architect', NO_NOTE);
  const question: OpenQuestion = { handoff: asked('user').handoff, askedOf: 'user', whyUser: null };
  const tries = [{ sessionId: 's1', how: 'refused', why: 'no key' }] as const;
  const wants = ({ choices }: NeedsYou) => choices.map(({ want }) => want);
  const GO_ON = ['Go on with the card', 'Leave it for later'];
  const ANSWER = ['Answer', 'Go on without an answer', 'Leave it for later'];
  for (const [what, needs, expected] of [
    ['a question', questionForUser(question, null), ANSWER],
    ['two refused tries', failedTwice(step, tries, RUN), ANSWER],
    ['a full memory', memoryFullAgain(step, 9, RUN), ANSWER],
    ['something to put right', stopped('It broke.', RUN), GO_ON],
    ['a run that could not start', notStarted('No repo.'), ['Build it with temper']],
    ['a folder in the way', worktreeFolderTaken('/a/folder'), ['Build it with temper']],
    ['a place that is lost', leftToUser('It is gone.', RUN, null), ['Build it with temper']],
  ] as const) {
    test(`after ${what}: none needs its branch or a new card`, () => {
      const offered = withoutBranchChoices(needs);
      assert.deepEqual(wants(offered), expected);
      const steps = offered.choices.flatMap((choice) => choice.steps).join('\n');
      assert.doesNotMatch(steps, /run\/KAN-1|new card/);
      assert.deepEqual({ ...offered, choices: null }, { ...needs, choices: null });
    });
  }

  test('when none is left, the user puts it right and moves the card to Ready', () => {
    const [choice] = withoutBranchChoices(worktreeFolderTaken('/a/folder')).choices;
    assert.deepEqual(choice.steps, ['Put that right', 'Move the card to Ready']);
  });
});

describe('what the Architect of a project is told', () => {
  const invocation = (over: Partial<Invocation> = {}) =>
    ({
      role: 'architect',
      ticket: 'KAN-1',
      slug: 'kan-1-ship-it',
      task: 'card',
      round: 1,
      sessionId: 's7',
      base: 'project/KAN-1-ship-it',
      cardType: 'project',
      docsOnly: false,
      projectDesign: null,
      note: null,
      notePath: null,
      retryNotes: [],
      reviewRange: null,
      engineerHandoff: null,
      gates: ['pnpm lint', 'pnpm test'],
      ...over,
    }) as Invocation;

  test('to design the big parts, by what the user approved', () => {
    const rules = rulesBlock(invocation());
    assert.match(rules, /This card is a whole project, and its Epics and tickets stand below it\./);
    assert.match(rules, /`temper-board cards` lists the board with each card's parent\./);
    assert.match(rules, /Where your brief says every file, name only the main ones\./);
    assert.match(rules, /When the card has a `## Design` section, the user has approved it\. Keep to it/);
    assert.ok(rules.includes(`one \`${DESIGN_FILES_HEADING}\` heading`), 'the format is that of every design');
  });

  test('to run the gates on the committed design, when there are any', () => {
    assert.match(rulesBlock(invocation()), /Once it is committed, run these gates: `pnpm lint`, `pnpm test`\./);
    assert.doesNotMatch(rulesBlock(invocation({ gates: [] })), /run these gates|repo's gates see it/);
  });

  test('and no other Architect is told any of it', () => {
    assert.doesNotMatch(rulesBlock(invocation({ cardType: 'story' })), /whole project|run these gates/);
  });
});

test("the design's path follows the project branch, in lower case", () => {
  assert.equal(projectDesignPath('project/KAN-1-ship-it'), '.scratch/kan-1-ship-it/design.md');
});
