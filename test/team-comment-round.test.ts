import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  changesToMake,
  commentReaderIn,
  commentsToRead,
  openComments,
} from '../lib/team/core/decisions/comment-round.ts';
import type { CardEvent, Progress } from '../lib/team/core/decisions/history.ts';
import { nextStep, type Step } from '../lib/team/core/decisions/next-step.ts';
import type { RoleStep } from '../lib/team/core/decisions/role-step.ts';
import { turnAfter } from '../lib/team/core/decisions/turn-after.ts';
import type { HandoffName, Party, PrComment } from '../lib/team/core/types.ts';
import {
  accepted,
  answersComments,
  answersTo,
  asksFor,
  blockingFinding,
  CI_FAILED,
  commented,
  DOCS_ONLY,
  follow,
  found,
  GATE_FAILED,
  LEFT,
  nameOf,
  NOTHING_TO_FIX,
  orderAfter,
  stepNamed,
  STILL_R1,
  testedAs,
  twoTasks,
  type Script,
  planWith,
} from './helpers/follow-card.ts';
import { assertGoesOnTheSame } from './helpers/going-on.ts';

const BUTTON: PrComment = {
  id: 'line-1',
  author: 'junayed',
  text: 'The button should say "Download"',
  place: { file: 'lib/a.ts', line: 12 },
};
const JSON_FILE: PrComment = { id: 'comment-2', author: 'ana', text: 'Why not JSON?', place: null };
const README: PrComment = {
  id: 'line-3',
  author: 'ana',
  text: 'The example has the wrong flag',
  place: { file: 'README.md', line: null },
};

const MOVE: PrComment = { id: 'review-4', author: 'ana', text: 'Move the button', place: null };

const READY = follow(twoTasks).events;
const LANDED_BEFORE_CI = READY.slice(0, -1);
const NONE_TO_CHANGE: Script = { rounds: { 'tech-lead card r2': answersComments('no change') } };

function after(events: readonly CardEvent[], plan: Progress['plan']): Step {
  const step = nextStep({ plan, events });
  assertGoesOnTheSame({ plan, events });
  return step;
}
function roleAfter(events: readonly CardEvent[], plan: Progress['plan'] = planWith(twoTasks)): RoleStep {
  const step = after(events, plan);
  assert.ok(step.kind === 'run', step.kind);
  return step;
}
const goOn = (before: readonly CardEvent[], script: Script = {}) => follow(twoTasks, script, before);
const done = (step: RoleStep, outcome = {}): CardEvent => ({ kind: 'round', ...accepted(step, outcome) });

const textsIn = ({ note }: RoleStep): string[] => {
  assert.ok(note?.reason === 'changes-requested', note?.reason);
  return note.comments.map(({ text }) => text);
};

type Asker = Pick<HandoffName, 'role' | 'task' | 'round'> & Pick<RoleStep, 'model' | 'reason'>;
const soFarOf = ({ model, reason }: Asker) => ({
  startCommit: 'where the round began',
  sessions: ['s1'] as const,
  failedTries: [],
  model,
  reason,
});
function asks(asker: Asker, to: Party): CardEvent {
  const { role, task, round } = asker;
  const handoff = { kind: 'question', role, task, round, sessionId: 's1', summary: 'Asked.' } as const;
  return {
    kind: 'asked',
    handoff: { ...handoff, to, questions: ['May this file change?'] },
    soFar: soFarOf(asker),
    endCommit: 'c1',
  };
}
const answers = (expert: RoleStep): CardEvent => ({
  kind: 'answered',
  ...accepted(expert, { fields: { answer: 'Yes.' } }),
});

for (const [what, finished] of [
  ['a card that is ready to merge', READY],
  ['a card whose checks on GitHub still run', LANDED_BEFORE_CI],
] satisfies [string, CardEvent[]][]) {
  test(`comments on ${what} bring the Tech lead, with all of them in the note`, () => {
    const step = roleAfter([...finished, commented(BUTTON, JSON_FILE)]);
    assert.equal(nameOf(step), 'tech-lead card r2');
    assert.deepEqual(step.note, {
      from: 'user',
      to: 'tech-lead',
      about: { role: null, task: 'card', round: 2 },
      reason: 'changes-requested',
      comments: [
        { n: 1, author: 'junayed', text: BUTTON.text, place: BUTTON.place, decided: null },
        { n: 2, author: 'ana', text: JSON_FILE.text, place: null, decided: null },
      ],
    });
  });
}

