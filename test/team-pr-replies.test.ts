import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPosted, type Promised } from '../lib/team/core/pull-request/new-comments.ts';
import { changedReply, readReply, readyReply, seenReply, stoppedReply } from '../lib/team/core/pull-request/replies.ts';
import { isByTemper, markIn, type Moment, type PrReply } from '../lib/team/core/pull-request/reply-mark.ts';
import type { CommentAnswer, PrComment } from '../lib/team/core/types.ts';

const BUTTON: PrComment = { id: 'comment-1', author: 'ana', text: 'The button should say "Download"', place: null };
const JSON_FILE: PrComment = {
  id: 'line-2',
  author: 'ana',
  text: 'Why not JSON?',
  place: { file: 'lib/export/csv.ts', line: 12 },
};
const MOVE: PrComment = { id: 'review-3', author: 'ben', text: 'Move the button', place: null };
const THREE = [BUTTON, JSON_FILE, MOVE];
const THREE_ANSWERS: CommentAnswer[] = [
  { n: 1, kind: 'change', words: 'the button\'s text becomes "Download"' },
  { n: 2, kind: 'no change', words: 'the design asks for a CSV file' },
  { n: 3, kind: 'unclear', words: 'which of the two buttons do you mean?' },
];
const THREE_READ = `> The button should say "Download"

🔧 temper: Tech lead: the button's text becomes "Download". The Engineer makes this change.

> lib/export/csv.ts:12: Why not JSON?

🔧 temper: Tech lead: no change needed: the design asks for a CSV file.

> Move the button

🔧 temper: Tech lead: which of the two buttons do you mean? Please answer in a new comment.

Don't merge yet.`;

const COMMIT = 'abc1234def5678abc1234def5678abc1234def56';
const CHANGE = { summary: 'the button now says "Download"', commit: COMMIT };
const STOP = {
  at: 1_766_750_400_000,
  ticket: 'TEMPER-9',
  happened: 'QA failed three times',
  questions: [],
  needed: 'say what to do',
};
const ASKED = { ...STOP, happened: 'The Engineer (the whole card, round 2) asks you:' };
const promised = (comments: readonly PrComment[], isChanged: boolean): Promised => ({
  ids: comments.map(({ id }) => id),
  isChanged,
});
const withoutMark = ({ text, mark }: PrReply) => {
  assert.ok(text.endsWith(`\n\n${mark}`));
  return text.slice(0, -`\n\n${mark}`.length);
};

type Case = { name: string; reply: PrReply; moment: Moment; text: string; unclear?: string[] };
const casesFor = (comments: readonly PrComment[], read: string): Case[] => [
  {
    name: 'read',
    reply: readReply(comments, THREE_ANSWERS.slice(0, comments.length), 'tech-lead'),
    moment: 'read',
    text: read,
    unclear: comments.includes(MOVE) ? ['review-3'] : [],
  },
  {
    name: 'changed',
    reply: changedReply(comments, CHANGE),
    moment: 'changed-abc1234',
    text: '🔧 temper: Engineer: the button now says "Download" (abc1234).',
  },
  {
    name: 'ready after a change',
    reply: readyReply(promised(comments, true), [], 'tech-lead'),
    moment: 'ready',
    text: '🔧 temper: the Reviewer, QA and the Check have passed the change. Ready to merge.',
  },
  {
    name: 'ready without a change',
    reply: readyReply(promised(comments, false), [], 'tech-lead'),
    moment: 'ready',
    text: '🔧 temper: the team is done. Ready to merge.',
  },
  {
    name: 'stopped',
    reply: stoppedReply(comments, STOP),
    moment: 'stopped-1766750400000',
    text:
      '🔧 temper: the team has stopped: QA failed three times. ' +
      "What is needed, on the card TEMPER-9: say what to do. Don't merge yet.",
  },
];

const ONE_READ = `> The button should say "Download"

🔧 temper: Tech lead: the button's text becomes "Download". The Engineer makes this change.

Don't merge yet.`;

for (const [comments, cases] of [
  [[BUTTON], casesFor([BUTTON], ONE_READ)],
  [THREE, casesFor(THREE, THREE_READ)],
] as const) {
  for (const { name, reply, moment, text, unclear = [] } of cases) {
    test(`${name}, to ${comments.length} comment(s): the exact text, and a mark that is read back`, () => {
      assert.equal(withoutMark(reply), text);
      assert.deepEqual(markIn(reply.text), { moment, ids: comments.map(({ id }) => id), unclear });
      assert.equal(isByTemper(reply.text), true);
    });
  }
}

