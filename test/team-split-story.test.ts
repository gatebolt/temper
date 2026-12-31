import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ticketComments } from '../lib/team/core/ticket/comments.ts';
import { fullMemoryText, withFullMemory, type FullMemory } from '../lib/team/core/ticket/full-memory.ts';
import { withInvestigation, type Investigation } from '../lib/team/core/ticket/investigations.ts';
import {
  roleWorksOn,
  storyOfRole,
  storyOnParent,
  storyOnSubTicket,
  subTicketOfRole,
  subTicketsBehind,
  whereRoleWorks,
  withEveryDetail,
  withSubTicket,
} from '../lib/team/core/ticket/split-story.ts';
import {
  newStory,
  type CardStory,
  type DetailsOfSubTicket,
  type StepCost,
  type StoryOfSubTickets,
} from '../lib/team/core/ticket/story.ts';

const STARTED_AT = Date.UTC(2026, 11, 29, 9, 0);
const ROOM = 9_900;
const LOOK: Investigation = {
  at: STARTED_AT,
  about: { role: 'engineer', task: 1 },
  quietMinutes: 15,
  running: null,
  verdict: { result: 'working', cause: 'the test is slow', evidence: [] },
  stopBecause: null,
  temperDid: 'left-alone',
};
const FULL: FullMemory = {
  at: STARTED_AT,
  role: 'engineer',
  task: 1,
  tokens: 210_000,
  limit: 200_000,
  saved: null,
  did: 'fresh',
  result: null,
};

const step = (at: number, text: string, cost: StepCost = 'none') => ({ at, text, cost });
const note = (at: number, to: string) => ({ at, to, text: 'do it', links: [] });
const report = (at: number, from: string) => ({ at, from, text: 'done', ending: [], links: [] });
const testRuns = (at: number, from: string) => ({
  at,
  from,
  sessionId: `${from}-${at}`,
  runs: [],
  problem: 'it is empty',
});
const textsOf = ({ steps }: Pick<CardStory, 'steps'>) => steps.map(({ text }) => text);
const looksAt = (ticket: string, ...causes: string[]) =>
  causes.reduce<string[]>(
    (before, cause) => withInvestigation(ticket, before, { ...LOOK, verdict: { ...LOOK.verdict, cause } }),
    [],
  );
const numbersAndCauses = (looks: readonly string[]) =>
  looks.map((look) => [/^investigation: (\d+)/.exec(look)?.[1], /^cause: (.*)$/m.exec(look)?.[1]]);

const startOn = (story: CardStory, ticket: string | null): CardStory => ({ ...story, ...roleWorksOn(story, ticket) });
const changed = (story: CardStory, change: Partial<CardStory>): CardStory => ({
  ...story,
  ...whereRoleWorks(story, () => change),
});
// The Engineer's step on KAN-2 stands between two of the card's own.
const SPLIT = startOn({ ...newStory(STARTED_AT), steps: [step(1, 'first'), step(3, 'third', 1)] }, 'KAN-2');

test("an unsplit card's story gets nothing new", () => {
  const story = newStory(STARTED_AT);
  assert.deepEqual(roleWorksOn(story, null), {});
  assert.equal(storyOnParent('KAN-1', story), story);
  assert.equal(storyOfRole(story), story);
  assert.deepEqual(
    whereRoleWorks(story, () => ({ now: 'at work', steps: [step(1, 'starts')] })),
    { now: 'at work', steps: [step(1, 'starts')] },
  );
  assert.deepEqual([subTicketOfRole(story), subTicketsBehind(story)], [null, []]);
});

test("what a role does goes to its sub-ticket, and the card's now and next stay on the card", () => {
  const story = changed(SPLIT, {
    now: 'at work',
    next: 'the Reviewer',
    steps: [step(2, 'starts')],
    notes: [note(2, 'E')],
  });
  assert.deepEqual(
    [story.now, story.next, textsOf(story), story.notes],
    ['at work', 'the Reviewer', ['first', 'third'], []],
  );
  assert.deepEqual([textsOf(storyOfRole(story)), storyOfRole(story).notes], [['starts'], [note(2, 'E')]]);
  assert.deepEqual([subTicketOfRole(story), subTicketsBehind(story)], ['KAN-2', ['KAN-2']]);
});

test('a role that works on the whole card again adds to the card, and each sub-ticket keeps what it has', () => {
  const built = changed(SPLIT, { steps: [step(2, 'built')] });
  const second = changed(startOn(built, 'KAN-3'), { steps: [step(4, 'built too')] });
  const back = startOn(second, null);
  const story = changed(back, { steps: [...back.steps, step(5, 'documented')] });
  assert.deepEqual(textsOf(story), ['first', 'third', 'documented']);
  assert.equal(subTicketOfRole(story), null);
  assert.deepEqual(textsOf(storyOfRole(startOn(story, 'KAN-2'))), ['built']);
  assert.deepEqual(textsOf(storyOfRole(startOn(story, 'KAN-3'))), ['built too']);
});

test('a change that adds nothing leaves the sub-ticket up to date', () => {
  const written = withSubTicket(changed(SPLIT, { steps: [step(2, 'starts')] }), 'KAN-2', { isBehind: false });
  const same = { ...written, ...whereRoleWorks(written, ({ steps }) => ({ now: 'at work', steps })) };
  assert.deepEqual(subTicketsBehind(same), []);
  assert.deepEqual(same, { ...written, now: 'at work' });
});

