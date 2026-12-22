import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DOCS_ONLY } from '../lib/team/core/decisions/pipeline.ts';
import type { CardFacts, SessionEnd } from '../lib/team/core/decisions/types.ts';
import { BUILT, DOCUMENTED, done, PLANNED, TASK_3 } from './helpers/team-cards.ts';
import { answered, assertBlocks, CLAIMED, kinds, MOVED_TO_READY, sessionOf, textOf } from './helpers/team-decision.ts';
import {
  answers,
  asks,
  change,
  crash,
  finish,
  getsStuck,
  openScene,
  play,
  readBy,
  reports,
  workerIn,
  writes,
  type Scene,
} from './helpers/team-scene.ts';

const NO_DATABASE = 'the database never started';
const SAME_FUNCTION = 'tasks 2 and 3 both change the same function';
const USAGE_LIMIT: SessionEnd = { kind: 'usage-limit', resetsAt: null };
const TO_ENGINEER = ['from: watcher', 'to: engineer', 'about: engineer, task 1, round 1'];
const GOT_STUCK = ['Retry:', ...TO_ENGINEER, 'attempt: 1 of 2', 'why: got stuck on "pnpm test": no database'];
const WAYS_ON = [MOVED_TO_READY, answered('go on')];

const building = (): Scene => openScene({ handoffs: PLANNED });
const testing = (): Scene => play(openScene({ handoffs: DOCUMENTED }), { kind: 'base-merged' });
const investigating = (from = building()): Scene => finish(from, getsStuck);
const secondFault = (): Scene => {
  const fixing = finish(investigating(), reports('B', 'the port is never read'));
  return finish(investigating(finish(fixing, writes())), reports('B', 'the port is still not read'));
};
const thirdFault = (): Scene => {
  const fixing = finish(secondFault(), answers('read it in main'));
  return finish(investigating(finish(fixing, writes())), reports('B', 'the port is read too late'));
};

function commentsOf({ last }: Scene): string[] {
  return last.actions.flatMap((action) => (action.kind === 'comment' ? [action.text] : []));
}

test('a stuck role starts the Investigator, which is told the command and the error', () => {
  const investigation = investigating(openScene({ handoffs: PLANNED, labels: ['role:engineer'] }));
  assert.equal(workerIn(investigation), 'investigator card r1');
  assert.deepEqual(readBy(investigation), [
    'Investigate:',
    'from: watcher',
    'to: investigator',
    'about: engineer, task 1, round 1',
    'problem: The Engineer got stuck on "pnpm test": no database',
  ]);
  assert.deepEqual(kinds(investigation.last), ['comment', 'unlabel', 'label', 'start']);
});

test('a broken tool goes to the user with its cause, and no AI touches it', () => {
  const blocked = finish(investigating(), reports('A', NO_DATABASE));
  assert.ok(!kinds(blocked.last).includes('pause'));
  assert.equal(
    textOf(blocked.last, 'block'),
    [
      'from: watcher',
      'to: user',
      'about: engineer, task 1, round 1',
      `A tool is broken: ${NO_DATABASE}`,
      'What you can do:',
      '  A: repair the tool, then move the card to Ready (recommended)',
      '  B: comment "Answer: ..." to say what to do instead',
      '  C: move the card to Backlog to leave it for later',
    ].join('\n'),
  );
});

test('a tool broken for every card says why on the card', () => {
  const blocked = finish(investigating(), reports('A', NO_DATABASE, { affects: 'every card' }));
  assert.deepEqual(kinds(blocked.last).slice(-2), ['pause', 'block']);
  const reason = `A tool is broken for every card: ${NO_DATABASE}`;
  assert.deepEqual(blocked.last.actions.at(-2), { kind: 'pause', until: null, reason });
  assertBlocks(blocked.last, new RegExp(`^${reason}\nThe watcher is paused, so no card goes on\\.$`, 'm'));
});

