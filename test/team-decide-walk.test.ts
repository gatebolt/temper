import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../lib/team/core/decisions/decide.ts';
import { nextAction } from '../lib/team/core/decisions/next-action.ts';
import { DOCS_ONLY } from '../lib/team/core/decisions/pipeline.ts';
import { NEW_CARD, type CardFacts, type Counters, type Event } from '../lib/team/core/decisions/types.ts';
import type { CardType, Finding } from '../lib/team/core/types.ts';
import { BUILT, card, COUNTERS, DOCUMENTED, done, PLANNED, R1, TESTED, W1 } from './helpers/team-cards.ts';
import {
  answered,
  assertBlocks,
  assertWaits,
  CLAIMED,
  CLOSED,
  decided,
  ENGINEER,
  ENGINEER_DONE,
  ENGINEER_RUNNING,
  kinds,
  MOVED_TO_READY,
  PARKED,
  sessionOf,
  textOf,
} from './helpers/team-decision.ts';
import { finish, openScene, play, writes } from './helpers/team-scene.ts';
import {
  ENGINEER_PLAN,
  WAITING,
  endOf,
  exampleText,
  handoffOf,
  SETTINGS,
  startedIn,
  walk,
} from './helpers/team-walk.ts';

const ANSWERED = answered('pg-boss');
const WHOLE_TEAM = 'architect tech-lead engineer reviewer tech-writer qa check';
const teams: [CardType, string][] = [
  ['story', WHOLE_TEAM],
  ['improvement', WHOLE_TEAM],
  ['chore', WHOLE_TEAM],
  ['bug', WHOLE_TEAM.replace('architect', 'investigator')],
];
for (const [type, roles] of teams) {
  test(`a ${type} goes from claim to landing`, () => {
    const walked = walk(type);
    assert.equal(walked.roles.join(' '), roles);
    assert.deepEqual(kinds(walked.last).at(-1), 'ready-to-land');
  });
}

test('a docs-only Chore goes from claim to landing with only the Tech writer and the Check', () => {
  const walked = walk('chore', { facts: { labels: [DOCS_ONLY], qaFile: 'missing' } });
  assert.equal(walked.roles.join(' '), 'tech-writer check');
  assert.equal(kinds(walked.last).at(-1), 'ready-to-land');
});

test('a Bug whose structure changes also gets the Architect', () => {
  const rootCause = exampleText('investigator', 0).replace('structure: no', 'structure: yes');
  const { roles } = walk('bug', { handoffs: { investigator: [rootCause] } });
  assert.equal(roles.join(' '), `investigator ${WHOLE_TEAM}`);
});

test('a card whose QA file comes from another card lands without QA', () => {
  assert.equal(
    walk('story', { facts: { qaFile: { comesFrom: 'KAN-9' } } }).roles.join(' '),
    WHOLE_TEAM.replace(' qa', ''),
  );
});

test('a researched Spike is Blocked for the user, with the options and the recommendation', () => {
  const { roles, last } = walk('spike', { facts: { qaFile: 'missing' } });
  assert.deepEqual(roles, ['researcher']);
  assert.equal(
    textOf(last, 'block'),
    [
      'from: researcher',
      'to: user',
      'about: the whole card, round 1',
      'Compared two job queues, and pg-boss fits best because it needs no new service.',
      'options:',
      '- BullMQ, which adds Redis to run and watch',
      '- pg-boss, which keeps its jobs in the Postgres we run already',
      'recommendation: pg-boss, since it adds no new service',
      'What you can do:',
      '  A: comment "Answer: ..." with the option you choose (recommended)',
      '  B: move the card to Backlog to leave it for later',
    ].join('\n'),
  );
});

test('an answer to a researched Spike is shown on the card and finishes it', () => {
  const { facts, last } = walk('spike');
  const { actions, counters } = decide(facts, last.counters, ANSWERED, SETTINGS);
  assert.deepEqual(actions, [{ kind: 'comment', text: 'User answered the Researcher: pg-boss' }, { kind: 'done' }]);
  assert.equal(counters.closed, true);
});

for (const event of [ANSWERED, CLAIMED, MOVED_TO_READY, PARKED, CLOSED]) {
  test(`a finished Spike that is ${event.kind} changes nothing`, () => {
    const { facts, last } = walk('spike');
    const { counters } = decide(facts, last.counters, ANSWERED, SETTINGS);
    assertWaits(decide(facts, counters, event, SETTINGS), counters, /finished/);
  });
}

