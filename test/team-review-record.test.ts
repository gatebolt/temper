import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CardEvent } from '../lib/team/core/decisions/history.ts';
import { inertOnGithub, isTeamsRecord, leftOpenIn, reviewRecord } from '../lib/team/core/ticket/review-record.ts';
import type { DoneHandoff, Finding, Role, TaskRef } from '../lib/team/core/types.ts';
import { DOCS_ONLY, LEFT } from './helpers/follow-card.ts';
import { IMPORT_PLANNED, IN_THREE, moved, stoppedAtWork, upTo } from './helpers/moved-pieces.ts';
import { taskFor } from './helpers/split-card.ts';

const IMPORT_AND_PRINT = [...IMPORT_PLANNED['tech-lead card r2'], taskFor(4, 'C4')];

function round(role: Role, task: TaskRef, summary: string, findings: Finding[] = []): CardEvent {
  return {
    kind: 'round',
    handoff: {
      kind: 'done',
      role,
      task,
      round: 1,
      sessionId: 's1',
      summary,
      fields: {},
      proof: [],
      findings,
      previous: [],
    },
    startCommit: 'a'.repeat(40),
    endCommit: 'b'.repeat(40),
  };
}

function rewrite(task: TaskRef, ...pages: string[]): CardEvent {
  const event = round('tech-writer', task, 'corrected the docs');
  assert.ok(event.kind === 'round');
  return { ...event, handoff: { ...event.handoff, fields: { rewritten: pages } } };
}

const TEMPLATE_PAGE = 'README.md — the template was wrong — kept: Testing and checks';
const TEMPLATE_LINE = '- README.md: the template was wrong. Kept: Testing and checks.';

const ROUNDS = [
  round('architect', 'card', 'three files to change'),
  round('engineer', 1, 'added the export button'),
  round('reviewer', 1, 'the button is sound'),
  round('engineer', 2, 'wrote the rows'),
];

test('the review record lists what each task did, then the minor findings', () => {
  const minor: Finding = { id: 'R1', severity: 'minor', location: null, text: 'rename rows' };
  const blocking: Finding = { id: 'C1', severity: 'blocking', location: 'lib/a.ts:8', text: 'loses a row' };
  const rounds = [...ROUNDS, round('reviewer', 2, 'one name', [minor]), round('check', 'card', 'no', [blocking])];
  assert.equal(
    reviewRecord({ plan: null, events: rounds }),
    [
      'What each task did:',
      '- The Engineer (task 1, round 1): added the export button',
      '- The Engineer (task 2, round 1): wrote the rows',
      '',
      'Minor findings:',
      '- The Reviewer (task 2, round 1): minor: R1 rename rows',
    ].join('\n'),
  );
});

const recordOf = (events: CardEvent[]) => reviewRecord({ plan: null, events }).split('\n');

test('the review record of a docs-only Chore lists what the Tech writer did, and that of a Story does not', () => {
  const rounds = [round('tech-writer', 'card', 'corrected the install steps'), round('check', 'card', 'all is true')];
  const did = '- The Tech writer (the whole card, round 1): corrected the install steps';
  assert.deepEqual(recordOf([DOCS_ONLY, ...rounds]).slice(0, 3), ['What each task did:', did, '']);
  assert.equal(recordOf([...ROUNDS, ...rounds]).includes(did), false);
});

test('the review record has nothing from before docs-only came off', () => {
  const minor: Finding = { id: 'W1', severity: 'minor', location: null, text: 'shorten the intro' };
  const docsTime = [DOCS_ONLY, round('tech-writer', 'card', 'wrote the install steps', [minor])];
  assert.ok(recordOf(docsTime).some((line) => line.includes('W1 shorten the intro')));
  assert.deepEqual(recordOf([...docsTime, LEFT, ...ROUNDS]), recordOf(ROUNDS));
});

test('the review record names what was taken out with its criteria, and has nothing of a dropped task', () => {
  const half = stoppedAtWork(upTo('reviewer 2 r1', IN_THREE, IMPORT_PLANNED));
  const progress = upTo('land', moved(half, 'KAN-3', 'left-out'), { 'tech-lead card r3': IMPORT_AND_PRINT });
  assert.equal(
    reviewRecord(progress),
    [
      'Taken out before it was finished, so its criteria were not checked:',
      '- KAN-3 (Import): C2, C3',
      '',
      'What each task did:',
      '- The Engineer (task 1, round 1): Did the job.',
      '- The Engineer (task 4, round 1): Did the job.',
      '',
      'No minor findings.',
    ].join('\n'),
  );
});

const NAME = { id: 'R2', severity: 'minor', location: null, text: 'rename rows' } as const;
const LOST_ROW = { id: 'R2', severity: 'blocking', location: 'lib/a.ts:8', text: 'loses a row' } as const;

function secondReview(status: 'fixed' | 'still', findings: Finding[]): CardEvent {
  const first = round('reviewer', 1, 'again', findings);
  assert.ok(first.kind === 'round');
  const answered: Partial<DoneHandoff> = { round: 2, previous: [{ id: 'R2', status, text: '' }] };
  return { ...first, handoff: { ...first.handoff, ...answered } };
}

