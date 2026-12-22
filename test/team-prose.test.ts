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
  ['a fenced block in a quote', `> \`\`\`sh\n> a seamless ${sentence(30)}\n>\n> robust\n> \`\`\``],
  ['leading front matter', `---\ntitle: a seamless guide\ndescription: ${sentence(30)}\n---\nShort.`],
  ['an indented code block', `Run this:\n\n    seamless ${sentence(30)}\n\n    robust\n\tleverage`],
  ['an indented code block after a heading', `## Run\n    seamless`],
  ['indented code after a list and a heading', '- a\n\n## Run\n\n    seamless'],
  ['indented code after a list and a table', '- a\n\n| x |\n\n    seamless'],
  ['indented code after a list and a fenced block', '- a\n\n```\nx\n```\n\n    seamless'],
  ['a quoted fence with no closing line', '> ```\n> seamless'],
  ['a fence line in an HTML comment', '<!--\n```\n-->\nShort.'],
  ['HTML comments', `a <!-- seamless --> b\n<!--\n${sentence(30)}\n\nrobust\n-->`],
  ['technical words', 'Unpack the archive. Names use underscores. The auth realm, a web beacon and a paradigm.'],
  ['function words that only look like a phrase', 'Due tos, thes future looked bright and ins order to.'],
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
  ['They serve as one, served as two and are serving as three.', ['serve as', 'served as', 'serving as']],
  ['We dived into it, with two deep dives.', ['dived into', 'deep dives']],
  [
    'The future looks bright, only time will tell, at its core.',
    ['The future looks bright', 'only time will tell', 'at its core'],
  ],
  ['Due to the fact that it thrives.', ['Due to the fact that', 'thrives']],
  ['A **cutting-edge** [game-changer](x.md).', ['cutting-edge', 'game-changer']],
] as const) {
  test(`proseProblems: filler is flagged in "${written}"`, () => {
    assert.deepEqual(proseProblems(written), found.map(banned));
  });
}

test('proseProblems: filler in a list item is flagged', () => {
  assert.deepEqual(proseProblems('- a comprehensive guide'), [banned('comprehensive')]);
});

for (const [what, markdown] of [
  ['text after a quoted fence that its quote closes', '> ```\n> a\n\nseamless'],
  ['text after empty front matter', '---\n---\nseamless\n---'],
  ['a paragraph under a list item that opens a fenced block', '- ```\n  x\n  ```\n\n    seamless'],
  ['a paragraph under a list item with an indented fenced block', '- a\n\n  ```\n  x\n  ```\n\n    seamless'],
  ['text after a comment opener in a fenced block', '```html\n<!--\n```\nseamless -->'],
  ['a list item indented under another', '- one\n\n    - a seamless two'],
  ['a paragraph indented under a list item', '- one\n\n    a seamless two'],
  ['an indented line that continues a paragraph', 'One\n    seamless two'],
  ['a comment marker written as code', 'Write `<!--` for a seamless --> arrow.'],
  ['text under a rule that is not front matter', 'Intro.\n\n---\nseamless\n---'],
] as const) {
  test(`proseProblems: ${what} is still prose`, () => {
    assert.deepEqual(proseProblems(markdown), [banned('seamless')]);
  });
}

test('proseProblems: front matter does not shift the line of an unclosed code block', () => {
  assert.deepEqual(proseProblems('---\na: b\n---\n```'), [
    { kind: 'unclosed-fence', text: 'the code block opened on line 4 is never closed' },
  ]);
});

test('proseProblems: an HTML comment does not shift the line of an unclosed code block', () => {
  assert.deepEqual(proseProblems('<!--\na\n-->\n```'), [
    { kind: 'unclosed-fence', text: 'the code block opened on line 4 is never closed' },
  ]);
});

test('BANNED_WORDS: entries the source table qualifies are left out', () => {
  for (const word of [
    'underscore',
    'unpack',
    'realm',
    'beacon',
    'paradigm',
    'landscape',
    'keen',
    'genuine',
    'symphony',
    'embrace',
    'load-bearing',
    'features',
    'presents',
  ]) {
    assert.ok(!BANNED_WORDS.includes(word), word);
  }
});

test('proseProblems: an unclosed code block is a problem', () => {
  assert.deepEqual(proseProblems('Fine.\n```\nseamless'), [
    { kind: 'unclosed-fence', text: 'the code block opened on line 2 is never closed' },
  ]);
});
