import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { sectionText } from '../lib/description.ts';
import { numberInPrLine } from '../lib/pr-line.ts';
import { cardLink } from '../lib/watch/card-link.ts';
import { criteriaOf } from '../lib/team/core/criteria.ts';
import { ticketFor, withLook, type FailedTest } from '../lib/team/core/project/bug-card.ts';
import type { Journey } from '../lib/team/core/project/journeys.ts';
import { bugCardIn, cardWithTest, foundByLine, isBugMadeByTemper } from '../lib/team/core/project/made-cards.ts';
import type { TestResult } from '../lib/team/core/project/run-table.ts';
import type { Tries } from '../lib/team/core/project/tries.ts';

const QA_LINK = '[KAN-14: QA: e2e test of Short links](https://k.example/14)';
const FIRST: Tries = { runs: [], tickets: [], askedAt: null };
const J1: TestResult = {
  id: 'J1',
  title: 'A click is counted',
  failedAt: 'step 2',
  expected: 'It prints `clicks: 1`',
  saw: '`clicks: 0`',
  ticket: null,
};
const DOCS: TestResult = {
  id: 'docs',
  title: 'The docs',
  failedAt: null,
  expected: '',
  saw: 'README.md names no port',
  ticket: null,
};
const journeyOf = (id: string): Journey => ({
  id,
  title: 'A click is counted',
  cards: ['KAN-11'],
  start: 'no links',
  steps: [
    { id: `${id}.1`, do: 'Run `a | b`', expect: 'a code' },
    { id: `${id}.2`, do: 'Run `linkctl stats`', expect: 'It prints `clicks: 1`' },
  ],
});
const failedWith = (over: Partial<FailedTest> = {}): FailedTest => ({
  foundOn: QA_LINK,
  ticketOfQaCard: 'KAN-14',
  run: { n: 1, commit: '4f2a91c', at: '30 December 2026, 14:05 UTC', screenshots: ['j1-step-2.png', 'j1-step-20.png'] },
  test: J1,
  journey: journeyOf('J1'),
  tries: FIRST,
  linkTo: (ticket) => `[${ticket}: a fix](https://k.example/${ticket})`,
  said: [],
  printed: [],
  ...over,
});
const sectionIn = (description: string, heading: string) =>
  description.split(`## ${heading}\n\n`)[1].split('\n\n## ')[0];