test('with nothing to change the card lands again, and only the notes are cleared before', () => {
  const { order } = goOn([...READY, commented(BUTTON)], NONE_TO_CHANGE);
  assert.deepEqual(order, ['tech-lead card r2', 'clear-scratch', 'land']);
});

const BY_USER: CardEvent = { kind: 'others-committed', from: 'a', to: 'b' };
for (const [what, events] of [
  ['before the comments were taken', [BY_USER, commented(BUTTON)]],
  ['after they were taken', [commented(BUTTON), BY_USER]],
] satisfies [string, CardEvent[]][]) {
  test(`with nothing to change, commits of others that came ${what} are still tested and checked`, () => {
    const { order } = goOn([...READY, ...events], NONE_TO_CHANGE);
    assert.deepEqual(order, [
      'tech-lead card r2',
      'merge-base',
      'qa card r2',
      'clear-scratch',
      'check card r2',
      'land',
    ]);
  });
}

const BEFORE_TECH_LEAD = [...READY, commented(BUTTON, JSON_FILE)];

test('the Tech lead asks the Architect, and goes on in the same round with the answer and the comments', () => {
  const before = roleAfter(BEFORE_TECH_LEAD);
  const asked = [...BEFORE_TECH_LEAD, asks(before, 'architect')];
  const architect = roleAfter(asked);
  assert.equal(architect.role, 'architect');
  const goesOn = roleAfter([...asked, answers(architect)]);
  assert.deepEqual(
    answersTo(goesOn).map(({ from, answer }) => [from, answer]),
    [['architect', 'Yes.']],
  );
  assert.deepEqual(goesOn, { ...before, answers: goesOn.answers, soFar: soFarOf(before) });
});

const WORDS_OF_THE_USER: [string, CardEvent][] = [
  ['an answer', { kind: 'user-answered', answer: 'Go on.', comments: ['m1'] }],
  ['a retry', { kind: 'retried' }],
];

for (const [what, said] of WORDS_OF_THE_USER) {
  test(`a Tech lead that stopped goes on after ${what} with the same round and note`, () => {
    const before = roleAfter(BEFORE_TECH_LEAD);
    const goesOn = roleAfter([...BEFORE_TECH_LEAD, { kind: 'stopped', soFar: soFarOf(before) }, said]);
    assert.deepEqual(goesOn, { ...before, answers: goesOn.answers, soFar: soFarOf(before) });
  });
}

test('a landing failure from before the comments is fixed when there is nothing else to change', () => {
  const events = [...LANDED_BEFORE_CI, { kind: 'landing-failed', failure: GATE_FAILED } as const, commented(BUTTON)];
  const { order, roleSteps } = goOn(events, NONE_TO_CHANGE);
  assert.deepEqual(order.slice(0, 3), ['tech-lead card r2', 'engineer card r1', 'reviewer card r1']);
  assert.equal(roleSteps[1].note?.reason, 'land-failed');
});

for (const [what, between] of [
  ['with nothing between', []],
  ['with a landing that passed between', [{ kind: 'ready-to-merge' }]],
] satisfies [string, CardEvent[]][]) {
  test(`comments that were never read are in the next note too, before the newer ones, ${what}`, () => {
    const events = [...LANDED_BEFORE_CI, commented(BUTTON), ...between, commented(JSON_FILE, README)];
    const step = roleAfter(events);
    assert.deepEqual(textsIn(step), [BUTTON.text, JSON_FILE.text, README.text]);
    assert.deepEqual(commentsToRead(events), [BUTTON, JSON_FILE, README]);
    const read = [...events, done(step)];
    assert.equal(commentsToRead(read), null);
    assert.deepEqual(openComments(read), [BUTTON, JSON_FILE, README], 'the set stays the same once it is answered');
  });
}

test('questions about the card from before the comments do not count after them', () => {
  const beforeCheck = READY.slice(
    0,
    READY.findLastIndex(({ kind }) => kind === 'round'),
  );
  const askedThreeTimes = [1, 2, 3].reduce((events: CardEvent[]): CardEvent[] => {
    const asked = [...events, asks(roleAfter(events), 'architect')];
    return [...asked, answers(roleAfter(asked)), { kind: 'scratch-cleared' }];
  }, beforeCheck);
  const finished = goOn(askedThreeTimes).events;
  const step = roleAfter([...finished, commented(BUTTON)]);
  assert.equal(roleAfter([...finished, commented(BUTTON), asks(step, 'architect')]).role, 'architect');
});

