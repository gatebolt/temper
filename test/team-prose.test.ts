import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BANNED_WORDS, LONGEST_SENTENCE, proseProblems } from '../lib/team/core/prose.ts';

function sentence(length: number): string {
  return `${Array.from({ length }, () => 'word').join(' ')}.`;
}

const TOO_LONG = sentence(26);
const long = (text: string) => ({ kind: 'long-sentence', text });
const banned = (text: string) => ({ kind: 'banned-word', text });

test('proseProblems: a sentence of more than 25 words is flagged', () => {
  assert.equal(LONGEST_SENTENCE, 25);
  assert.deepEqual(proseProblems(`Short one. ${TOO_LONG} Another short one.`), [long(TOO_LONG)]);
  assert.deepEqual(proseProblems(sentence(25)), []);
});

for (const end of ['.', '!', '?']) {
  test(`proseProblems: "${end}" ends a sentence`, () => {
    assert.deepEqual(proseProblems(`${sentence(20).slice(0, -1)}${end} ${sentence(20)}`), []);
  });
}

test('proseProblems: a sentence wrapped over lines is one sentence', () => {
  const wrapped = `${sentence(13).slice(0, -1)}\n${sentence(13)}`;
  assert.deepEqual(proseProblems(wrapped), [long(TOO_LONG)]);
});

for (const [what, markdown] of [
  ['list items', `- ${sentence(20).slice(0, -1)}\n- ${sentence(20).slice(0, -1)}\n1. ${sentence(20).slice(0, -1)}`],
  ['paragraphs', `${sentence(20).slice(0, -1)}\n\n${sentence(20)}`],
  ['the text around a code block', `${sentence(20).slice(0, -1)}:\n\`\`\`\nx\n\`\`\`\n${sentence(20)}`],
  ['a heading and the text under it', `# ${sentence(30)}\n${sentence(20)}`],
  ['table rows', `| ${sentence(30)} seamless |\n|---|`],
  ['fenced code', `\`\`\`sh\nnpm install --save-dev ${sentence(30)} seamless\n\`\`\``],
  ['fenced code on a list item', `- \`\`\`sh\n  npm install ${sentence(30)} seamless\n  \`\`\``],
  ['inline code', `Run \`npm install ${sentence(30)} seamless\` now.`],
  ['a URL, which is not a word', `${sentence(25).slice(0, -1)} https://example.com/seamless/robust.`],
  ['a link target', `${sentence(24).slice(0, -1)} [here](docs/robust.md).`],
  ['dashes and quote markers, which are not words', `> ${sentence(12).slice(0, -1)} —\n> ${sentence(13)}`],
  ['words that only contain a banned word', 'The robust_name, unrealm and beacon-like things.'],
] as const) {
  test(`proseProblems: ${what} raise nothing`, () => {
    assert.deepEqual(proseProblems(markdown), []);
  });
}

test('proseProblems: a URL that ends a sentence does not join it to the next', () => {
  assert.deepEqual(proseProblems(`${sentence(20).slice(0, -1)} https://example.com. ${sentence(20)}`), []);
});

test('proseProblems: inline code and URLs are shown as … in a flagged sentence', () => {
  assert.deepEqual(proseProblems(`\`a\` https://example.com ${TOO_LONG}`), [long(`… … ${TOO_LONG}`)]);
});

for (const [written, found] of [
  ['It works seamlessly.', ['seamlessly']],
  ['We are Leveraging it, and leveraged it.', ['Leveraging', 'leveraged']],
  [
    'Delving into the synergies of holistically robust tapestries.',
    ['Delving', 'synergies', 'holistically', 'robust', 'tapestries'],
  ],
  [
    'This serves as a deep dive, in\norder to showcase best practice.',
    ['serves as', 'deep dive', 'in order to', 'showcase', 'best practice'],
  ],
  ['A **cutting-edge** [game-changer](x.md).', ['cutting-edge', 'game-changer']],
] as const) {
  test(`proseProblems: filler is flagged in "${written}"`, () => {
    assert.deepEqual(proseProblems(written), found.map(banned));
  });
}

test('proseProblems: filler in a list item is flagged', () => {
  assert.deepEqual(proseProblems('- a comprehensive guide'), [banned('comprehensive')]);
});

test('BANNED_WORDS: entries the source table qualifies are left out', () => {
  for (const word of ['landscape', 'keen', 'genuine', 'symphony', 'embrace', 'load-bearing', 'features', 'presents']) {
    assert.ok(!BANNED_WORDS.includes(word), word);
  }
});

test('proseProblems: an unclosed code block is a problem', () => {
  assert.deepEqual(proseProblems('Fine.\n```\nseamless'), [
    { kind: 'unclosed-fence', text: 'the code block opened on line 2 is never closed' },
  ]);
});
