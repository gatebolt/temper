import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Card } from '../lib/board.ts';
import { awaitsDesign, buildQueue } from '../lib/build-queue.ts';
import {
  builtAs,
  eventsAtStart,
  isOneRoleCard,
  isOneRoleRun,
  isQaRun,
  isRunOver,
  needsQaFile,
  routeIn,
} from '../lib/team/core/decisions/built-as.ts';
import type { AcceptedRound, CardEvent, RoundSoFar } from '../lib/team/core/decisions/history.ts';
import { nextStep, type Step } from '../lib/team/core/decisions/next-step.ts';
import { e2eStep, oneRoleStep } from '../lib/team/core/decisions/one-role-steps.ts';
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
import { testsFailed } from '../lib/team/core/decisions/test-stops.ts';
import { turnAfter } from '../lib/team/core/decisions/turn-after.ts';
import { clashProblem, whyNotBuildable } from '../lib/team/core/decisions/type-stops.ts';
import { DESIGN_FILES_HEADING } from '../lib/team/core/design.ts';
import { projectDesignPath } from '../lib/team/core/card-files.ts';
import type { Run } from '../lib/team/core/project/run-table.ts';
import { rulesBlock } from '../lib/team/core/rules.ts';
import type { NeedsYou } from '../lib/team/core/ticket/needs-you.ts';
import { progressLines } from '../lib/team/core/ticket/progress.ts';
import { readProgress } from '../lib/team/core/ticket/read-progress.ts';
import { turnInWords } from '../lib/team/core/ticket/story-changes.ts';
import type { DoneHandoff, Fields, Invocation, QuestionHandoff } from '../lib/team/core/types.ts';
import { commitOf, sessionOf } from './helpers/going-on.ts';

const RUN = 'run/KAN-1-ship-it';
const INITIATIVE = { type: 'initiative', labels: [], description: '' };
const START = eventsAtStart(INITIATIVE);
const SO_FAR: RoundSoFar = {
  startCommit: commitOf('start'),
  sessions: [sessionOf('s1')],
  failedTries: [],
  model: 'Opus',
  reason: 'every later step builds on the design',
};
const FIELDS = {
  architect: { design: 'design.md', files: '2' },
  researcher: { answer: 'Yes.', recommendation: 'One file.', research: 'notes.md' },
  'tech-lead': { 'asks-for': 'nothing', understood: 'You say thanks.' },
  qa: { result: 'fail', criteria: ['J1.1 fail — ran `x` — saw y'], docs: 'pass — ok', screenshots: 'none' },
};
const DESIGNED: CardEvent = { kind: 'round', ...roundOf('architect', 1) };