test('a second set of comments is a round of its own, and the first set is not in its note', () => {
  const first = goOn([...READY, commented(BUTTON)], NONE_TO_CHANGE);
  const step = roleAfter([...first.events, commented(JSON_FILE)]);
  assert.equal(nameOf(step), 'tech-lead card r3');
  assert.deepEqual(textsIn(step), [JSON_FILE.text]);
});

const FIRST_UNCLEAR: Script = { rounds: { 'tech-lead card r2': answersComments('no change', 'unclear') } };
const ASKED_ABOUT_JSON = goOn([...READY, commented(BUTTON, JSON_FILE)], FIRST_UNCLEAR).events;
const ANSWERED_JSON = [...ASKED_ABOUT_JSON, commented(README)];

test('an unclear comment never starts a round by itself', () => {
  assert.equal(commentsToRead(ASKED_ABOUT_JSON), null);
  assert.equal(openComments(ASKED_ABOUT_JSON), null);
  const redCi: CardEvent = { kind: 'landing-failed', failure: CI_FAILED };
  assert.equal(nameOf(roleAfter([...ASKED_ABOUT_JSON, redCi])), 'engineer card r1');
});

test('an unclear comment comes back before the new ones, with one number in the note, the report and the replies', () => {
  const step = roleAfter(ANSWERED_JSON);
  assert.deepEqual(textsIn(step), [JSON_FILE.text, README.text]);
  assert.deepEqual(commentsToRead(ANSWERED_JSON), [JSON_FILE, README]);
  const read = [...ANSWERED_JSON, done(step, answersComments('change', 'no change'))];
  assert.deepEqual(openComments(read), [JSON_FILE, README]);
  assert.deepEqual(
    changesToMake(read)?.changes.map(({ n, text }) => [n, text]),
    [[1, JSON_FILE.text]],
  );
});

test('a comment that stays unclear comes back in each round, and once it is decided no more', () => {
  const stillUnclear = goOn(ANSWERED_JSON, {
    rounds: { 'tech-lead card r3': answersComments('unclear', 'no change') },
  }).events;
  const askedAgain = [...stillUnclear, commented(BUTTON)];
  assert.deepEqual(commentsToRead(askedAgain), [JSON_FILE, BUTTON]);
  const decided = goOn(askedAgain, {
    rounds: { 'tech-lead card r4': answersComments('no change', 'no change') },
  }).events;
  assert.deepEqual(commentsToRead([...decided, commented(README)]), [README]);
});

test('several unclear comments come back in the order they were written, whatever the order of the answers', () => {
  const before = [...READY, commented(BUTTON, JSON_FILE, README)];
  const { comments } = answersComments('unclear', 'no change', 'unclear').fields ?? {};
  assert.ok(Array.isArray(comments));
  const read = [...before, done(roleAfter(before), { fields: { comments: comments.toReversed() } })];
  assert.deepEqual(commentsToRead([...read, commented(MOVE)]), [BUTTON, README, MOVE]);
});

test('comments are open until the pull request is ready to merge again', () => {
  const events = [...READY, commented(BUTTON)];
  const step = roleAfter(events);
  assert.equal(openComments(READY), null);
  assert.deepEqual(openComments(events), [BUTTON]);
  assert.deepEqual(openComments([...events, { kind: 'stopped', soFar: soFarOf(step) }]), [BUTTON]);
  assert.deepEqual(openComments([...events, done(step)]), [BUTTON]);
  assert.equal(openComments(goOn(events, NONE_TO_CHANGE).events), null);
});

const TWO_FAILED_LANDINGS = follow(twoTasks, { landings: [GATE_FAILED, GATE_FAILED] });

// No ready-to-merge before the comments: it would end the streak by itself, and hide a missing `commented` in streakOf.
test('after two failed landings and a decision, the first failed landing after the comments is a plain fix', () => {
  const failedTwice = TWO_FAILED_LANDINGS.events.slice(0, -1);
  assert.ok(failedTwice.some((event) => event.kind === 'round' && event.handoff.fields.answer !== undefined));
  const script = { rounds: { 'tech-lead card r3': answersComments('no change') }, landings: [GATE_FAILED] };
  const { order, roleSteps } = goOn([...failedTwice, commented(BUTTON)], script);
  assert.deepEqual(order.slice(0, 4), ['tech-lead card r3', 'clear-scratch', 'land', 'engineer card r3']);
  assert.deepEqual([roleSteps[1].note?.reason, roleSteps[1].decision], ['land-failed', null]);
});

