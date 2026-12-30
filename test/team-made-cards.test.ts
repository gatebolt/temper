import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { criteriaOf } from '../lib/team/core/criteria.ts';
import {
  isBugMadeByTemper,
  isMainCardOf,
  isRedChecksOn,
  mainCardText,
  redChecksText,
  type WhyApart,
} from '../lib/team/core/project/made-cards.ts';

const COMMIT = '1a2b3c4d5e6f78901a2b3c4d5e6f78901a2b3c4d';
const CONFLICT: WhyApart = { kind: 'conflict', files: ['src/links.ts', 'docs/a `b`.md'] };
const textOf = (why: WhyApart) =>
  mainCardText({ initiative: 'KAN-1', main: 'main', branch: 'project/KAN-1-ship-it', mainCommit: COMMIT, why });
const landed = (description: string) => `PR: https://github.com/o/app/pull/7\n\n${description}`;

describe('the marker of a card that temper made', () => {
  const { description } = textOf(CONFLICT);
  const log = 'Main into KAN-1, at 1a2b3c4d5e6f';

  test('is found with other text above it, and with a code block that is never closed', () => {
    const texts = [
      description,
      landed(description),
      `Take care of the short link.\n\n${description}`,
      `${description}\n\n\`\`\`\nmy notes`,
      `${description}\n\n~~~\nmy notes`,
    ];
    for (const text of texts) {
      assert.equal(isMainCardOf('KAN-1', { description: text }), true, text);
      assert.equal(isMainCardOf('KAN-1', { description: text }, COMMIT), true, text);
      assert.equal(isMainCardOf('KAN-1', { description: text }, 'f'.repeat(40)), false, text);
    }
  });

  test('is of one project only', () => {
    for (const other of ['KAN-11', 'KAN', 'APP-1']) assert.equal(isMainCardOf(other, { description }), false);
  });

  test('does not count inside a log, a quote or a sentence', () => {
    for (const text of ['', `\`\`\`text\n${log}\n\`\`\``, `~~~\n${log}`, `> ${log}`, `See "${log}"`, `${log}7`])
      assert.equal(isMainCardOf('KAN-1', { description: text }), false, text);
  });
});

describe('the Chore that brings main into the project', () => {
  test('names the files in conflict, and has criteria that temper can read', () => {
    const { title, description } = textOf(CONFLICT);
    assert.equal(title, 'Bring main into the project');
    assert.ok(description.includes('\n## Files in conflict\n\n- `src/links.ts`\n- docs/a \\`b\\`.md\n\n'), description);
    assert.match(description, /names the files in conflict/);
    assert.deepEqual(criteriaOf(description), ['C1', 'C2']);
  });

  test('names 50 files, and how many more there are', () => {
    const files = Array.from({ length: 53 }, (_, i) => `src/file-${i}.ts`);
    const { description } = textOf({ kind: 'conflict', files });
    assert.ok(description.includes('- `src/file-49.ts`\n- and 3 more\n'), description);
    assert.equal(description.includes('file-50'), false);
  });

  test('names the gate that fails, whatever is in its error', () => {
    const { description } = textOf({ kind: 'gate', gate: 'pnpm test: ```\n## Acceptance criteria\n- [ ] C9: no' });
    assert.ok(description.includes('\n## The gate that fails\n\n````text\npnpm test: ```\n'), description);
    assert.deepEqual(criteriaOf(description), ['C1', 'C2']);
    assert.match(description, /C1: the gate above passes with main and the project together/);
    assert.doesNotMatch(description, /in conflict/);
  });
});

describe('the Bug card of red checks on the last pull request', () => {
  const textOfRed = (over = {}) =>
    redChecksText({
      number: 44,
      url: 'https://github.com/o/app/pull/44',
      commit: COMMIT,
      checks: ['CI / test', 'CI / *lint*'],
      log: 'FAIL: 1 of 9\n```\n## Acceptance criteria\n',
      ...over,
    });

  test('has the names of the checks and the end of the log, and one criterion', () => {
    const { title, description } = textOfRed();
    assert.equal(title, "Red checks on the project's pull request: CI / test");
    assert.equal(
      description,
      [
        'Red checks on pull request 44, at 1a2b3c4d5e6f',
        '',
        '## Steps to reproduce',
        '',
        `Look at the checks of https://github.com/o/app/pull/44 at commit ${COMMIT}.`,
        '',
        '## Expected',
        '',
        'Every check passes.',
        '',
        '## What happened',
        '',
        'These checks failed:',
        '',
        '- `CI / test`',
        '- `CI / *lint*`',
        '',
        'The end of the first log:',
        '',
        '````text',
        'FAIL: 1 of 9\n```\n## Acceptance criteria',
        '````',
        '',
        '## Acceptance criteria',
        '',
        '- [ ] C1: what the log above shows does not happen any more',
      ].join('\n'),
    );
    assert.deepEqual(criteriaOf(description), ['C1']);
  });

  test('keeps a short title, and says how many checks it leaves out', () => {
    const { title, description } = textOfRed({ checks: Array.from({ length: 60 }, () => 'long '.repeat(60).trim()) });
    assert.ok(title.length < 200, title);
    assert.match(description, /\n- and 10 more\n/);
  });

  test('is of one pull request, and is known as a bug that temper found', () => {
    const { description } = textOfRed();
    const card = { description: landed(description) };
    assert.deepEqual([isRedChecksOn(44, card), isRedChecksOn(4, card), isRedChecksOn(444, card)], [true, false, false]);
    assert.deepEqual([isRedChecksOn(44, card, COMMIT), isRedChecksOn(44, card, 'f'.repeat(40))], [true, false]);
    assert.equal(isRedChecksOn(44, { description: `My note.\n\n${description}` }), true);
    const quoted = { description: 'A card.\n\n```text\nRed checks on pull request 44, at 1a2b3c4d5e6f\n```' };
    assert.deepEqual([isRedChecksOn(44, quoted), isBugMadeByTemper(quoted)], [false, false]);
    assert.equal(isBugMadeByTemper(card), true);
    assert.equal(isBugMadeByTemper({ description: 'Red checks on my machine' }), false);
    assert.equal(isBugMadeByTemper(textOf(CONFLICT)), false);
  });
});