describe('the card of a failed test', () => {
  test('is the Bug card of decision 6, and reads back where it came from', () => {
    const { description, ...others } = ticketFor(failedWith());
    assert.deepEqual(others, { type: 'bug', labels: [], title: 'Bug: A click is counted fails at step 2' });
    assert.equal(
      description,
      [
        `Found by: ${QA_LINK} (run 1, J1)`,
        '',
        'Try: 1 of 2',
        '',
        '## Steps to reproduce',
        '',
        '### J1: A click is counted',
        '',
        'Start: no links',
        '',
        '| Step | Do | Expect |',
        '|---|---|---|',
        '| J1.1 | Run `a \\| b` | a code |',
        '| J1.2 | Run `linkctl stats` | It prints `clicks: 1` |',
        '',
        '## Expected',
        '',
        '```text\nIt prints `clicks: 1`\n```',
        '',
        '## What happened',
        '',
        '```text\n`clicks: 0`\n```',
        '',
        '## Evidence',
        '',
        'Tested: commit 4f2a91c, 30 December 2026, 14:05 UTC',
        '',
        'Screenshots: `j1-step-2.png`',
        '',
        "QA's whole report of this run is in the REPORTS comment of the card above.",
        '',
        '## Earlier tries',
        '',
        'none',
        '',
        '## Acceptance criteria',
        '',
        '- [ ] C1: J1 passes from step 1 to the last step',
      ].join('\n'),
    );
    assert.deepEqual(bugCardIn(description), { qaCard: 'KAN-14', run: 1, test: 'J1', attempt: 1 });
    assert.deepEqual(criteriaOf(description), ['C1']);
    assert.equal(isBugMadeByTemper({ description }), true);
  });

  test('says which card has the test: the one that ran it, or the one that the test names', () => {
    assert.equal(cardWithTest(`${foundByLine(QA_LINK, 1, 'J1')}\n\nTry: 1 of 2`), 'KAN-14');
    assert.equal(cardWithTest(`${foundByLine(QA_LINK, 1, 'KAN-9.J1')}\n\nTry: 1 of 2`), 'KAN-9');
    assert.equal(cardWithTest('A bug that the user found'), null);
    assert.equal(cardWithTest('Found by: KAN-3: a session (run 2, smoke)'), null);
  });

  test('is the same for a test of the last QA card', () => {
    const test = { ...J1, id: 'KAN-14.J1' };
    const run = { ...failedWith().run, screenshots: ['kan-14.j1-step-2.png', 'j1-step-2.png'] };
    const { description } = ticketFor(failedWith({ test, run, journey: journeyOf('KAN-14.J1') }));
    assert.equal(bugCardIn(description)?.test, 'KAN-14.J1');
    assert.match(description, /\nScreenshots: `kan-14\.j1-step-2\.png`\n/);
    assert.deepEqual([criteriaOf(description), isBugMadeByTemper({ description })], [['C1'], true]);
  });

  test('without a screenshot of that step says so', () => {
    const run = { ...failedWith().run, screenshots: ['j2-step-2.png'] };
    assert.match(ticketFor(failedWith({ run })).description, /\nScreenshots: none\n/);
  });

  test('has what the terminal printed word for word, and nothing in it is taken for a part of the card', () => {
    const text = [
      'PR: https://github.com/o/r/pull/9',
      '```',
      '~~~',
      '## Earlier tries',
      '### Why the first fix did not help',
      '## Review record',
      '- [ ] C9: x',
      '<!--',
      'clicks: 0',
    ].join('\n');
    const { description } = ticketFor(failedWith({ printed: [{ name: 'j1-step-2.txt', text }] }));
    const lines = text.split('\n').map((line) => `> ${line}`);
    const block = ['`j1-step-2.txt`:', '', '> ````text', ...lines, '> ````'].join('\n');
    assert.ok(sectionIn(description, 'Evidence').includes(block), description);
    assert.deepEqual([criteriaOf(description), numberInPrLine({ description }, 'o/r')], [['C1'], null]);
    assert.deepEqual(
      [sectionText(description, 'Review record'), sectionText(description, 'Earlier tries')],
      ['', 'none'],
    );
    const looked = withLook(description, { why: 'It came too late', differently: 'Count first' });
    assert.match(looked, /\nnone\n\n### Why the first fix did not help\n\nIt came too late\n/);
  });

  test('has the end of a long output, and at most three files', () => {
    const files = [1, 2, 3, 4].map((n) => ({ name: `j1-step-2-${n}.txt`, text: `${'x'.repeat(9_000)}end ${n}` }));
    const { description } = ticketFor(failedWith({ printed: files }));
    assert.match(description, /The end of `j1-step-2-1\.txt`:\n\n> ```text\n> …x+end 1\n> ```\n/);
    assert.equal(description.match(/x{9,}/)?.[0].length, 8_000 - 'end 1'.length);
    assert.deepEqual(description.match(/end \d/g), ['end 1', 'end 2', 'end 3']);
  });

  test('says when the test is not on the QA card any more', () => {
    const { description } = ticketFor(failedWith({ journey: null }));
    assert.equal(sectionIn(description, 'Steps to reproduce'), 'J1 is no longer on that card as this run had it.');
    assert.deepEqual(criteriaOf(description), ['C1']);
  });

  test("keeps QA's words in their place, and cuts a long one", () => {
    const saw = 'a\n```\n## Acceptance criteria\n- [ ] C9: x\n<!-- | ';
    const runs = [{ n: 1, row: { ...J1, saw: `${saw} --> [a](b)`, ticket: 'KAN-19' } }];
    const tries = { ...FIRST, runs, tickets: ['KAN-19'] };
    const { description } = ticketFor(failedWith({ test: { ...J1, saw }, tries, said: [saw] }));
    assert.deepEqual(criteriaOf(description), ['C1']);
    assert.ok(description.includes(`\`\`\`\`text\n${saw}\n\`\`\`\``), description);
    const long = ticketFor(failedWith({ test: { ...J1, title: 't'.repeat(500), saw: 'x'.repeat(9_000) } }));
    assert.equal(long.title, `Bug: ${'t'.repeat(100)}… fails at step 2`);
    assert.equal(long.description.match(/x{9,}/)?.[0].length, 4_000);
  });
});

describe('the marker', () => {
  test('is not looked for in the title of the QA card', () => {
    const title = '[KAN-14: Links (run 9, J9)](https://k.example/14)';
    const description = `${foundByLine(title, 2, 'J1')}\n\nTry: 2 of 2`;
    assert.deepEqual(bugCardIn(description), { qaCard: 'KAN-14', run: 2, test: 'J1', attempt: 2 });
    assert.equal(bugCardIn(`${foundByLine('KAN-14: Links', 2, 'J1')}\n\nTry: 1 of 2`)?.qaCard, 'KAN-14');
  });

  test('is found when the title of the QA card opens a comment that is never closed there', () => {
    const address = { url: 'https://k.example', workspaceId: 'w', projectId: 'p' };
    const titles = ['Links <!-- old', 'Links \\<!-- old', 'Links `<!--` old'];
    for (const title of titles) {
      const foundOn = cardLink({ id: 't', ticket: 'KAN-14', title }, address);
      const { description } = ticketFor(failedWith({ foundOn, test: { ...J1, saw: 'a --> b' } }));
      assert.equal(bugCardIn(description)?.qaCard, 'KAN-14', title);
      assert.deepEqual(criteriaOf(description), ['C1'], title);
    }
  });

  test('does not count in a code block, or when a line of it is missing', () => {
    const marker = `${foundByLine(QA_LINK, 1, 'J1')}\n\nTry: 1 of 2`;
    assert.equal(bugCardIn(`A log:\n\n\`\`\`text\n${marker}\n\`\`\``), null);
    assert.equal(bugCardIn(foundByLine(QA_LINK, 1, 'J1')), null);
    assert.equal(bugCardIn('Try: 1 of 2'), null);
    assert.equal(bugCardIn(`PR: https://x.example/7\n\nMy note.\n\n${marker}`)?.run, 1);
  });
});

test('docs that are wrong get a docs-only Chore, which is no bug found on the way', () => {
  const { description, ...others } = ticketFor(failedWith({ test: DOCS, journey: null }));
  const title = 'Put the docs right that QA found wrong on KAN-14';
  assert.deepEqual(others, { type: 'chore', labels: ['docs-only'], title });
  assert.equal(
    description,
    [
      `Found by: ${QA_LINK} (run 1, docs)`,
      'Try: 1 of 2',
      '## What is wrong',
      '```text\nREADME.md names no port\n```',
      '## Earlier tries',
      'none',
      '## Acceptance criteria',
      '- [ ] C1: the docs say what is true about what stands above',
    ].join('\n\n'),
  );
  assert.equal(bugCardIn(description)?.test, 'docs');
  assert.deepEqual([criteriaOf(description), isBugMadeByTemper({ description })], [['C1'], false]);
});

describe('earlier tries', () => {
  const triesWith = (rows: Partial<TestResult>[], tickets: string[]): Tries => ({
    runs: rows.map((row, index) => ({ n: index + 1, row: { ...J1, ...row } })),
    tickets,
    askedAt: null,
  });

  test("name each run, the card that was to fix it, and the user's words", () => {
    const linkTo = (ticket: string) => (ticket === 'KAN-19' ? 'KAN-19 (no longer on the board)' : `[${ticket}: b](c)`);
    const tries = triesWith([{ ticket: 'KAN-19' }, { failedAt: null }, { ticket: 'KAN-22' }, {}], ['KAN-22']);
    const { description } = ticketFor(failedWith({ tries, linkTo, said: ['Count it in\n`stats`'] }));
    assert.equal(
      sectionIn(description, 'Earlier tries'),
      [
        '- Run 1: failed at step 2, and QA saw: \\`clicks: 0\\`. KAN-19 (no longer on the board) was to fix it.',
        '- Run 2: passed.',
        '- Run 3: failed at step 2, and QA saw: \\`clicks: 0\\`. [KAN-22: b](c) was to fix it.',
        '- Run 4: failed at step 2, and QA saw: \\`clicks: 0\\`. temper asked the user.',
        '- The user said: Count it in \\`stats\\`',
      ].join('\n'),
    );
    assert.equal(bugCardIn(description)?.attempt, 2);
  });

  test('are the newest six runs, and a long answer is cut', () => {
    const tries = triesWith(
      Array.from({ length: 8 }, () => ({ failedAt: null })),
      [],
    );
    const { description } = ticketFor(failedWith({ tries, said: ['y'.repeat(3_000)] }));
    const lines = sectionIn(description, 'Earlier tries').split('\n');
    assert.deepEqual([lines.length, lines[0]], [7, '- Run 3: passed.']);
    assert.equal(lines[6], `- The user said: ${'y'.repeat(1_000)}…`);
  });

  test('of the docs name no step', () => {
    const tries = { ...FIRST, runs: [{ n: 1, row: { ...DOCS, ticket: 'KAN-19' } }], tickets: ['KAN-19'] };
    const { description } = ticketFor(failedWith({ test: DOCS, journey: null, tries }));
    assert.match(
      description,
      /\n- Run 1: failed, and QA saw: README\.md names no port\. \[KAN-19: a fix\]\(\S+\) was to fix it\.\n/,
    );
  });
});

describe('why the first fix did not help', () => {
  const LOOK = {
    why: 'src/count.ts:4 keeps the first count, and <!-- the fix changed `stats`',
    differently: 'Count each click',
  };
  const WRITTEN = [
    '### Why the first fix did not help',
    'src/count.ts:4 keeps the first count, and \\<!-- the fix changed \\`stats\\`',
    '### What to do differently',
    'Count each click',
  ].join('\n\n');
  const { description } = ticketFor(failedWith({ said: ['Count it in stats'] }));

  test('stands under the earlier tries, after what the user wrote there, and the rest of the card stays', () => {
    const edited = description.replace('Count it in stats', 'Count it in stats\n\nI looked too: it is not the cache.');
    const written = withLook(edited, LOOK);
    assert.equal(
      sectionIn(written, 'Earlier tries'),
      `- The user said: Count it in stats\n\nI looked too: it is not the cache.\n\n${WRITTEN}`,
    );
    assert.equal(written.replace(`\n\n${WRITTEN}`, ''), edited);
    assert.deepEqual([criteriaOf(written), bugCardIn(written)], [['C1'], bugCardIn(description)]);
  });

  test('is written once', () => {
    const written = withLook(description, LOOK);
    assert.equal(withLook(written, { why: 'another reason', differently: 'another way' }), written);
  });

  test('gets the section back when the user took it out', () => {
    const without = description.replace('## Earlier tries\n\n- The user said: Count it in stats\n\n', '');
    assert.doesNotMatch(without, /Earlier tries/);
    const written = withLook(without, LOOK);
    assert.equal(written, `${without}\n\n## Earlier tries\n\n${WRITTEN}`);
    assert.deepEqual(criteriaOf(written), ['C1']);
  });

  for (const start of ['~~~ ', '## Acceptance criteria', '- ~~~ ', '1. ~~~ ', '> ~~~ ', '```'])
    test(`leaves the criteria readable when its words start with ${start}`, () => {
      for (const look of [
        { ...LOOK, why: `${start}the count` },
        { ...LOOK, differently: start },
      ]) {
        const written = withLook(description, look);
        assert.deepEqual(criteriaOf(written), ['C1'], written);
        assert.match(sectionIn(written, 'Earlier tries'), /### What to do differently\n\n\S/);
      }
    });
});
