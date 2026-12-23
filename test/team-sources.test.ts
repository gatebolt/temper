import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { STORY_FACTS } from '../lib/team/core/roles/example-facts.ts';
import { sourceProblem, sourcesIn, type Source } from '../lib/team/core/sources.ts';
import { startLines } from './helpers/handoff-text.ts';

const FOLDER = '.scratch/pick-queue/research/sources/';
const COPY = `${FOLDER}intro.html`;
const LINK = 'https://docs.bullmq.io/guide?tab=a:b#the-basics';
const CODE = 'const jobs = new Map<string, Job>();\nfor (let i = 0; i < jobs.size; i++) {\n  run(i);\n}\n';

const pageSource = (quote: string, line = 2): Source => ({ origin: LINK, copy: COPY, line, quote });
const pageProblem = (page: string, quote: string, line?: number) =>
  sourceProblem(pageSource(quote, line), { copy: page, original: null }, FOLDER);
const notAt = (quote: string, line = 2) => `sources: the quote is not at ${COPY}:${line}: "${quote}"`;

function researcherHandoff(source: string) {
  const text = [
    ...startLines('researcher'),
    'topic: Which queue fits?',
    'research: .scratch/pick-queue/research/queue.md',
    `sources:\n- ${source}`,
    'options:\n- BullMQ\n- pg-boss',
    'recommendation: pg-boss',
    'done',
  ].join('\n');
  return readHandoff('card.researcher.r1.s1.md', text, { ...STORY_FACTS, designFiles: null, changedFiles: [] });
}

function sourcesOf(source: string): Source[] {
  const read = researcherHandoff(source);
  assert.ok('kind' in read && read.kind === 'done', JSON.stringify(read));
  return sourcesIn(read);
}

test('a source is its origin, its copy with a line, and its quote', () => {
  assert.deepEqual(sourcesOf(`${LINK} — ${COPY}:212 — "BullMQ is a Node.js library"`), [
    { origin: LINK, copy: COPY, line: 212, quote: 'BullMQ is a Node.js library' },
  ]);
  assert.deepEqual(sourcesOf(`lib/queue.ts:7 – ${COPY}:7 – "run(i)"`), [
    { origin: 'lib/queue.ts:7', copy: COPY, line: 7, quote: 'run(i)' },
  ]);
});

test('a quote with quotation marks, dashes and something like a copy in it is read whole', () => {
  const quote = `use "add" — a.html:3 — "not push" – ever`;
  assert.deepEqual(sourcesOf(`${LINK} — ${COPY}:2 — "${quote}"`), [pageSource(quote)]);
});

for (const [what, source] of [
  ['in the old shape, with no copy', `${LINK} — "BullMQ is a Node.js library"`],
  ['whose copy has no line', `${LINK} — ${COPY} — "BullMQ"`],
  ['at line 0', `${LINK} — ${COPY}:0 — "BullMQ"`],
  ['from line 0 of a file', `lib/queue.ts:0 — ${COPY}:1 — "BullMQ"`],
  ['from a file without a line', `lib/queue.ts — ${COPY}:1 — "BullMQ"`],
  ['with an empty quote', `${LINK} — ${COPY}:2 — ""`],
]) {
  test(`a source ${what} is refused with the shape`, () => {
    assert.deepEqual(researcherHandoff(source), {
      refused: `researcher handoff: sources: expected "sources:" then "- <https link, or file:line> — <copy>:<line> — "<quote>"" lines: ${source}`,
    });
  });
}