const ONE_OF_THREE: Script = {
  rounds: { 'tech-lead card r2': answersComments('no change', 'change', 'unclear') },
};
const THREE_COMMENTED = [...READY, commented(BUTTON, JSON_FILE, README)];

test('one change among three goes to the Engineer alone, and then through every judge of the whole card', () => {
  const walk = goOn(THREE_COMMENTED, ONE_OF_THREE);
  assert.deepEqual(walk.order, [
    'tech-lead card r2',
    'engineer card r1',
    'reviewer card r1',
    'merge-base',
    'qa card r2',
    'clear-scratch',
    'check card r2',
    'land',
  ]);
  assert.deepEqual(stepNamed('engineer card r1', walk).note, {
    from: 'tech-lead',
    to: 'engineer',
    about: { role: null, task: 'card', round: 1 },
    reason: 'changes-requested',
    comments: [{ n: 2, author: 'ana', text: JSON_FILE.text, place: null, decided: 'what comes of comment 2' }],
  });
});

test('the changes to make are those of the newest set of comments, and stand at the report that asks for them', () => {
  const answered = [...THREE_COMMENTED, done(roleAfter(THREE_COMMENTED), ONE_OF_THREE.rounds?.['tech-lead card r2'])];
  assert.equal(changesToMake(THREE_COMMENTED), null);
  assert.deepEqual(changesToMake(answered), {
    at: answered.length - 1,
    changes: [{ n: 2, author: 'ana', text: JSON_FILE.text, place: null, decided: 'what comes of comment 2' }],
  });
  assert.equal(changesToMake([...answered, commented(BUTTON)]), null);
  assert.equal(changesToMake(goOn([...READY, commented(BUTTON)], NONE_TO_CHANGE).events), null);
});

for (const [what, earlier] of [
  ['with no earlier fix of the whole card', follow(twoTasks)],
  ['after an earlier fix of the whole card', follow(twoTasks, { landings: [GATE_FAILED] })],
  [
    'after an earlier round with nothing to fix',
    follow(twoTasks, { landings: [CI_FAILED], rounds: { 'engineer card r1': NOTHING_TO_FIX } }),
  ],
] satisfies [string, ReturnType<typeof follow>][]) {
  test(`the Reviewer gets the range of this round alone, ${what}`, () => {
    const { roleSteps } = goOn([...earlier.events, commented(BUTTON)]);
    const engineer = roleSteps.find(({ role }) => role === 'engineer');
    const reviewer = roleSteps.find(({ role }) => role === 'reviewer');
    assert.ok(engineer !== undefined && reviewer?.reviewed);
    const { startCommit, endCommit } = reviewer.reviewed;
    assert.deepEqual([startCommit, endCommit], [`before ${nameOf(engineer)}`, `after ${nameOf(engineer)}`]);
  });
}

const BEFORE_ENGINEER = [...BEFORE_TECH_LEAD, done(roleAfter(BEFORE_TECH_LEAD))];

test('the Engineer asks the Architect for a file, and goes on in the same round', () => {
  const before = roleAfter(BEFORE_ENGINEER);
  assert.equal(nameOf(before), 'engineer card r1');
  const asked = [...BEFORE_ENGINEER, asks(before, 'architect')];
  const goesOn = roleAfter([...asked, answers(roleAfter(asked))]);
  assert.equal(goesOn.answers.length, 1);
  assert.deepEqual(goesOn, { ...before, answers: goesOn.answers, soFar: soFarOf(before) });
});

for (const [what, said] of WORDS_OF_THE_USER) {
  test(`an Engineer that stopped on a comment goes on after ${what} with the same round and note`, () => {
    const before = roleAfter(BEFORE_ENGINEER);
    assert.equal(before.role, 'engineer');
    const goesOn = roleAfter([...BEFORE_ENGINEER, { kind: 'stopped', soFar: soFarOf(before) }, said]);
    assert.deepEqual(goesOn, { ...before, answers: goesOn.answers, soFar: soFarOf(before) });
  });
}

const FAILS_TWICE: Record<string, Script> = {
  'the Reviewer': {
    landings: [GATE_FAILED],
    rounds: { 'reviewer card r1': found(blockingFinding('R1')), 'reviewer card r2': STILL_R1 },
  },
  QA: { rounds: { 'qa card r1': testedAs('fail', 'pass'), 'qa card r2': testedAs('fail', 'pass') } },
  'the Check': { rounds: { 'check card r1': asksFor('tech-lead', 'K1'), 'check card r2': asksFor('tech-lead', 'K2') } },
};