test('an answer to another note leaves the question of a Spike open', () => {
  const end = { kind: 'no-access', error: 'the login expired' } as const;
  const loggedOut = finish(openScene({ type: 'spike', plan: null }), writes(), { end });
  assertBlocks(loggedOut.last, /lost access to Claude/);
  const asked = play(loggedOut, answered('logged in again'));
  assertBlocks(asked.last, /^from: researcher$/m);
  assert.equal(textOf(asked.last, 'comment'), "No role was waiting for the user's answer: logged in again");
  assert.deepEqual(kinds(play(asked, answered('pg-boss', '2026-12-22T12:00:00Z')).last), ['comment', 'done']);
});

test('a card has the base merged in before QA, and QA starts after it', () => {
  const { decisions } = walk('story');
  const merge = decisions.findIndex((decision) => kinds(decision).includes('merge-base'));
  assert.deepEqual(decisions[merge].actions.slice(-2), [
    { kind: 'unlabel', name: 'role:tech-writer' },
    { kind: 'merge-base' },
  ]);
  assert.equal(startedIn(decisions[merge + 1])?.role, 'qa');
});

test('a card that lands carries every review and check', () => {
  const landed = walk('story').last.actions.at(-1);
  assert.ok(landed?.kind === 'ready-to-land');
  assert.match(landed.reviewRecord, /Reviewer \(task 1, round 1\): clean/);
  assert.match(landed.reviewRecord, /minor: C1 the export button has no hover text/);
});

test('no decision starts two sessions, and each ended session gets one comment', () => {
  const { decisions, sessions } = walk('story');
  const all = decisions.flatMap(({ actions }) => actions);
  assert.equal(Math.max(...decisions.map((decision) => kinds(decision).filter((kind) => kind === 'start').length)), 1);
  assert.equal(all.filter(({ kind }) => kind === 'comment').length, sessions.length);
});

test('the comment of an ended session gives its summary, cost and the card total', () => {
  const { decisions } = walk('story');
  assert.equal(
    textOf(decisions[2], 'comment'),
    [
      'Tech lead (the whole card, round 1) finished: Planned the export as two tasks, worth 3 points.',
      'Model: Opus. Reason: The card has no plan yet.',
      'Cost: $0.50. Card total: $1.00.',
    ].join('\n'),
  );
});

test('the comment of an Engineer shows its model with the reason of the plan', () => {
  const { decisions } = walk('story');
  assert.equal(
    textOf(decisions[3], 'comment').split('\n')[1],
    'Model: Haiku. Reason: Task 1 is next in the plan. The plan chose Haiku: one file.',
  );
});

test('a landed card keeps its own labels, points and tasks, and no role', () => {
  const { facts } = walk('story', { facts: { labels: ['type:story'] } });
  assert.deepEqual(facts.labels, ['type:story', 'points:3', 'tasks:1/1']);
});

test('the role label names whoever works, the Investigator too', () => {
  assert.deepEqual(decided(CLAIMED, { type: 'bug', plan: null, labels: ['role:check'] }).actions.slice(0, 2), [
    { kind: 'unlabel', name: 'role:check' },
    { kind: 'label', name: 'role:investigator' },
  ]);
});

test('each review covers all unreviewed work, and none of the commits that a merge of the base brought in', () => {
  const blockingCheck = exampleText('check', 0)
    .replace('verdict: clean', 'verdict: blocking\nask: architect')
    .replace('minor: C1', 'blocking: C1 lib/export/rows.ts:8');
  const { roles, sessions } = walk('story', {
    handoffs: {
      'tech-writer': [exampleText('tech-writer', 0), exampleText('tech-writer', 2)],
      check: [blockingCheck, exampleText('check', 1)],
    },
  });
  assert.equal(
    roles.join(' '),
    'architect tech-lead engineer reviewer tech-writer engineer reviewer tech-writer qa check engineer reviewer qa check',
  );
  assert.deepEqual(
    sessions.filter(({ role }) => role === 'reviewer').map(({ reviewRange }) => reviewRange),
    ['head0..head3', 'head3..head6', 'head6-merged..head11'],
  );
});

test('a card with two tasks has each built and reviewed in order, over its own commits only', () => {
  const { sessions } = walk('story', { plan: card().plan });
  assert.deepEqual(
    sessions.slice(2, 6).map(({ role, task, reviewRange }) => [role, task, reviewRange]),
    [
      ['engineer', 1, null],
      ['reviewer', 1, 'head0..head3'],
      ['engineer', 2, null],
      ['reviewer', 2, 'head3..head5'],
    ],
  );
  assert.equal(sessions[6].role, 'tech-writer');
});