test('a tool broken for every card pauses the watcher once, even when the Investigator hit a limit', () => {
  const report = reports('A', NO_DATABASE, { affects: 'every card' });
  const blocked = finish(investigating(), report, { end: { kind: 'usage-limit', resetsAt: 5 } });
  const pauses = blocked.last.actions.filter(({ kind }) => kind === 'pause');
  assert.deepEqual(pauses, [{ kind: 'pause', until: null, reason: `A tool is broken for every card: ${NO_DATABASE}` }]);
});

test('once the tool works, the stuck role goes on, told why it stopped and what the user said', () => {
  const blocked = finish(investigating(), reports('A', NO_DATABASE));
  assert.deepEqual(readBy(play(blocked, MOVED_TO_READY)), GOT_STUCK);
  assert.deepEqual(readBy(play(blocked, answered('it runs now'))), [
    ...GOT_STUCK,
    '',
    'Answer:',
    'from: user',
    'to: engineer',
    'about: task 1, round 1',
    'question:',
    `- A tool is broken: ${NO_DATABASE}`,
    '- A: repair the tool, then move the card to Ready (recommended)',
    '- B: comment "Answer: ..." to say what to do instead',
    '- C: move the card to Backlog to leave it for later',
    'answer: it runs now',
  ]);
});

test('a stuck Engineer whose product is at fault is replaced by a round that has the cause', () => {
  const fixing = finish(investigating(), reports('B', 'the port is never read'));
  assert.equal(workerIn(fixing), 'engineer 1 r1');
  assert.deepEqual(readBy(fixing), [
    ...GOT_STUCK,
    '',
    'Fault found:',
    'from: investigator',
    'to: engineer',
    'about: task 1, round 1',
    'cause: the port is never read',
    'evidence:',
    '- src/token.ts:12 — it is there',
  ]);
  assert.equal(workerIn(finish(fixing, writes())), 'reviewer 1 r1');
});

test('a product at fault while QA is stuck gets an Engineer round and a review, and then QA again', () => {
  const fixing = finish(investigating(testing()), reports('B', 'the port is never read'));
  assert.equal(workerIn(fixing), 'engineer card r1');
  assert.equal(readBy(fixing)[0], 'Fault found:');
  const reviewed = finish(finish(fixing, writes()), writes());
  assert.deepEqual(kinds(reviewed.last).at(-1), 'merge-base');
  assert.equal(workerIn(play(reviewed, { kind: 'base-merged' })), 'qa card r1');
});

test('an answer QA had before it got stuck is there when QA starts again, and only there', () => {
  const asked = finish(testing(), asks('architect', 'Which browser?'));
  const fixing = finish(investigating(finish(asked, answers('Firefox'))), reports('B', 'the port is never read'));
  assert.doesNotMatch(readBy(fixing).join('\n'), /Firefox/);
  const reviewing = finish(fixing, writes());
  assert.doesNotMatch(readBy(reviewing).join('\n'), /Firefox/);
  const qa = play(finish(reviewing, writes()), { kind: 'base-merged' });
  assert.equal(readBy(qa).filter((line) => line === 'answer: Firefox').length, 1);
  assert.deepEqual(qa.last.counters.answersForLater, []);
});

test('an answer kept for the Reviewer of one task is not read by the Reviewer of another', () => {
  const reviewing = openScene({ handoffs: BUILT.slice(0, -1) });
  const asked = finish(finish(reviewing, asks('architect', 'Which rule?')), answers('the short one'));
  const fixing = finish(investigating(asked), reports('B', 'the port is never read'));
  const plan = [TASK_3, ...(fixing.facts.plan ?? [])];
  const other = finish(finish(change(fixing, { plan }), writes()), writes());
  assert.equal(workerIn(other), 'reviewer 3 r1');
  assert.doesNotMatch(readBy(other).join('\n'), /the short one/);
  const own = finish(other, writes());
  assert.equal(workerIn(own), 'reviewer 2 r2');
  assert.ok(readBy(own).includes('answer: the short one'));
});

test('an answer the Engineer had before it got stuck is above the fault it fixes', () => {
  const asked = finish(building(), asks('architect', 'Own file?'));
  const fixing = finish(investigating(finish(asked, answers('yes'))), reports('B', 'the port is never read'));
  assert.equal(readBy(fixing).filter((line) => line === 'answer: yes').length, 1);
});