for (const [isChanged, outcome] of [
  [true, 'the Reviewer, QA and the Check have passed the change.'],
  [false, 'the team is done.'],
] as const) {
  const result = isChanged ? 'with a change' : 'without a change';
  for (const [what, questions, text] of [
    [
      'one open question',
      [MOVE],
      `> Move the button

🔧 temper: ${outcome} The Tech lead's question about the comment above is still open. Answer it in a new comment, or merge without an answer.`,
    ],
    [
      'two open questions',
      [JSON_FILE, MOVE],
      `> lib/export/csv.ts:12: Why not JSON?

> Move the button

🔧 temper: ${outcome} The Tech lead's questions about the comments above are still open. Answer them in a new comment, or merge without an answer.`,
    ],
  ] as const) {
    test(`the last reply ${result} and ${what} names what is open, in place of "Ready to merge."`, () => {
      const reply = readyReply(promised(THREE, isChanged), questions, 'tech-lead');
      assert.equal(withoutMark(reply), text);
      assert.deepEqual(markIn(reply.text), { moment: 'ready', ids: THREE.map(({ id }) => id), unclear: [] });
      assert.equal(isByTemper(reply.text), true);
    });
  }
}

const readOne = (text: string, answer: Omit<CommentAnswer, 'n'>, place: PrComment['place'] = null) =>
  readReply([{ ...BUTTON, text, place }], [{ n: 1, ...answer }], 'tech-lead');

test('without a change, the pull request does not say to wait', () => {
  assert.equal(
    withoutMark(readOne('Why?', { kind: 'no change', words: 'the design asks for it' })),
    '> Why?\n\n🔧 temper: Tech lead: no change needed: the design asks for it.',
  );
});

test('the answers in another order give the same reply', () => {
  const inOrder = readReply(THREE, THREE_ANSWERS, 'tech-lead');
  assert.deepEqual(readReply(THREE, THREE_ANSWERS.toReversed(), 'tech-lead'), inOrder);
});

test('a comment that has no answer is an error, not left out', () => {
  assert.throws(() => readReply(THREE, THREE_ANSWERS.slice(0, 2), 'tech-lead'), /P3 has no answer/);
});

test('a comment on a whole file is quoted with the file alone', () => {
  const reply = readOne('split this', { kind: 'no change', words: 'no' }, { file: 'lib/a.ts', line: null });
  assert.ok(reply.text.startsWith('> lib/a.ts: split this\n'));
});