// These hold even without `commented` in streakOf: each judge has passed before the card is finished.
for (const [judge, role, fails] of [
  ['the Reviewer', 'reviewer', found(blockingFinding('R1'))],
  ['QA', 'qa', testedAs('fail', 'pass')],
  ['the Check', 'check', asksFor('tech-lead', 'K1')],
] as const) {
  test(`after two failures by ${judge} and a decision, its first failure after the comments is a plain fix`, () => {
    const { events } = follow(twoTasks, FAILS_TWICE[judge]);
    assert.ok(events.some((event) => event.kind === 'round' && event.handoff.fields.answer !== undefined));
    const before = [...events, commented(BUTTON)];
    const judged = goOn(before).roleSteps.find((step) => step.role === role);
    assert.ok(judged !== undefined);
    const walk = goOn(before, { rounds: { [nameOf(judged)]: fails } });
    const [next] = orderAfter(nameOf(judged), walk);
    assert.match(next, /^engineer card /);
    assert.equal(stepNamed(next, walk).decision, null);
  });
}

test('after two failed landings and a decision, a change whose landing fails gets a plain fix', () => {
  const before = [...TWO_FAILED_LANDINGS.events.slice(0, -1), commented(BUTTON)];
  const walk = goOn(before, { landings: [GATE_FAILED] });
  const [next] = orderAfter('land', walk);
  assert.equal(next, 'engineer card r4');
  assert.equal(stepNamed(next, walk).decision, null);
});

test('three rounds of comments, each with a change, never ask the user', () => {
  let events = READY;
  for (const comment of [BUTTON, JSON_FILE, README]) {
    const walk = goOn([...events, commented(comment)]);
    assert.equal(walk.asked, null);
    assert.equal(walk.roleSteps.filter(({ role }) => role === 'engineer').length, 1);
    assert.deepEqual(textsIn(walk.roleSteps[1]), [comment.text]);
    events = walk.events;
  }
});

test('no finished task is opened again for a change', () => {
  const { roleSteps } = goOn([...READY, commented(BUTTON)]);
  assert.ok(roleSteps.some(({ role }) => role === 'engineer'));
  assert.deepEqual([...new Set(roleSteps.map(({ task }) => task))], ['card']);
});

test('the Engineer is said to be next while the Tech lead reads the comments', () => {
  const next = turnAfter({ plan: planWith(twoTasks), events: BEFORE_TECH_LEAD }, roleAfter(BEFORE_TECH_LEAD));
  assert.ok(next?.kind === 'run');
  assert.equal(nameOf(next), 'engineer card r1');
});

test('the Tech lead takes over nothing from a fix that had stopped before the comments came', () => {
  const failed: CardEvent[] = [...LANDED_BEFORE_CI, { kind: 'landing-failed', failure: GATE_FAILED }];
  const stopped: CardEvent = { kind: 'stopped', soFar: soFarOf(roleAfter(failed)) };
  const step = roleAfter([
    ...failed,
    stopped,
    { kind: 'user-answered', answer: 'Go on.', comments: ['m1'] },
    commented(BUTTON),
  ]);
  assert.equal(nameOf(step), 'tech-lead card r2');
  assert.deepEqual([step.answers, step.soFar], [[], null]);
});

const DOCS_READY = follow([], {}, [DOCS_ONLY]).events;
const onDocs = (before: readonly CardEvent[], script: Script = {}) => follow([], script, before);
const writerAfter = (events: readonly CardEvent[]): RoleStep => {
  const step = roleAfter(events, null);
  assert.equal(step.role, 'tech-writer');
  return step;
};
const NEEDS_CODE = { fields: { docs: 'none — it is code' }, ...found(blockingFinding('W1')) };

test('the Tech writer reads the comments of a docs-only Chore, and the Tech lead those of any other card', () => {
  assert.equal(commentReaderIn(DOCS_READY), 'tech-writer');
  assert.equal(commentReaderIn(READY), 'tech-lead');
  assert.equal(commentReaderIn([]), 'tech-lead');
});