test('a second fault on the card goes to the Tech lead, whose decision reaches the Engineer above the fault', () => {
  const asked = secondFault();
  assert.equal(workerIn(asked), 'tech-lead card r2');
  const why = 'the product is at fault again after a fix: the port is still not read';
  assert.deepEqual(readBy(asked), [
    'Decision needed:',
    'from: watcher',
    'to: tech-lead',
    'about: engineer, task 1, round 2',
    `why: ${why}`,
  ]);
  assert.match(commentsOf(asked)[1], /^Watcher asked the Tech lead to decide: the product is at fault again/);
  const fixing = finish(asked, answers('read it in main'));
  assert.equal(workerIn(fixing), 'engineer 1 r2');
  assert.deepEqual(readBy(fixing).slice(0, 8), [
    'Answer:',
    'from: tech-lead',
    'to: engineer',
    'about: task 1, round 2',
    `question: ${why}`,
    'answer: read it in main',
    '',
    'Fault found:',
  ]);
});

test('the Reviewer of a fault that was decided reads the decision too, until the review is clean', () => {
  const reviewing = finish(finish(secondFault(), answers('read it in main')), writes());
  assert.equal(workerIn(reviewing), 'reviewer 1 r2');
  assert.ok(readBy(reviewing).includes('answer: read it in main'));
  assert.deepEqual(finish(reviewing, writes()).last.counters.loopDecisions, []);
});

test('a third fault goes to the user, and both a move and an answer start the Engineer', () => {
  const blocked = thirdFault();
  assertBlocks(
    blocked.last,
    /^You need to decide, because the product is at fault again after a decision: the port is/m,
  );
  assertBlocks(blocked.last, /A: comment "Answer: ..." to tell the Engineer how to settle it \(recommended\)/);
  for (const event of WAYS_ON) {
    const again = play(blocked, event);
    assert.equal(workerIn(again), 'engineer 1 r3');
    assert.ok(readBy(again).includes('Fault found:'));
  }
});

test('the first fault after the user has answered gets an Engineer round again', () => {
  const answeredThird = finish(play(thirdFault(), answered('go on')), writes());
  assert.equal(workerIn(finish(investigating(answeredThird), reports('B', 'the port is taken'))), 'engineer 1 r4');
});

const DOCS_CHORE: Partial<CardFacts> = { type: 'chore', labels: [DOCS_ONLY], plan: null };
const askedArchitect = (): Scene => finish(building(), asks('architect', 'Own file?'));
const faultsNoEngineerFixes: [string, () => Scene, string, RegExp][] = [
  ['before there is a plan', () => openScene({ plan: null }), 'architect card r1', /the card has no plan yet/],
  ['on a docs-only Chore', () => openScene(DOCS_CHORE), 'tech-writer card r1', /this Chore is docs-only/],
  ['while another role waits', askedArchitect, 'architect card r2', /another role is waiting/],
];
for (const [when, open, stuck, reason] of faultsNoEngineerFixes) {
  test(`a product fault ${when} goes to the user, and the stuck role goes on afterwards`, () => {
    const blocked = finish(investigating(open()), reports('B', 'the port is never read'));
    assertBlocks(blocked.last, /^The product is at fault: the port is never read$/m);
    assertBlocks(blocked.last, reason);
    for (const event of WAYS_ON) assert.equal(workerIn(play(blocked, event)), stuck);
  });
}

test('a needed decision goes to the role the Investigator names, and its answer to the stuck role', () => {
  const asked = finish(investigating(), reports('C', SAME_FUNCTION, { ask: 'tech-lead' }));
  assert.equal(workerIn(asked), 'tech-lead card r2');
  assert.deepEqual(readBy(asked), [
    'Decision needed:',
    'from: watcher',
    'to: tech-lead',
    'about: engineer, task 1, round 1',
    `why: ${SAME_FUNCTION}`,
  ]);
  const again = finish(asked, answers('task 2 goes first'));
  assert.match(commentsOf(again)[1], /^Tech lead answered the Eng/);
  assert.deepEqual(readBy(again), [
    ...GOT_STUCK,
    '',
    'Answer:',
    'from: tech-lead',
    'to: engineer',
    'about: task 1, round 1',
    `question: ${SAME_FUNCTION}`,
    'answer: task 2 goes first',
  ]);
});