function roundOf(role: keyof typeof FIELDS, round: number, fields: Fields = FIELDS[role]): AcceptedRound {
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

function asked(
  to: 'user' | 'researcher' | 'architect',
  role: 'architect' | 'qa' = 'architect',
): CardEvent & { kind: 'asked' } {
  const about = { role, task: 'card', round: 1, sessionId: sessionOf('s1'), summary: 'Asked.' } as const;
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

describe('the steps of a QA card', () => {
  const E2E = eventsAtStart({ type: 'qa', labels: [], description: '' });
  const TESTED: CardEvent = { kind: 'round', ...roundOf('qa', 1) };
  const STOPPED: CardEvent = { kind: 'stopped', soFar: null };
  const MERGED: CardEvent = { kind: 'base-merged' };
  const next = (...events: CardEvent[]): Step => nextStep({ plan: null, events: [...E2E, ...events] });
  const inShort = (...events: CardEvent[]): string => {
    const step = next(...events);
    return step.kind === 'run' ? `${step.role} r${step.round}` : step.kind;
  };

  test('QA tests, and then the run ends', () => {
    assert.equal(inShort(), 'qa r1');
    assert.equal(inShort(TESTED), 'end-run');
    assert.deepEqual(e2eStep([...E2E, TESTED]), { kind: 'end-run' });
  });

  test('a stop after the report of QA: the base is merged, and QA tests again', () => {
    assert.equal(inShort(TESTED, STOPPED, { kind: 'retried' }), 'merge-base');
    assert.equal(inShort(TESTED, STOPPED, { kind: 'retried' }, MERGED), 'qa r2');
    const again: CardEvent = { kind: 'round', ...roundOf('qa', 2) };
    assert.equal(inShort(TESTED, STOPPED, { kind: 'retried' }, MERGED, again), 'end-run');
  });

  test('an answer of the user: the base is merged, and QA goes on in its round', () => {
    const answer: CardEvent = { kind: 'user-answered', answer: 'One file.', comments: ['c1'] };
    const events = [asked('user', 'qa'), STOPPED, answer];
    assert.equal(inShort(asked('user', 'qa')), 'ask-question');
    assert.equal(inShort(...events), 'merge-base');
    const step = next(...events, { ...MERGED, intoRound: { from: commitOf('asked'), to: commitOf('merged') } });
    assert.ok(step.kind === 'run');
    assert.deepEqual([step.role, step.round, step.soFar], ['qa', 1, SO_FAR]);
    assert.deepEqual(
      step.answers.map((said) => 'answer' in said && said.answer),
      ['One file.'],
    );
  });

  test('a question to the Architect is answered with no merge in between', () => {
    assert.equal(inShort(asked('architect', 'qa')), 'architect r1');
    const answered: CardEvent = { kind: 'answered', ...roundOf('architect', 1, { answer: 'One file.' }) };
    assert.equal(inShort(asked('architect', 'qa'), answered), 'qa r1');
  });

  test('a QA card is built as an e2e test, whatever its labels, and needs the QA file', () => {
    for (const labels of [[], ['docs-only'], ['designed']]) {
      const qaCard = { type: 'qa', labels, description: '' };
      assert.deepEqual(builtAs(qaCard), { type: 'e2e', docsOnly: false });
      assert.equal(clashProblem(qaCard), null);
      assert.equal(isRunOver(qaCard), false);
    }
    assert.equal(routeIn(E2E), 'e2e');
    assert.deepEqual(
      [isOneRoleCard({ type: 'qa', description: '' }), isOneRoleRun(E2E), needsQaFile(E2E)],
      [true, true, true],
    );
    assert.deepEqual([isQaRun(E2E), isQaRun(START), isQaRun([])], [true, false, false]);
  });

  test('PROGRESS says so, and is read back', () => {
    const now = { kind: 'temper' } as const;
    const lines = progressLines({ ticket: 'KAN-14', branch: RUN, events: E2E, now, because: 'x', next: 'y' });
    assert.ok(lines.includes('- temper: builds it as an e2e test'), lines.join('\n'));
    const read = readProgress(lines);
    assert.ok(!('refused' in read), JSON.stringify(read));
    assert.deepEqual(read.events, E2E);
  });

  test('all five ways on after a failed run are offered', () => {
    const run: Run = { n: 1, result: 'failed', tests: [], commit: 'a', at: 'b', screenshots: [] };
    const needs = testsFailed(run, { tests: [], fixes: [], others: [] }, 'project/KAN-1-ship-it');
    assert.equal(needs.choices.length, 5);
    assert.deepEqual(withoutBranchChoices(needs), needs);
  });
});

describe('the steps of a card made of a comment', () => {
  const ASKED = { type: 'improvement', labels: [], description: 'Asked on: pull request 44 (comment-1)' };
  const COMMENT = eventsAtStart(ASKED);
  const LOOK = { kind: 'round', ...roundOf('tech-lead', 1) } as const;

  test('the Tech lead reads it, and then the run ends', () => {
    const step = nextStep({ plan: null, events: COMMENT });
    assert.ok(step.kind === 'run');
    assert.deepEqual([step.role, step.task, step.builtAs.type, step.note], ['tech-lead', 'card', 'comment', null]);
    assert.equal(step.reason, 'nothing is built until the comment is understood');
    assert.deepEqual(turnAfter({ plan: null, events: COMMENT }, step), { kind: 'end-run' });
    for (const after of [[LOOK], [LOOK, { kind: 'stopped', soFar: null } as const]])
      assert.deepEqual(nextStep({ plan: null, events: [...COMMENT, ...after] }), { kind: 'end-run' });
  });

  test('it is a run of one role, which needs no QA file', () => {
    assert.deepEqual([isOneRoleCard(ASKED), isOneRoleRun(COMMENT), needsQaFile(COMMENT)], [true, true, false]);
    assert.equal(whyNotBuildable({ ...ASKED, isUnderAnotherCard: false, column: 'In Progress' }), null);
  });

  test('PROGRESS says so, and is read back', () => {
    const now = { kind: 'temper' } as const;
    const lines = progressLines({ ticket: 'KAN-7', branch: RUN, events: COMMENT, now, because: 'x', next: 'y' });
    assert.ok(lines.includes('- temper: builds it as a comment to understand'), lines.join('\n'));
    const read = readProgress(lines);
    assert.deepEqual('refused' in read ? read : read.events, COMMENT);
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
    const story = eventsAtStart({ type: 'story', labels: [], description: '' });
    const docsOnly = eventsAtStart({ type: 'chore', labels: ['docs-only'], description: '' });
    assert.deepEqual([START, story, docsOnly].map(isOneRoleRun), [true, false, false]);
    assert.deepEqual([START, story, docsOnly].map(needsQaFile), [false, true, false]);
    assert.deepEqual(
      ['initiative', 'epic', 'story'].map((type) => isOneRoleCard({ type, description: '' })),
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
    const place = { labels: [], description: '', isUnderAnotherCard: false, column: 'In Progress' };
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
// With a last QA card, so that a designed Initiative is not held for lacking one.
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
