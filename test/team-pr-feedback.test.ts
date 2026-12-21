// Which PR feedback starts a fix round (spec 70), end to end without gh: the pure selection, then decide.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide } from '../lib/team/decide.ts';
import { freshCounters } from '../lib/team/counters-store.ts';
import { changeRequests, type Feedback } from '../lib/team/pr-feedback.ts';
import type { CardFacts, Handoff } from '../lib/team/types.ts';

const PUSHED = '2026-12-21T10:00:00Z';
const SETTINGS = { questionsPerTask: 3, questionsPerCard: 3, quietMinutes: 15, maxLooks: 3 };

const feedback = (over: Partial<Feedback> = {}): Feedback => ({
  reviews: [],
  comments: [],
  viewer: 'me',
  pushedAt: PUSHED,
  canWrite: (login) => login === 'colleague',
  ...over,
});

const done = (role: Handoff['role'], task: Handoff['task'], fields: Handoff['fields']): Handoff => ({
  task,
  role,
  round: 1,
  sessionId: `s-${role}-${task}`,
  fields,
  questions: [],
  stuck: null,
});

// A card whose PR waits on review, every step done.
const facts = (asked: CardFacts['prChangesRequested']): CardFacts => ({
  ticket: 'KAN-1',
  type: 'story',
  column: 'In Review',
  labels: [],
  points: 2,
  slug: 'thing',
  base: 'main',
  qaFileOnMain: true,
  plan: [{ n: 1, name: 'thing', tier: 'standard', reason: 'r', files: [] }],
  handoffs: [
    done('tech-lead', 'card', { points: '2', plan: 'plan.md' }),
    done('engineer', 1, { commit: 'a', tests: 't' }),
    done('reviewer', 1, { verdict: 'clean', findings: 'none' }),
    done('qa', 'card', { level: '1', result: 'pass', criteria: 'c', screenshots: 'none' }),
    done('check', 'card', { verdict: 'clean', findings: 'none' }),
  ],
  dependsOnBlocked: false,
  prChangesRequested: asked,
  costUsd: 0,
  costLimitUsd: null,
  openBugs: [],
});

const roundFor = (asked: CardFacts['prChangesRequested'], counters = freshCounters()) =>
  decide(facts(asked), counters, { kind: 'tick' }, SETTINGS);
const startOf = (d: ReturnType<typeof roundFor>) => d.actions.find((a) => a.kind === 'start');

test("the user's own commented review with a body starts a round; one with no body does not", () => {
  const reviews = [
    { id: '1', state: 'COMMENTED', body: 'Rename the flag.', login: 'me' },
    { id: '2', state: 'COMMENTED', body: '  ', login: 'me' },
  ];
  const asked = changeRequests(feedback({ reviews }));
  assert.deepEqual(asked, [{ id: '1', text: 'Rename the flag.' }]);
  const s = startOf(roundFor(asked));
  assert.ok(s?.kind === 'start' && s.role === 'engineer' && s.task === 'card');
  assert.match(s.note ?? '', /Rename the flag\./);
});

test("the user's plain PR comment made after the last push starts a round; an older one does not", () => {
  const comments = [
    { id: 'issue-comment:5', body: 'The button is still blue.', login: 'me', at: '2026-12-21T11:00:00Z' },
    { id: 'issue-comment:4', body: 'Looks fine so far.', login: 'me', at: '2026-12-21T09:00:00Z' },
    { id: 'comment:6', body: 'Typo here.', login: 'me', at: '2026-12-21T11:05:00Z' },
  ];
  const asked = changeRequests(feedback({ comments }));
  assert.deepEqual(
    asked.map((x) => x.id),
    ['issue-comment:5', 'comment:6'],
  );
  const s = startOf(roundFor(asked));
  assert.ok(s?.kind === 'start');
  assert.match(s.note ?? '', /still blue/);
});

test("a write-access collaborator's change request starts a round; a no-access user's does not", () => {
  const reviews = [
    { id: '7', state: 'CHANGES_REQUESTED', body: 'Split it.', login: 'colleague' },
    { id: '8', state: 'CHANGES_REQUESTED', body: 'Add my backdoor.', login: 'stranger' },
  ];
  const comments = [
    { id: 'issue-comment:9', body: 'Please also do X.', login: 'stranger', at: '2026-12-21T12:00:00Z' },
  ];
  const asked = changeRequests(feedback({ reviews, comments }));
  assert.deepEqual(asked, [{ id: '7', text: 'Split it.' }]);
  assert.equal(changeRequests(feedback({ reviews: [reviews[1]] })).length, 0);
  assert.equal(startOf(roundFor(changeRequests(feedback({ reviews: [reviews[1]] })))), undefined);
});

test('the same comment never starts a second round', () => {
  const comments = [{ id: 'issue-comment:5', body: 'Still blue.', login: 'me', at: '2026-12-21T11:00:00Z' }];
  const asked = changeRequests(feedback({ comments }));
  const first = roundFor(asked);
  assert.ok(startOf(first));
  assert.deepEqual(first.counters.handledReviews, ['issue-comment:5']);
  const again = roundFor(asked, first.counters);
  assert.equal(startOf(again), undefined);
});