test('comments on a docs-only Chore go to the Tech writer, with all of them in the note, and then to the Check', () => {
  const { order, roleSteps } = onDocs([...DOCS_READY, commented(BUTTON, JSON_FILE)]);
  assert.deepEqual(order, ['tech-writer card r2', 'merge-base', 'clear-scratch', 'check card r2', 'land']);
  assert.deepEqual(roleSteps[0].note, {
    from: 'user',
    to: 'tech-writer',
    about: { role: null, task: 'card', round: 2 },
    reason: 'changes-requested',
    comments: [
      { n: 1, author: 'junayed', text: BUTTON.text, place: BUTTON.place, decided: null },
      { n: 2, author: 'ana', text: JSON_FILE.text, place: null, decided: null },
    ],
  });
});

test('a comment that the Tech writer called unclear starts nothing by itself, and comes back before the next ones', () => {
  const { events } = onDocs([...DOCS_READY, commented(BUTTON, JSON_FILE)], {
    rounds: { 'tech-writer card r2': answersComments('change', 'unclear') },
  });
  assert.equal(commentsToRead(events), null);
  assert.deepEqual(textsIn(writerAfter([...events, commented(README)])), [JSON_FILE.text, README.text]);
});

for (const [what, said] of WORDS_OF_THE_USER) {
  test(`comments that need code ask the user, and after ${what} they are all in the next note`, () => {
    const asked = onDocs([...DOCS_READY, commented(BUTTON, JSON_FILE)], {
      rounds: { 'tech-writer card r2': NEEDS_CODE },
    });
    assert.deepEqual(asked.order, ['tech-writer card r2', 'ask-user']);
    assert.equal(asked.asked?.needsCode, true);
    assert.deepEqual(openComments(asked.events), [BUTTON, JSON_FILE], 'nobody has answered them');
    const goesOn = [...asked.events, said];
    const step = writerAfter(goesOn);
    assert.equal(nameOf(step), 'tech-writer card r3');
    assert.deepEqual(textsIn(step), [BUTTON.text, JSON_FILE.text]);
    assert.equal(onDocs(goesOn).order.at(-1), 'land');
    const again = onDocs(goesOn, { rounds: { 'tech-writer card r3': NEEDS_CODE } });
    assert.deepEqual(again.order, ['tech-writer card r3', 'ask-user']);
  });
}

test('red CI on a docs-only Chore is fixed before the comments that came after it are read', () => {
  const redCi: CardEvent = { kind: 'landing-failed', failure: CI_FAILED };
  const { order, roleSteps } = onDocs([...DOCS_READY.slice(0, -1), redCi, commented(BUTTON)]);
  assert.deepEqual(order.slice(0, 3), ['tech-writer card r2', 'tech-writer card r3', 'merge-base']);
  assert.deepEqual(
    roleSteps.slice(0, 2).map(({ note }) => note?.reason),
    ['ci-failed', 'changes-requested'],
  );
});

test('the Check is said to be next while the Tech writer reads the comments', () => {
  const events = [...DOCS_READY, commented(BUTTON)];
  assert.deepEqual(turnAfter({ plan: null, events }, writerAfter(events)), { kind: 'merge-base' });
});

const TASKS_BUILT = ['engineer 1 r1', 'reviewer 1 r1', 'engineer 2 r1', 'reviewer 2 r1'];
const TEAM_JUDGES = ['tech-writer card r3', 'merge-base', 'qa card r1', 'clear-scratch', 'check card r3', 'land'];

test('a change that the Tech writer made starts no Engineer once docs-only is off', () => {
  const changed = onDocs([...DOCS_READY, commented(BUTTON)]).events.slice(0, -1);
  const { order } = goOn([...changed, LEFT]);
  assert.deepEqual(order, ['architect card r1', 'tech-lead card r1', ...TASKS_BUILT, ...TEAM_JUDGES]);
});

test('comments from before docs-only came off go to the Tech lead after the plan, and are part of it', () => {
  const walk = goOn([...DOCS_READY, commented(BUTTON), LEFT]);
  assert.deepEqual(walk.order.slice(0, 7), [
    'architect card r1',
    'tech-lead card r1',
    'tech-lead card r2',
    ...TASKS_BUILT,
  ]);
  assert.deepEqual(textsIn(stepNamed('tech-lead card r2', walk)), [BUTTON.text]);
  assert.deepEqual(
    walk.order.filter((name) => name.startsWith('engineer card')),
    [],
  );
});

test('a comment from after docs-only came off, that asks for a change, goes to the Engineer', () => {
  const { events } = goOn([...DOCS_READY, commented(BUTTON), LEFT]);
  const { order } = goOn([...events, commented(JSON_FILE)]);
  assert.deepEqual(order.slice(0, 2), ['tech-lead card r3', 'engineer card r1']);
});
