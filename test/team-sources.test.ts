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

const pageSource = (quote: string): Source => ({ origin: LINK, copy: COPY, line: 2, quote });
const savedProblem = (copy: string, quote: string) =>
  sourceProblem(pageSource(quote), { copy, original: null }, FOLDER);
const pageProblem = (page: string, quote: string) => savedProblem(`<!DOCTYPE html>${page}`, quote);
const notAt = (quote: string) =>
  `sources: the quote "${quote}" is not at ${COPY}:2: quote the words exactly as they stand at that line`;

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
  const facts = { ...STORY_FACTS, designFiles: null, changedFiles: [], committedFiles: [] };
  return readHandoff('card.researcher.r1.s1.md', text, facts);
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
  ['with characters escaped by number', '<p>\nDon&#39;t&#160;use &#8212; &#64;me', "Don't use — @me"],
  ['with characters escaped by hex number', '<p>\nDon&#x27;t use &#X2014; &#x1F600;', "Don't use — 😀"],
  [
    'with typographic characters escaped by name',
    '<p>\n&ldquo;It&rsquo;s&rdquo; &lsquo;a&apos; &mdash; b &ndash; c&hellip;',
    "“It’s” ‘a' — b – c…",
  ],
  [
    'beside a number that is no character',
    '<p>\n&#1114112; &#x110000; &#99999999999; is it',
    '&#1114112; &#x110000; &#99999999999; is it',
  ],
  ['beside a name that is not known', '<p>\n&constructor; &amp; it', '&constructor; & it'],
  ['of an escaped number', '<p>\nWrite &amp;#39; for it', 'Write &#39; for it'],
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

for (const [what, copy, found] of [
  ['with no doctype and no html tag', 'import x\nconst jobs = new Map<string, Job>();', false],
  ['with an html tag', '<html lang="en">\nconst jobs = new Map<string, Job>();', true],
  ['with a doctype', '<!doctype html>\nconst jobs = new Map<string, Job>();', true],
] as const) {
  test(`a copy ${what} is ${found ? '' : 'not '}read as a page, and always as it is written`, () => {
    assert.equal(savedProblem(copy, 'new Map()'), found ? null : notAt('new Map()'));
    assert.equal(savedProblem(copy, 'new Map<string, Job>()'), null);
  });
}

test('a copy that is not committed is refused', () => {
  assert.equal(
    sourceProblem(pageSource('BullMQ'), { copy: null, original: null }, FOLDER),
    `sources: ${COPY} is not committed under ${FOLDER}: commit the copy there, with git add -f`,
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
    `sources: the quote "new Map()" is not at ${FOLDER}queue.ts:1: quote the words exactly as they stand at that line`,
  );
});

test('an edited copy of a file in the repo is refused', () => {
  const texts = { copy: `${CODE}// edited\n`, original: CODE };
  assert.equal(
    sourceProblem(repoSource('run(i)', 3), texts, FOLDER),
    `sources: ${FOLDER}queue.ts is not the same as lib/queue.ts in the repo: undo any change to lib/queue.ts, copy it again, whole, and commit the copy`,
  );
});

test('a file the repo does not have is refused', () => {
  assert.equal(
    sourceProblem(repoSource('run(i)', 3), { copy: CODE, original: null }, FOLDER),
    'sources: lib/queue.ts is not in the repo: name a file that is in the repo',
  );
});

test('a file in the repo whose own line is another one than the line in its copy is refused', () => {
  const code = 'run(i)\nrun(i)\nrun(i)\n';
  assert.equal(
    sourceProblem(repoSource('run(i)', 3, 'lib/queue.ts:1'), { copy: code, original: code }, FOLDER),
    `sources: the line in ${FOLDER}queue.ts and in lib/queue.ts must be the same: give the same line in both`,
  );
});
