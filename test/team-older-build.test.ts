import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ticketComments } from '../lib/team/core/ticket/comments.ts';
import { withoutWorkUnderWay } from '../lib/team/core/ticket/older-build.ts';
import { BETWEEN_STEPS } from '../lib/team/core/ticket/progress.ts';
import { pullRequestEnded } from '../lib/team/core/ticket/pull-request-story.ts';
import { atWork, temperStopped } from '../lib/team/core/ticket/story-changes.ts';
import { newStory, type CardStory } from '../lib/team/core/ticket/story.ts';

const MOVED = 'This part is from another computer. The newest is below.';
const OLDER = Date.UTC(2026, 11, 23, 10, 1);
const NEWER = OLDER + 60_000;
const ROOM = 9_000;
const STEPS = [
  { at: OLDER, text: 'The Architect starts, on Opus: it designs', cost: 'none' as const },
  { at: OLDER, text: 'The Architect: one file', cost: 0.25 },
];
const AT_WORK = 'now: engineer, task 1, round 1, at work since 0123456789ab, on Sonnet, sessions none';
const progressWith = (now: string) => [
  'card: KAN-1',
  'branch: feat/KAN-1-x',
  'done:',
  '',
  now,
  'because: x',
  'next: y',
];

const olderStory = (changes: Partial<CardStory>): CardStory => ({ ...newStory(OLDER), steps: STEPS, ...changes });
const newStoryWith = (startedAt: number, progress = ['card: KAN-1']) => ({ startedAt, progress });

function commentOf(story: CardStory, title: string): { heading: string; text: string } {
  const found = ticketComments(story, ROOM).find(({ heading }) => heading.includes(`**${title}**`));
  assert.ok(found !== undefined, title);
  return found;
}

function rewritten(title: string, changes: Partial<CardStory>, story = newStoryWith(NEWER)) {
  const { heading, text } = commentOf(olderStory(changes), title);
  return { before: text, after: withoutWorkUnderWay(heading, text, story) };
}

const changedLines = ({ before, after }: { before: string; after: string }) => {
  const [old, now] = [before.split('\n'), after.split('\n')];
  assert.equal(now.length, old.length);
  return now.flatMap((line, index) => (line === old[index] ? [] : [[old[index], line]]));
};

test('an older STATUS with a role at work says where the newest is, and keeps its steps, costs and pull request', () => {
  const lines = changedLines(rewritten('STATUS', { ...atWork('the Engineer'), next: 'QA', prUrl: 'https://x/pull/1' }));
  assert.deepEqual(lines, [['**Now:** the Engineer is at work. **Next:** QA.', MOVED]]);
});

for (const now of [AT_WORK, `now: ${BETWEEN_STEPS}`]) {
  test(`an older PROGRESS with "${now.slice(0, 20)}…" says where the newest is, and keeps the rest`, () => {
    assert.deepEqual(changedLines(rewritten('PROGRESS', { progress: progressWith(now) })), [[now, MOVED]]);
  });
}

for (const [what, now] of [
  ['stopped', temperStopped('and the card waits for you').now],
  ['closed', pullRequestEnded('closed').now],
  ['merged', pullRequestEnded('merged').now],
]) {
  test(`an older STATUS that says ${what} stays, as it is true`, () => {
    const { before, after } = rewritten('STATUS', { now });
    assert.equal(after, before);
  });
}

for (const now of ['now: stopped at 0123456789ab, waits for Ready', 'now: done at 0123456789ab, handed to landing']) {
  test(`an older PROGRESS with "${now.slice(0, 15)}…" stays, as it is true`, () => {
    const { before, after } = rewritten('PROGRESS', { progress: progressWith(now) });
    assert.equal(after, before);
  });
}

test('an older PROGRESS stays while the new build has none, as it is the only place to go on from', () => {
  const { before, after } = rewritten('PROGRESS', { progress: progressWith(AT_WORK) }, newStoryWith(NEWER, []));
  assert.equal(after, before);
});

test('a comment of this build or of a newer one stays', () => {
  for (const startedAt of [OLDER, OLDER - 60_000]) {
    for (const title of ['STATUS', 'PROGRESS']) {
      const { before, after } = rewritten(title, { progress: progressWith(AT_WORK) }, newStoryWith(startedAt));
      assert.equal(after, before);
    }
  }
});

test('NOTES and REPORTS stay, also when they quote such a line', () => {
  const text = `**Now:** the Engineer is at work.\n${AT_WORK}`;
  const changes = {
    notes: [{ at: OLDER, to: 'the Engineer', text, links: [] }],
    reports: [{ at: OLDER, from: 'the Engineer', text, ending: [], links: [] }],
  };
  for (const title of ['NOTES', 'REPORTS']) {
    const { before, after } = rewritten(title, changes);
    assert.equal(after, before);
  }
});

test('a later part of an older PROGRESS is put right too', () => {
  const { heading, text } = commentOf(olderStory({ progress: progressWith(AT_WORK) }), 'PROGRESS');
  const later = text.replace(heading, `${heading}, part 2`);
  assert.ok(withoutWorkUnderWay(`${heading}, part 2`, later, newStoryWith(NEWER)).includes(MOVED));
});