for (const [what, first, second, shown] of [
  ['open for two rounds is shown once, as in the newest', NAME, secondReview('still', [NAME]), ['task 1, round 2']],
  ['that was fixed is not shown', NAME, secondReview('fixed', []), []],
  ['that became blocking is not shown', NAME, secondReview('still', [LOST_ROW]), []],
  ['that was blocking and is minor now is shown', LOST_ROW, secondReview('still', [NAME]), ['task 1, round 2']],
  ['that is open and was not listed again is still shown', NAME, secondReview('still', []), ['task 1, round 1']],
] satisfies [string, Finding, CardEvent, string[]][]) {
  test(`a finding ${what}`, () => {
    const events: CardEvent[] = [round('reviewer', 1, 'look', [first]), { kind: 'base-merged' }, second];
    const lines = reviewRecord({ plan: null, events }).split('\n');
    assert.deepEqual(
      lines.filter((line) => line.includes('R2')),
      shown.map((where) => `- The Reviewer (${where}): minor: R2 rename rows`),
    );
  });
}

test('two findings with the same id in separate reviews are both shown', () => {
  const later = round('reviewer', 1, 'another fix', [{ ...NAME, text: 'split the file' }]);
  const record = reviewRecord({ plan: null, events: [round('reviewer', 1, 'look', [NAME]), later] });
  assert.match(record, /R2 rename rows/);
  assert.match(record, /R2 split the file/);
});

for (const [what, text] of [
  ['a name', 'asked @octocat and (@gatebolt/devs), not me@example.com'],
  ['an issue number', 'closes #12, fixes gatebolt/temper#12 and Resolves: #7'],
  ['the short form of an issue', 'fixes GH-12 and gh-7'],
  [
    'the address of an issue or a pull request',
    'closes https://github.com/o/r/issues/12 and https://github.com/o/r/pull/7',
  ],
]) {
  test(`${what} does nothing on GitHub, and reads as before`, () => {
    const inert = inertOnGithub(text);
    assert.doesNotMatch(inert, /@\w|#\d|gh-\d|(issues|pull)\/\d/i);
    assert.equal(inert.replaceAll('\u200B', ''), text);
  });
}

test('text that GitHub does not act on stays as it is', () => {
  const text = '# 2 files: lib/a.ts:8, 50 % faster @ night, C# and issues/open';
  assert.equal(inertOnGithub(text), text);
});

test('the review record says when there are no minor findings', () => {
  assert.ok(reviewRecord({ plan: null, events: ROUNDS }).endsWith('\n\nNo minor findings.'));
});

test('what is left open is read back from the record: the minor findings and what was taken out', () => {
  const minor: Finding = { id: 'R1', severity: 'minor', location: null, text: 'rename rows' };
  const half = stoppedAtWork(upTo('reviewer 2 r1', IN_THREE, IMPORT_PLANNED));
  const progress = upTo('land', moved(half, 'KAN-3', 'left-out'), { 'tech-lead card r3': IMPORT_AND_PRINT });
  const record = reviewRecord({ ...progress, events: [...progress.events, round('reviewer', 4, 'one name', [minor])] });
  assert.equal(isTeamsRecord(record), true);
  assert.deepEqual(leftOpenIn(record), [
    'KAN-3 (Import): C2, C3',
    'The Reviewer (task 4, round 1): minor: R1 rename rows',
  ]);
});

test('a record without remarks leaves nothing open, and an empty section is no record', () => {
  assert.deepEqual(leftOpenIn(reviewRecord({ plan: null, events: ROUNDS })), []);
  for (const empty of ['', 'Filled in by temper.']) {
    assert.deepEqual([isTeamsRecord(empty), leftOpenIn(empty)], [false, []]);
  }
});

test('the review record names each page that was rewritten, between what was done and the minor findings', () => {
  const rounds = [round('engineer', 1, 'added the export button'), rewrite('card', TEMPLATE_PAGE)];
  assert.deepEqual(recordOf(rounds), [
    'What each task did:',
    '- The Engineer (task 1, round 1): added the export button',
    '',
    'Pages rewritten:',
    TEMPLATE_LINE,
    '',
    'No minor findings.',
  ]);
});

test('a page that was rewritten in two rounds is there once, as in the newest', () => {
  const newest = './README.md — the commands changed — kept: nothing';
  const lines = recordOf([rewrite('card', TEMPLATE_PAGE), { kind: 'base-merged' }, rewrite('card', newest)]);
  assert.deepEqual(
    lines.filter((line) => line.includes('README.md')),
    ['- README.md: the commands changed. Kept: nothing.'],
  );
});

test('a docs-only Chore names its rewritten pages too', () => {
  const lines = recordOf([DOCS_ONLY, rewrite('card', TEMPLATE_PAGE)]);
  assert.deepEqual(lines.slice(3, 5), ['Pages rewritten:', TEMPLATE_LINE]);
});

test('a rewritten page notifies nobody and links no issue', () => {
  const page = 'README.md — #12 asked for it, says @ana — kept: nothing';
  const record = inertOnGithub(reviewRecord({ plan: null, events: [rewrite('card', page)] }));
  assert.ok(record.includes('README.md: #\u200B12 asked for it, says @\u200Bana. Kept: nothing.'));
});

test('the pages that were rewritten leave nothing open', () => {
  const minor: Finding = { id: 'R1', severity: 'minor', location: null, text: 'rename rows' };
  const rounds = [...ROUNDS, round('reviewer', 2, 'one name', [minor])];
  const openWith = (events: CardEvent[]) => leftOpenIn(reviewRecord({ plan: null, events }));
  assert.deepEqual(openWith([...rounds, rewrite('card', TEMPLATE_PAGE)]), openWith(rounds));
});