test('a decision that only a waiting role could make goes to the user', () => {
  const blocked = finish(investigating(askedArchitect()), reports('C', SAME_FUNCTION, { ask: 'architect' }));
  assertBlocks(blocked.last, new RegExp(`^A decision is needed: ${SAME_FUNCTION}$`, 'm'));
  assertBlocks(blocked.last, /^This was for the Architect, but the Architect is itself waiting for an answer, so/m);
  for (const event of WAYS_ON) assert.equal(workerIn(play(blocked, event)), 'architect card r2');
});

test('a decision after two hops goes to the user', () => {
  const chain = finish(askedArchitect(), asks('researcher', 'Which queue?'));
  const blocked = finish(investigating(chain), reports('C', SAME_FUNCTION, { ask: 'tech-lead' }));
  assertBlocks(blocked.last, /but 2 roles are already waiting for an answer, so it comes to you/);
});

test('an asker still gets its answer after the role it asked was stuck', () => {
  const blocked = finish(investigating(askedArchitect()), reports('A', NO_DATABASE));
  const architect = play(blocked, MOVED_TO_READY);
  assert.ok(readBy(architect).includes('question: Own file?'));
  const engineer = finish(architect, answers('yes'));
  assert.equal(workerIn(engineer), 'engineer 1 r1');
  assert.deepEqual(readBy(engineer).slice(-2), ['question: Own file?', 'answer: yes']);
});

test('a role stuck again after an investigation goes to the user with the cause that was found', () => {
  const asked = finish(investigating(), reports('C', SAME_FUNCTION, { ask: 'tech-lead' }));
  const blocked = finish(finish(asked, answers('task 2 goes first')), getsStuck);
  assertBlocks(blocked.last, /^The Engineer got stuck on "pnpm test": no database$/m);
  assertBlocks(blocked.last, new RegExp(`^The Investigator had already found: ${SAME_FUNCTION}$`, 'm'));
  assertBlocks(finish(play(blocked, MOVED_TO_READY), getsStuck).last, /had already found/);
  const again = finish(play(blocked, answered('go on')), getsStuck);
  assert.equal(workerIn(again), 'investigator card r1');
});

test('a Tech lead that plans again while it answers does not make room for another investigation', () => {
  const asked = finish(investigating(), reports('C', SAME_FUNCTION, { ask: 'tech-lead' }));
  const again = finish(asked, writes({ ...PLANNED[1].fields, answer: 'planned again' }));
  assertBlocks(finish(again, getsStuck).last, /had already found/);
});

test('a root cause that is found does not make room for another investigation', () => {
  const asked = finish(openScene({ type: 'bug', plan: null }), asks('architect', 'Which module?'));
  const mended = play(finish(investigating(asked), reports('A', NO_DATABASE)), MOVED_TO_READY);
  const rootCause = writes();
  const planning = finish(finish(mended, answers('the export')), rootCause);
  assert.equal(workerIn(planning), 'tech-lead card r1');
  assertBlocks(finish(planning, getsStuck).last, /had already found/);
});

test('a role stuck after a step was done is investigated', () => {
  const fixing = finish(investigating(), reports('B', 'the port is never read'));
  assert.equal(workerIn(investigating(finish(fixing, writes()))), 'investigator card r1');
});

const investigations: [string, () => Scene, string][] = [
  ['of a stuck role', investigating, 'investigator card r1'],
  ['of a bug', () => openScene({ type: 'bug', plan: null }), 'investigator card r1'],
];
for (const [what, open, worker] of investigations) {
  test(`an Investigator stuck in an investigation ${what} goes to the user, and tries again afterwards`, () => {
    const blocked = finish(open(), getsStuck);
    assertBlocks(blocked.last, /^The Investigator got stuck on "pnpm test": no database$/m);
    for (const event of WAYS_ON) assert.equal(workerIn(play(blocked, event)), worker);
  });
}

