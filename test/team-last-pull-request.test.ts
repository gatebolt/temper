import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { lastPullRequestText, whatYouGetIn, type ProjectFacts } from '../lib/team/core/project/last-pull-request.ts';
import { cardLink } from '../lib/watch/card-link.ts';

const INVISIBLE = '\u200B';
const BOARD = { url: 'https://kaneo.test', workspaceId: 'w1', projectId: 'p1' };
const linkTo = (number: number, title: string) => cardLink({ id: `c${number}`, ticket: `KAN-${number}`, title }, BOARD);
const BY_HAND = `not by temper: ${linkTo(18, 'Test the project')} was moved to Done by hand`;
const NOTHING_ELSE = { bugsFixed: [], leftOpen: [] };

const textOf = (facts: Partial<ProjectFacts>): string =>
  lastPullRequestText({ whatYouGet: null, tickets: [], wholeApp: BY_HAND, ...NOTHING_ELSE, ...facts });
const linesOf = (facts: Partial<ProjectFacts>): string[] => textOf(facts).split('\n');

test('it has the layout of decision 11', () => {
  const text = textOf({
    whatYouGet: ['Add a link and get a short code', 'Open a short link'],
    tickets: [
      { card: linkTo(11, 'Add a link'), pullRequest: 41, isTested: true },
      { card: linkTo(12, 'Open a link'), pullRequest: 42, isTested: true },
    ],
    bugsFixed: [linkTo(19, 'A link is lost'), linkTo(20, 'A code is empty')],
    leftOpen: ['KAN-11: The Reviewer (task 1, round 1): minor: R1 rename rows'],
  });
  const address = 'https://kaneo.test/dashboard/workspace/w1/project/p1/task';
  assert.equal(
    text,
    [
      'What you get',
      '- Add a link and get a short code',
      '- Open a short link',
      '',
      'Tickets',
      '',
      '| Ticket | Pull request | Tested |',
      '|---|---|---|',
      `| [KAN-11: Add a link](${address}/c11) | #41 | pass |`,
      `| [KAN-12: Open a link](${address}/c12) | #42 | pass |`,
      '',
      `Whole app tested: not by temper: [KAN-18: Test the project](${address}/c18) was moved to Done by hand`,
      `Bugs found and fixed on the way: 2 ([KAN-19: A link is lost](${address}/c19), [KAN-20: A code is empty](${address}/c20))`,
      'Left open:',
      '- KAN-11: The Reviewer (task 1, round 1): minor: R1 rename rows',
    ].join('\n'),
  );
});

test('without a pull request, a test, a bug or a remark, each place says so', () => {
  const lines = linesOf({ tickets: [{ card: linkTo(11, 'Add a link'), pullRequest: null, isTested: false }] });
  assert.ok(lines.includes(`| ${linkTo(11, 'Add a link')} | none | none |`), lines.join('\n'));
  assert.deepEqual(lines.slice(-2), ['Bugs found and fixed on the way: 0', 'Left open: none']);
});

describe('what people and roles wrote cannot break the layout, or name anybody', () => {
  const HOSTILE = 'a | b @octocat #12 <details> ```sh';
  const HARMLESS = `a | b @${INVISIBLE}octocat #${INVISIBLE}12 \\<details> \\\`\\\`\\\`sh`;

  test('in the title of a ticket', () => {
    const row = linesOf({ tickets: [{ card: linkTo(11, HOSTILE), pullRequest: 41, isTested: true }] })[7];
    assert.ok(row.startsWith(`| [KAN-11: ${HARMLESS.replace('|', '\\|')}](https://`), row);
    assert.ok(row.endsWith(') | #41 | pass |'), row);
    assert.equal(row.split(/(?<!\\)\|/).length, 5);
  });

  test('in a remark, in what the user gets, and in the title of a bug or a QA card', () => {
    const lines = linesOf({
      whatYouGet: [HOSTILE],
      leftOpen: [HOSTILE],
      bugsFixed: [linkTo(19, HOSTILE)],
      wholeApp: linkTo(18, HOSTILE),
    });
    assert.equal(lines[1], `- ${HARMLESS}`);
    assert.equal(lines.at(-1), `- ${HARMLESS}`);
    assert.ok(lines.at(-3)?.includes(`1 ([KAN-19: ${HARMLESS}](`), lines.at(-3));
    assert.ok(lines.at(-4)?.includes(`tested: [KAN-18: ${HARMLESS}](`), lines.at(-4));
  });

  for (const start of ['# Big', '> quoted', '~~~', '--- ', '| a | b |']) {
    test(`in a line that starts with ${start}`, () => {
      assert.ok(linesOf({ whatYouGet: [start] })[1].startsWith(`- \\${start.trim()}`));
    });
  }
});

describe('what the user gets', () => {
  const NO_SECTION = '- The Initiative has no "What you get" section';

  test('is read from its section, line by line, without list markers', () => {
    const description =
      'The ask.\n\n## What you get\n\n- Add a link\n\n* Open it\n  1. Count it\nand more\n\n## Scope\n\n- Not this';
    assert.deepEqual(whatYouGetIn(description), ['Add a link', 'Open it', 'Count it', 'and more']);
  });

  for (const [what, description] of [
    ['no section', 'The ask.\n\n## Scope\n\n- This'],
    ['an empty section', '## What you get\n\n## Scope\n\n- This'],
    ['a section with only a code block', '## What you get\n\n```\ncode\n```\n'],
    ['a code block that is never closed', '## What you get\n\n- Add a link\n\n```\ncode'],
  ]) {
    test(`${what}: the pull request says that there is none`, () => {
      assert.equal(whatYouGetIn(description), null);
      assert.equal(linesOf({ whatYouGet: whatYouGetIn(description) })[1], NO_SECTION);
    });
  }
});

describe('many or long remarks', () => {
  test('a long one is cut to 500 characters', () => {
    const line = linesOf({ leftOpen: ['x'.repeat(501)] }).at(-1);
    assert.equal(line, `- ${'x'.repeat(500)}…`);
  });

  test('the text stays under what GitHub takes, and says how many are left out', () => {
    const lines = linesOf({ leftOpen: Array.from({ length: 200 }, (_, i) => `KAN-${i}: ${'long '.repeat(200)}`) });
    assert.ok(lines.join('\n').length < 60_000);
    const shown = lines.filter((line) => line.startsWith('- KAN-')).length;
    assert.ok(shown > 50, String(shown));
    assert.equal(lines.at(-1), `- and ${200 - shown} more, on their tickets`);
  });
});