test('the review of a card fix covers the commits of a session that died before it', () => {
  const handoffs = [...BUILT, done('tech-writer', 'card', 1, undefined, [W1])];
  const first = decided(MOVED_TO_READY, { handoffs, headCommit: 'before-fix' });
  const second = decided(endOf(sessionOf(first), null), { handoffs, headCommit: 'half-done' }, first.counters);
  const fix = { ...done('engineer', 'card', 1), sessionId: sessionOf(second).sessionId };
  const reviewed = decided(endOf(sessionOf(second), fix), { handoffs, headCommit: 'fixed' }, second.counters);
  assert.equal(sessionOf(reviewed).reviewRange, 'before-fix..fixed');
});

test('a blocking review of a card fix keeps its start, and a clean one ends it', () => {
  const reviewer = { ...ENGINEER_PLAN, role: 'reviewer', task: 'card', sessionId: 's-reviewer' } as const;
  const handoffs = [...BUILT, done('tech-writer', 'card', 1, undefined, [W1]), done('engineer', 'card', 1)];
  const startAfter = (findings: Finding[]): string | undefined => {
    const review = { ...done('reviewer', 'card', 1, undefined, findings), sessionId: reviewer.sessionId };
    const ended = decided(endOf(reviewer, review), { handoffs }, { ...COUNTERS, running: reviewer });
    return ended.counters.taskStarts.card;
  };
  assert.equal(startAfter([R1]), COUNTERS.taskStarts.card);
  assert.equal(startAfter([]), undefined);
});

test('a second review of a task still starts at its first commit', () => {
  const { sessions } = walk('story', {
    handoffs: {
      engineer: [exampleText('engineer', 0), exampleText('engineer', 2)],
      reviewer: [exampleText('reviewer', 0), exampleText('reviewer', 1)],
    },
  });
  const ranges = sessions.filter(({ role }) => role === 'reviewer').map(({ reviewRange }) => reviewRange);
  assert.deepEqual(ranges, ['head0..head3', 'head0..head5']);
});

const AT_LIMIT: Partial<CardFacts> = { costUsd: 5, costLimitUsd: 5 };

test('a card at its cost limit is Blocked before the next session, saying what it cost', () => {
  const decision = decided(CLAIMED, AT_LIMIT);
  assertBlocks(decision, /cost \$5\.00.*limit is \$5\.00/);
  assert.match(textOf(decision, 'block'), /^about: architect, the whole card, round 1$/m);
  assert.equal(decision.counters.running, null);
});

test('a card under its cost limit goes on', () => {
  assert.equal(startedIn(decided(CLAIMED, { costUsd: 4.99, costLimitUsd: 5 }))?.role, 'architect');
});

test('a waiting session stays waiting at the cost limit, and starts once the limit is raised', () => {
  const blocked = decided(MOVED_TO_READY, AT_LIMIT, WAITING);
  assertBlocks(blocked, /limit/);
  assert.deepEqual(blocked.counters.waiting, WAITING.waiting);
  const raised = decided(MOVED_TO_READY, { ...AT_LIMIT, costLimitUsd: 10 }, blocked.counters);
  assert.partialDeepStrictEqual(startedIn(raised), ENGINEER_PLAN);
  assert.deepEqual(raised.counters.waiting, []);
});

test('a card that needs QA is Blocked when claimed if the repo has no QA file', () => {
  assertBlocks(decided(CLAIMED, { qaFile: 'missing', plan: null }), /no QA file/);
});

test('a QA file that goes missing later gives the same note', () => {
  const late = nextAction(card({ handoffs: DOCUMENTED, qaFile: 'missing' }), COUNTERS);
  assert.equal(textOf(late, 'block'), textOf(decided(CLAIMED, { qaFile: 'missing' }), 'block'));
});

for (const event of [CLAIMED, MOVED_TO_READY]) {
  test(`a card ${event.kind} still waits on a Blocked card`, () => {
    assertWaits(decided(event, { dependsOnBlocked: true, qaFile: 'missing' }), NEW_CARD, /Blocked/);
  });

  test(`a card ${event.kind} waits while a session runs`, () => {
    assertWaits(decided(event, { qaFile: 'missing' }, ENGINEER_RUNNING), ENGINEER_RUNNING, /running/);
  });
}