test('an Investigator that crashes is tried once more, and then goes to the user', () => {
  const second = crash(investigating());
  assert.ok(readBy(second).includes('problem: The Engineer got stuck on "pnpm test": no database'));
  const blocked = crash(second);
  assertBlocks(blocked.last, /tries of the Investigator failed/);
  const again = finish(play(blocked, MOVED_TO_READY), reports('A', NO_DATABASE));
  assert.equal(workerIn(play(again, MOVED_TO_READY)), 'engineer 1 r1');
});

test('an Investigator that asks gets its answer and then reports', () => {
  const asked = finish(investigating(), asks('researcher', 'Is it known?'));
  const back = finish(asked, writes());
  assert.equal(workerIn(back), 'investigator card r1');
  assertBlocks(finish(back, reports('A', NO_DATABASE)).last, /A tool is broken/);
});

test('a role stuck at a usage limit is investigated once the card is claimed again', () => {
  const paused = finish(building(), getsStuck, { end: USAGE_LIMIT });
  assert.equal(kinds(paused.last).at(-1), 'pause');
  assert.equal(workerIn(play(paused, CLAIMED)), 'investigator card r1');
});

const reportsAtALimit: [string, Parameters<typeof reports>, string][] = [
  ['a fault', ['B', 'the port is never read'], 'engineer 1 r1'],
  ['a decision', ['C', SAME_FUNCTION, { ask: 'architect' }], 'architect card r2'],
];
for (const [what, report, worker] of reportsAtALimit) {
  test(`a report of ${what} at a usage limit is acted on once the card is claimed again`, () => {
    const paused = finish(investigating(), reports(...report), { end: USAGE_LIMIT });
    assert.equal(kinds(paused.last).at(-1), 'pause');
    assert.equal(workerIn(play(paused, CLAIMED)), worker);
  });
}

for (const [what, written] of [
  ['stuck', getsStuck],
  ['a question', asks('architect', 'Own file?')],
] as const) {
  test(`a session the watcher stopped by itself that wrote ${what} starts again on the same try`, () => {
    const second = crash(building());
    const again = finish(second, written, { end: { kind: 'stopped' }, savedCommit: 'saved1' });
    assert.equal(workerIn(again), 'engineer 1 r1');
    assert.match(
      readBy(again).join('\n'),
      /^attempt: 2 of 2\nwhy: stopped by the watcher, after it .*crashed: killed$/m,
    );
    assert.ok(readBy(again).includes('saved work: saved1'));
    assert.equal(again.last.counters.failures.length, 1);
  });
}

test('a stuck role that saved its own work is told which commit has it', () => {
  const investigation = finish(building(), (session) => ({ ...getsStuck(session), commit: 'saved2' }));
  const again = play(finish(investigation, reports('A', NO_DATABASE)), MOVED_TO_READY);
  assert.ok(readBy(again).includes('saved work: saved2'));
});

test('a Reviewer stuck on a product fault is followed by the next Engineer round, and then reviews that', () => {
  const reviewing = openScene({ handoffs: [...PLANNED, done('engineer', 1, 1)] });
  const fixing = finish(investigating(reviewing), reports('B', 'the port is never read'));
  assert.equal(workerIn(fixing), 'engineer 1 r2');
  assert.equal(sessionOf(fixing.last).model, 'Sonnet');
  assert.equal(workerIn(finish(fixing, writes())), 'reviewer 1 r2');
});

test('a fault found while the card has cost its limit waits for the limit to be raised', () => {
  const investigation = investigating(openScene({ handoffs: BUILT }));
  const broke = change(investigation, { costUsd: 5, costLimitUsd: 5 });
  const blocked = finish(broke, reports('B', 'the port is never read'));
  assertBlocks(blocked.last, /its limit is/);
  assert.equal(workerIn(play(change(blocked, { costLimitUsd: null }), MOVED_TO_READY)), 'engineer card r1');
});