for (const [what, page, quote] of [
  ['as it is', '<p>\nBullMQ is a library', 'BullMQ is a library'],
  ['over two lines', '<p>\nBullMQ is\r\n    a library', 'BullMQ is a library'],
  ['broken by tags', '<p>\nCall <code>add</code>(<b class="x">job</b>) now', 'Call add(job) now'],
  ['broken by a tag over two lines', '<p>\nSee the <a\n  href="/a-long-link"\n>docs</a>.', 'See the docs.'],
  ['that starts after a tag begun on the line before', '<a\n  href="/x">BullMQ</a> is it', 'BullMQ is it'],
  ['just before a tag that ends on the next line', '<p>\nBullMQ <a\n  href="/a-long-link">is</a> it', 'BullMQ is'],
  ['broken by a comment', '<p>\nVersion <!-- -->20<!-- --> is out', 'Version 20 is out'],
  ['with its characters escaped', '<p>\nR&amp;D&nbsp;&lt;b&gt; &quot;it&#39;s&quot;', `R&D <b> "it's"`],
  ['with a type written as a page must', '<p>\n<code>Map&lt;string&gt;</code> &amp; more', 'Map<string> & more'],
  ['of an escaped escape', '<p>\nWrite &amp;lt; for it', 'Write &lt; for it'],
  ['copied with its tags', '<p>\nCall <code>add</code> &amp; go', 'Call <code>add</code> &amp; go'],
]) {
  test(`a quote ${what} is found`, () => assert.equal(pageProblem(page, quote), null));
}

for (const [what, page, quote] of [
  ['made up', '<p>\nBullMQ is a library', 'BullMQ is a service'],
  ['that starts one line later', '<p>\nBullMQ is\na library', 'a library'],
  ['that starts one line later, after a tag', '<p>\nBullMQ <a\n  href="/x">is</a> it', 'is it'],
  ['that starts one line earlier', 'BullMQ is\na library', 'BullMQ is a library'],
  ['that joins two real pieces', '<p>\nBullMQ is fast and it is a library', 'BullMQ is a library'],
  ['with another type between the same words', '<p>\nnew Map<string, Job>()', 'new Map<number, Job>()'],
  ['of spaces', '<p>\nBullMQ is a library', '  '],
  ['of tags', '<p>\n<b> </b>BullMQ', '<b> </b>'],
  ['past the end of the copy', '<p>', 'BullMQ'],
]) {
  test(`a quote ${what} is refused`, () => assert.equal(pageProblem(page, quote), notAt(quote)));
}

test('a copy that is not committed is refused', () => {
  assert.equal(
    sourceProblem(pageSource('BullMQ'), { copy: null, original: null }, FOLDER),
    `sources: ${COPY} is not committed under ${FOLDER}`,
  );
});

const repoSource = (quote: string, line: number, origin = `lib/queue.ts:${line}`): Source => ({
  origin,
  copy: `${FOLDER}queue.ts`,
  line,
  quote,
});

test('a file in the repo is a source, with < and > in its code', () => {
  for (const [quote, line] of [
    ['new Map<string, Job>()', 1],
    ['for (let i = 0; i < jobs.size', 2],
    ['i++) { run(i); }', 2],
    ['<string, Job>', 1],
  ] as const)
    assert.equal(sourceProblem(repoSource(quote, line), { copy: CODE, original: CODE }, FOLDER), null, quote);
});

test('a quote that leaves out what stands between < and > in code is refused', () => {
  assert.equal(
    sourceProblem(repoSource('new Map()', 1), { copy: CODE, original: CODE }, FOLDER),
    `sources: the quote is not at ${FOLDER}queue.ts:1: "new Map()"`,
  );
});

test('an edited copy of a file in the repo is refused', () => {
  const texts = { copy: `${CODE}// edited\n`, original: CODE };
  assert.equal(
    sourceProblem(repoSource('run(i)', 3), texts, FOLDER),
    `sources: ${FOLDER}queue.ts is not the same as lib/queue.ts in the repo`,
  );
});

test('a file the repo does not have is refused', () => {
  assert.equal(
    sourceProblem(repoSource('run(i)', 3), { copy: CODE, original: null }, FOLDER),
    'sources: lib/queue.ts is not in the repo',
  );
});

test('a file in the repo whose own line is another one than the line in its copy is refused', () => {
  assert.equal(
    sourceProblem(repoSource('run(i)', 3, 'lib/queue.ts:1'), { copy: CODE, original: CODE }, FOLDER),
    `sources: the quote is not at ${FOLDER}queue.ts:1: "run(i)"`,
  );
});
