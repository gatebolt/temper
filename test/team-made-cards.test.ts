import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { criteriaOf } from '../lib/team/core/criteria.ts';
import {
  isMainCardOf,
  mainCardText,
  mainMarker,
  markerIn,
  type WhyApart,
} from '../lib/team/core/project/made-cards.ts';

const COMMIT = '1a2b3c4d5e6f78901a2b3c4d5e6f78901a2b3c4d';
const CONFLICT: WhyApart = { kind: 'conflict', files: ['src/links.ts', 'docs/a `b`.md'] };
const textOf = (why: WhyApart) =>
  mainCardText({ initiative: 'KAN-1', main: 'main', branch: 'project/KAN-1-ship-it', mainCommit: COMMIT, why });
const landed = (description: string) => `PR: https://github.com/o/app/pull/7\n\n${description}`;

describe('the marker of a card that temper made', () => {
  test('is its first line, also once the link of its pull request stands above it', () => {
    const { description } = textOf(CONFLICT);
    for (const text of [description, landed(description), `\n\n${description}`])
      assert.equal(markerIn(text), 'Main into KAN-1, at 1a2b3c4d5e6f');
    assert.equal(mainMarker('KAN-1', COMMIT), markerIn(description));
    assert.equal(markerIn(''), '');
  });

  test('is of one project only', () => {
    const { description } = textOf(CONFLICT);
    assert.equal(isMainCardOf('KAN-1', { description: landed(description) }), true);
    for (const other of ['KAN-11', 'KAN', 'APP-1']) assert.equal(isMainCardOf(other, { description }), false);
    assert.equal(isMainCardOf('KAN-1', { description: `See this:\n${description}` }), false);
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