test('a merged base starts nothing while a session runs', () => {
  assertWaits(
    decided({ kind: 'base-merged' }, { handoffs: DOCUMENTED }, ENGINEER_RUNNING),
    ENGINEER_RUNNING,
    /running/,
  );
});

test('a second end of one session changes nothing', () => {
  const ended = endOf(ENGINEER, ENGINEER_DONE);
  const first = decided(ended, { handoffs: PLANNED }, ENGINEER_RUNNING);
  assert.equal(startedIn(first)?.role, 'reviewer');
  const handoffs = [...PLANNED, ENGINEER_DONE];
  assertWaits(decided(ended, { handoffs }, first.counters), first.counters, /s-engineer/);
});

test('the end of a session nobody started changes nothing', () => {
  assertWaits(decided(endOf(ENGINEER, ENGINEER_DONE)), NEW_CARD, /s-engineer/);
});

test('a good handoff counts even when the session then died', () => {
  const died: Event = { ...endOf(ENGINEER, ENGINEER_DONE), end: { kind: 'died', error: 'killed' } };
  const decision = decided(died, { handoffs: PLANNED }, ENGINEER_RUNNING);
  assert.equal(startedIn(decision)?.role, 'reviewer');
  assert.match(textOf(decision, 'comment'), /^Engineer \(task 1, round 1\) finished: /);
});

test('a handoff the caller has already added is not counted twice', () => {
  const blocking = { ...done('reviewer', 1, 1, undefined, [R1]), sessionId: 's-reviewer' };
  const running = { ...ENGINEER_PLAN, role: 'reviewer', sessionId: 's-reviewer' } as const;
  const handoffs = [...PLANNED, done('engineer', 1, 1), blocking];
  const decision = decided(endOf(running, blocking), { handoffs }, { ...COUNTERS, running });
  assert.partialDeepStrictEqual(startedIn(decision), { role: 'engineer', round: 2 });
  const check = { ...done('check', 'card', 1), sessionId: 's-reviewer' };
  const landed = decided(endOf(running, check), { handoffs: [...TESTED, check] }, { ...COUNTERS, running });
  assert.equal(JSON.stringify(landed.actions).split('- Check').length, 2);
});

const SPLIT_TEXT = exampleText('tech-lead', 0)
  .replace('points: 3', 'points: 8')
  .replace(/^plan: .*\ntasks: 2$/m, 'split:\n- 3 points — Export — C1\n- 5 points — Import — C2');
const TECH_LEAD = { ...ENGINEER_PLAN, role: 'tech-lead', task: 'card', sessionId: 's-lead' } as const;
const running = (session: Counters['running']): Counters => ({ ...COUNTERS, running: session });
const eventsWithNoRule: [string, Event, Counters, RegExp][] = [
  ['a split', endOf(TECH_LEAD, handoffOf(TECH_LEAD, SPLIT_TEXT, 'story')), running(TECH_LEAD), /split the card/],
  ['a conflict', { kind: 'conflict', files: ['a.ts'] }, NEW_CARD, /conflict/],
  ['a failed land', { kind: 'land-failed', detail: 'red' }, NEW_CARD, /land-failed/],
  ['a red CI run', { kind: 'ci-failed', log: 'red' }, NEW_CARD, /ci-failed/],
  [
    'a change request',
    { kind: 'changes-requested', requests: [{ id: '1', text: 'x' }] },
    NEW_CARD,
    /changes-requested/,
  ],
];
for (const [what, event, counters, text] of eventsWithNoRule) {
  test(`decide has no rule yet for ${what}, so the card is Blocked`, () => {
    const decision = decided(event, { handoffs: PLANNED }, counters);
    assertBlocks(decision, /^decide has no rule for /m);
    assertBlocks(decision, text);
    assert.equal(decision.counters.running, null);
    assert.equal(decision.counters.looking, null);
  });
}

for (const kind of ['exploded', 'toString', '__proto__']) {
  test(`an event called ${kind}, which does not exist, blocks the card`, () => {
    const event: Event = JSON.parse(JSON.stringify({ kind }));
    assertBlocks(decided(event), new RegExp(`^decide has no rule for ${kind}: `, 'm'));
  });
}

test('decide changes neither the facts nor the counters it is given', () => {
  const facts = card({ handoffs: PLANNED, labels: ['role:engineer'] });
  const before = structuredClone({ facts, counters: ENGINEER_RUNNING });
  decide(facts, ENGINEER_RUNNING, endOf(ENGINEER, ENGINEER_DONE), SETTINGS);
  assert.deepEqual({ facts, counters: ENGINEER_RUNNING }, before);
});
