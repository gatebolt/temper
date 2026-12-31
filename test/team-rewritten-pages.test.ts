import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import { rewrittenInWords, rewrittenPagesIn, type RewrittenPage } from '../lib/team/core/roles/rewritten-pages.ts';
import { startLines } from './helpers/handoff-text.ts';

const COMMIT = 'commit: 9f8e7d6';
const README_CHANGED = [COMMIT, 'docs:', '- README.md'];
const ITEM = "README.md — it was the starter template's text, and this card made it wrong — kept: Testing and checks";

function report(lines: readonly string[], changedFiles: readonly string[]): ReturnType<typeof readHandoff> {
  const text = [...startLines('tech-writer'), ...lines, 'done'].join('\n');
  return readHandoff('card.tech-writer.r1.s1.md', text, {
    ...STORY_FACTS,
    changedFiles: [...changedFiles],
    committedFiles: [...changedFiles],
  });
}

function pagesOf(lines: readonly string[]): RewrittenPage[] {
  const read = report(lines, ['README.md']);
  assert.ok('kind' in read && read.kind === 'done', JSON.stringify(read));
  return rewrittenPagesIn(read);
}

function assertRefused(read: ReturnType<typeof readHandoff>, reason: string): void {
  assert.deepEqual(read, { refused: `tech-writer handoff: ${reason}` });
}

test('a rewritten page is read with why it was rewritten and what was kept', () => {
  assert.deepEqual(pagesOf([...README_CHANGED, 'rewritten:', `- ${ITEM}`]), [
    {
      page: 'README.md',
      why: "it was the starter template's text, and this card made it wrong",
      kept: 'Testing and checks',
    },
  ]);
});

test('a page written with ./ is the same page, under either key', () => {
  const [page] = pagesOf([...README_CHANGED, 'rewritten:', `- ./${ITEM}`]);
  assert.equal(page.page, 'README.md');
  assert.equal(pagesOf([COMMIT, 'docs:', '- ./README.md', 'rewritten:', `- ${ITEM}`]).length, 1);
});

test('a reason with dashes in it is read whole', () => {
  const item = 'README.md — the template — all of it — was wrong — kept: nothing';
  assert.deepEqual(pagesOf([...README_CHANGED, 'rewritten:', `- ${item}`]), [
    { page: 'README.md', why: 'the template — all of it — was wrong', kept: 'nothing' },
  ]);
});

test('a report without the key has no rewritten pages', () => {
  assert.deepEqual(pagesOf(README_CHANGED), []);
});

test('an item that does not say what was kept is refused, showing the shape', () => {
  assertRefused(
    report([...README_CHANGED, 'rewritten:', '- README.md — it was wrong'], ['README.md']),
    'rewritten: expected "rewritten:" then "- <path> — <why you rewrote it> — kept: <what you kept, or nothing>" lines: README.md — it was wrong',
  );
});

test('a rewritten page that is not under docs is refused', () => {
  const item = '- docs/cli.md — it was wrong — kept: nothing';
  assertRefused(
    report([...README_CHANGED, 'rewritten:', item], ['README.md', 'docs/cli.md']),
    'rewritten: docs/cli.md is not under docs',
  );
});

test('a rewritten page beside a report that changed no doc is refused', () => {
  assertRefused(
    report(['docs: none — nothing changed', 'rewritten:', `- ${ITEM}`], []),
    'rewritten: README.md is not under docs',
  );
});

test('a rewritten page is said in two sentences, with one full stop each', () => {
  const words = 'README.md: the template was wrong. Kept: Testing and checks.';
  assert.equal(
    rewrittenInWords({ page: 'README.md', why: 'the template was wrong', kept: 'Testing and checks' }),
    words,
  );
  assert.equal(
    rewrittenInWords({ page: 'README.md', why: 'the template was wrong.', kept: 'Testing and checks.' }),
    words,
  );
});

test('a page that one report lists twice is there once, as listed last', () => {
  const again = './README.md — the commands changed — kept: nothing';
  assert.deepEqual(pagesOf([...README_CHANGED, 'rewritten:', `- ${ITEM}`, `- ${again}`]), [
    { page: 'README.md', why: 'the commands changed', kept: 'nothing' },
  ]);
});