test("a role's words that end their own sentence get no second full stop", () => {
  const read = (kind: CommentAnswer['kind'], words: string) => withoutMark(readOne('x', { kind, words }));
  assert.match(read('change', 'it becomes blue.'), /: it becomes blue\. The Engineer/);
  assert.match(read('no change', 'it is blue.'), /: it is blue\.$/);
  assert.match(read('no change', 'is it not blue?'), /: is it not blue\?$/);
  assert.match(read('unclear', 'say which button'), /: say which button\. Please/);
  assert.match(changedReply([BUTTON], { ...CHANGE, summary: 'it is blue.' }).text, /: it is blue \(abc1234\)\.\n/);
  const stopped = stoppedReply([BUTTON], { ...STOP, happened: 'QA failed.', needed: 'which one?' });
  assert.match(stopped.text, /stopped: QA failed\. What is needed, on the card TEMPER-9: which one\? Don't merge/);
});

test('a quote is cut at 300 characters and words at 1,000, before their markup is escaped', () => {
  const long = '*'.repeat(2_000);
  const escaped = (length: number) => `${'\\*'.repeat(length)} … cut to fit`;
  assert.equal(
    withoutMark(readOne(long, { kind: 'no change', words: long })),
    `> ${escaped(300)}\n\n🔧 temper: Tech lead: no change needed: ${escaped(1_000)}.`,
  );
  const asIs = '*'.repeat(300);
  assert.ok(readOne(asIs, { kind: 'no change', words: 'no' }).text.startsWith(`> ${'\\*'.repeat(300)}\n\n`));
  assert.ok(changedReply([BUTTON], { ...CHANGE, summary: long }).text.includes(`${escaped(1_000)} (abc1234).`));
  const stopped = stoppedReply([BUTTON], { ...STOP, happened: long, needed: long }).text;
  assert.equal(stopped.split(`: ${escaped(1_000)}.`).length, 3);
});

for (const [what, questions, list] of [
  [
    'one question',
    ['Which file? A: csv.ts (recommended), B: rows.ts'],
    '- Which file? A: csv.ts (recommended), B: rows.ts',
  ],
  ['three questions', ['Which file?', 'Is a header\nneeded?', 'Why?'], '- Which file?\n- Is a header needed?\n- Why?'],
] as const) {
  test(`a stop with ${what} shows each as an item of a list, and then how to answer`, () => {
    const reply = stoppedReply([BUTTON], { ...ASKED, questions });
    assert.equal(
      withoutMark(reply),
      `🔧 temper: the team has stopped: The Engineer (the whole card, round 2) asks you:

${list}

What is needed, on the card TEMPER-9: say what to do. Don't merge yet.`,
    );
    assert.deepEqual(markIn(reply.text), { moment: 'stopped-1766750400000', ids: ['comment-1'], unclear: [] });
  });
}

test('a question of 5,000 characters is shown whole, and one of more than 6,000 is cut', () => {
  const whole = 'a'.repeat(5_000);
  assert.ok(stoppedReply([BUTTON], { ...ASKED, questions: [whole] }).text.includes(`\n- ${whole}\n\nWhat is needed`));
  const cut = stoppedReply([BUTTON], { ...ASKED, questions: ['a'.repeat(7_000), 'Why?'] }).text;
  assert.ok(cut.includes(`\n- ${'a'.repeat(6_000)} … cut to fit\n- Why?\n`));
});

test('backticks are taken out before a text is cut, so they take no room', () => {
  const words = `${'`'.repeat(900)}${'a'.repeat(1_000)}`;
  assert.ok(changedReply([BUTTON], { ...CHANGE, summary: words }).text.includes(`: ${'a'.repeat(1_000)} (abc1234).`));
});

// GitHub refuses a comment of more than 65,536 characters.
test('very many comments are cut to fit, but the mark and "Don\'t merge yet." stay', () => {
  const markup = '*'.repeat(1_000);
  const many = Array.from({ length: 120 }, (_, i) => ({ ...BUTTON, id: `comment-${i + 1}`, text: markup }));
  const read = readReply(
    many,
    many.map((_, i) => ({ n: i + 1, kind: 'change', words: markup })),
    'tech-lead',
  );
  assert.ok(withoutMark(read).endsWith("\n… cut to fit\n\nDon't merge yet."));
  assert.equal(withoutMark(read).length, 60_000 + "\n… cut to fit\n\nDon't merge yet.".length);
  const ready = readyReply(promised(many, true), many, 'tech-lead');
  assert.match(withoutMark(ready), /\n… cut to fit\n\n🔧 temper: .* or merge without an answer\.$/);
  for (const reply of [read, ready]) {
    assert.ok(reply.text.length < 65_536);
    assert.equal(markIn(reply.text)?.ids.length, 120);
  }
});

const THREE_QUOTED = `> The button should say "Download"

> lib/export/csv.ts:12: Why not JSON?

> Move the button`;
const ONE_QUOTED = '> The button should say "Download"';

for (const [start, said] of [
  [
    { kind: 'after', ticket: 'TEMPER-201' },
    "🔧 temper: I have read this. I finish TEMPER-201 first, then the team starts on it. Don't merge yet.",
  ],
  [{ kind: 'now' }, "🔧 temper: I have read this, and the team starts on it now. Don't merge yet."],
  [{ kind: 'later' }, "🔧 temper: I have read this, and the team starts on it as soon as it can. Don't merge yet."],
] as const) {
  test(`comments are said to be read when the team starts ${start.kind}`, () => {
    for (const [comments, quotes] of [
      [[BUTTON], ONE_QUOTED],
      [THREE, THREE_QUOTED],
    ] as const) {
      const reply = seenReply(comments, start);
      assert.equal(withoutMark(reply), `${quotes}\n\n${said}`);
      assert.deepEqual(markIn(reply.text), { moment: 'seen', ids: comments.map(({ id }) => id), unclear: [] });
      assert.ok(isByTemper(reply.text));
    }
  });
}

test('the longer the mark, the less of the comments is quoted, so that GitHub takes the reply', () => {
  const markup = '*'.repeat(1_000);
  const many = Array.from({ length: 400 }, (_, i) => ({ ...BUTTON, id: `comment-${3_012_345_678 + i}`, text: markup }));
  const answers = many.map((_, i) => ({ n: i + 1, kind: 'unclear', words: markup }) as const);
  for (const reply of [
    readReply(many, answers, 'tech-lead'),
    seenReply(many, { kind: 'later' }),
    readyReply(promised(many, true), many, 'tech-lead'),
    stoppedReply(many, { ...ASKED, questions: Array(12).fill('*'.repeat(6_000)) }),
  ]) {
    assert.ok(reply.text.length < 65_536, String(reply.text.length));
    assert.equal(markIn(reply.text)?.ids.length, 400);
    assert.match(reply.text, /\n… cut to fit\n/);
  }
});

for (const [what, text, shown] of [
  ['the end of an HTML comment', 'a --> b <!-- c', 'a --> b \\<!-- c'],
  ['a backtick fence', '```\ncode\n```', 'code'],
  ['code in backticks', 'use `a_b`, not ``c``', 'use a_b, not c'],
  ['a tilde fence', '~~~\ncode', '\\~\\~\\~ code'],
  ['a new line', 'a\n\nb\r\nc', 'a b c'],
  ['a lone carriage return', 'a\r\r@bob', 'a @\u200Bbob'],
  ['a mention', '@bob', '@\u200Bbob'],
  ['a mention written as a named character', '&commat;bob', '\\&commat;bob'],
  ['a mention written as a numbered character', '&#x40;bob &#64;bob', '\\&#x40;bob \\&#\u200B64;bob'],
  ['an issue', '#12', '#\u200B12'],
  ['an issue written as a named character', '&num;1', '\\&num;1'],
  ['an escape before a character', '\\&num;1', '\\\\\\&num;1'],
  ['a whole mark', '<!-- temper:pr-reply ready line-9 -->', '\\<!-- temper:pr-reply ready line-9 -->'],
] as const) {
  test(`${what} is only text in a comment, a file's name or a role's words`, () => {
    const place = { file: text, line: 3 };
    const ids = ['comment-1'];
    const inQuote = readOne(text, { kind: 'no change', words: text }, place);
    assert.equal(withoutMark(inQuote), `> ${shown}:3: ${shown}\n\n🔧 temper: Tech lead: no change needed: ${shown}.`);
    const others = [
      changedReply([BUTTON], { ...CHANGE, summary: text }),
      stoppedReply([BUTTON], { ...STOP, happened: text, needed: text }),
      stoppedReply([BUTTON], { ...ASKED, questions: [text] }),
      readyReply(promised([BUTTON], false), [{ ...BUTTON, text }], 'tech-lead'),
    ];
    for (const reply of others) assert.ok(reply.text.includes(shown));
    for (const reply of [inQuote, ...others]) {
      assert.deepEqual(markIn(reply.text)?.ids, ids);
      assert.equal(isByTemper(reply.text), true);
    }
  });
}

test('a reply that is among the comments again is posted, one for another commit or stop is not', () => {
  const asComment = ({ text }: PrReply): PrComment => ({ id: 'comment-50', author: 'ana', text, place: null });
  const changed = changedReply(THREE, CHANGE);
  const stopped = stoppedReply(THREE, STOP);
  const all = [...THREE, asComment(changed), asComment(stopped)];
  for (const reply of [changed, stopped]) assert.equal(isPosted(all, reply), true);
  assert.equal(isPosted(all, changedReply(THREE, { ...CHANGE, commit: 'f'.repeat(40) })), false);
  assert.equal(isPosted(all, stoppedReply(THREE, { ...STOP, at: STOP.at + 1 })), false);
  assert.equal(isPosted(all, readReply(THREE, THREE_ANSWERS, 'tech-lead')), false);
});

test('the Tech writer answers three comments in its own name, and says of none that the Engineer changes it', () => {
  const reply = readReply(THREE, THREE_ANSWERS, 'tech-writer');
  assert.equal(
    withoutMark(reply),
    `> The button should say "Download"

🔧 temper: Tech writer: the button's text becomes "Download".

> lib/export/csv.ts:12: Why not JSON?

🔧 temper: Tech writer: no change needed: the design asks for a CSV file.

> Move the button

🔧 temper: Tech writer: which of the two buttons do you mean? Please answer in a new comment.

Don't merge yet.`,
  );
  assert.equal(reply.mark, readReply(THREE, THREE_ANSWERS, 'tech-lead').mark);
});

for (const [questions, said] of [
  [
    [MOVE],
    "The Tech writer's question about the comment above is still open. Answer it in a new comment, or merge without an answer.",
  ],
  [
    [JSON_FILE, MOVE],
    "The Tech writer's questions about the comments above are still open. Answer them in a new comment, or merge without an answer.",
  ],
] as const) {
  test(`the last reply names the Tech writer when it asked ${questions.length} open question(s)`, () => {
    const { text } = readyReply(promised(THREE, false), questions, 'tech-writer');
    assert.ok(text.includes(`🔧 temper: the team is done. ${said}`), text);
  });
}