test('the parent has each step with a cost once, in the order of time, and their sum', () => {
  const story = changed(SPLIT, { steps: [step(2, 'starts'), step(2, 'built', 0.5), step(4, 'cut off', 'unknown')] });
  const onParent = storyOnParent('KAN-1', story);
  assert.deepEqual(textsOf(onParent), ['first', 'KAN-2: built', 'third', 'KAN-2: cut off']);
  assert.deepEqual([onParent.notes, onParent.reports], [[], []]);
  const [status] = ticketComments(onParent, ROOM);
  assert.match(status.text, /\*\*Cost so far:\*\* at least \$1\.50$/);
});

test('a sub-ticket has its own details, and says that its parent has the rest', () => {
  const story = changed(SPLIT, { now: 'at work', steps: [step(2, 'built', 0.5)], reports: [report(2, 'E')] });
  const onSubTicket = storyOnSubTicket('KAN-1', story, 'KAN-2');
  assert.deepEqual([textsOf(onSubTicket), onSubTicket.reports], [['built'], [report(2, 'E')]]);
  const texts = ticketComments(onSubTicket, ROOM).map(({ text }) => text);
  assert.match(texts[0], /\*\*Now:\*\* KAN-1 says what happens now\. .* \*\*Next:\*\* see KAN-1\.$/m);
  assert.match(texts[0], /\*\*Cost so far:\*\* \$0\.50$/);
  assert.equal(texts.length, 3, 'no PROGRESS, as temper goes on from its parent');
});

test('the test runs of a role go to its sub-ticket only, and bring it behind', () => {
  const story = changed(SPLIT, { testRuns: [testRuns(2, 'E')] });
  assert.deepEqual([story.testRuns, storyOfRole(story).testRuns], [[], [testRuns(2, 'E')]]);
  assert.deepEqual(subTicketsBehind(story), ['KAN-2']);
  assert.deepEqual(storyOnSubTicket('KAN-1', story, 'KAN-2').testRuns, [testRuns(2, 'E')]);
  assert.deepEqual(storyOnParent('KAN-1', story).testRuns, []);
});

test('a sub-ticket that was saved without one of its details has nothing in it, and keeps the others', () => {
  const { roleOn, details } = changed(SPLIT, { steps: [step(2, 'built')] }).subTickets!;
  const older: Partial<DetailsOfSubTicket> = { ...details['KAN-2'] };
  delete older.testRuns;
  const saved = { roleOn, details: { 'KAN-2': older } } as StoryOfSubTickets;
  assert.deepEqual(withEveryDetail(saved), { roleOn, details });
});

test('all details of a sub-ticket that is gone are on its parent, also those that come later', () => {
  const card = {
    ...SPLIT,
    notes: [note(1, 'T')],
    reports: [report(3, 'T')],
    fullMemory: [{ ...FULL, at: 3 }],
    testRuns: [testRuns(3, 'T')],
  };
  const before = changed(card, {
    steps: [step(2, 'starts')],
    notes: [note(2, 'E')],
    reports: [report(2, 'E')],
    fullMemory: [{ ...FULL, at: 2 }],
    testRuns: [testRuns(2, 'E')],
  });
  const gone = withSubTicket(before, 'KAN-2', { isOnParent: true });
  assert.deepEqual([subTicketOfRole(gone), subTicketsBehind(gone)], [null, []]);
  const later = {
    ...gone,
    ...whereRoleWorks(gone, ({ steps }) => ({ steps: [...steps, step(5, 'ends', 1)] })),
  };
  const onParent = storyOnParent('KAN-1', later);
  assert.deepEqual(textsOf(onParent), ['first', 'KAN-2: starts', 'third', 'KAN-2: ends']);
  assert.deepEqual(
    onParent.notes.map(({ to }) => to),
    ['T', 'E'],
  );
  assert.deepEqual(
    onParent.reports.map(({ from }) => from),
    ['E', 'T'],
  );
  assert.deepEqual(
    onParent.fullMemory.map(({ at }) => at),
    [2, 3],
  );
  assert.deepEqual(onParent.testRuns, [testRuns(2, 'E'), testRuns(3, 'T')]);
  assert.deepEqual(subTicketsBehind(later), []);
});

test("looks of a sub-ticket that is gone are numbered on after the parent's own", () => {
  const withLooks = (own: string[]) => {
    const story = changed({ ...SPLIT, investigations: own }, { investigations: looksAt('KAN-2', 'c', 'd') });
    return storyOnParent('KAN-1', withSubTicket(story, 'KAN-2', { isOnParent: true })).investigations;
  };
  const [cardLine, ...looks] = withLooks(looksAt('KAN-1', 'a', 'b'));
  assert.equal(cardLine, 'card: KAN-1');
  assert.deepEqual(numbersAndCauses(looks), [
    ['1', 'a'],
    ['2', 'b'],
    ['3', 'c'],
    ['4', 'd'],
  ]);
  const [onlyCardLine, ...only] = withLooks([]);
  assert.equal(onlyCardLine, 'card: KAN-1');
  assert.deepEqual(numbersAndCauses(only), [
    ['1', 'c'],
    ['2', 'd'],
  ]);
});

test('a sub-ticket without a look brings no such part to its parent', () => {
  const gone = withSubTicket(changed(SPLIT, { steps: [step(2, 'starts')] }), 'KAN-2', { isOnParent: true });
  assert.deepEqual(storyOnParent('KAN-1', gone).investigations, []);
});

test('no block of a full memory has the number of another one', () => {
  const [first] = withFullMemory(withFullMemory([], FULL), { ...FULL, at: 2 });
  const text = fullMemoryText(first, 7, 'now');
  assert.match(text, /^result: its memory was full again: see the next block of the same role and task$/m);
});
