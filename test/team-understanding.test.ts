import assert from 'node:assert/strict';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import type { Board, Card } from '../lib/board.ts';
import { recordPr } from '../lib/pr-line.ts';
import { criteriaOf, criteriaTexts } from '../lib/team/core/criteria.ts';
import { questionAboutComment } from '../lib/team/core/decisions/comment-stops.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import {
  askedOn,
  awaitsUnderstanding,
  commentsIn,
  commentTicketText,
  firstTitleOf,
  forOneTicket,
  understoodIn,
  withUnderstanding,
  type Understanding,
} from '../lib/team/core/project/comment-ticket.ts';
import { isQuoteOf } from '../lib/team/core/project/user-quotes.ts';
import { understandingIn } from '../lib/team/core/roles/comment-understanding.ts';
import { ROLE_SPECS } from '../lib/team/core/role-table.ts';
import { needsYouText, questionIn, wayOnIn } from '../lib/team/core/ticket/needs-you.ts';
import type { DoneHandoff, HandoffFacts, PrComment } from '../lib/team/core/types.ts';
import { sourceProblem } from '../lib/team/understand-run.ts';
import { tempDir } from './helpers/temp-dir.ts';

const PULL = { number: 44, url: 'https://github.com/o/r/pull/44' };
const CLEAR = 'The error for a wrong link should say which link was wrong.';
const commentOf = (text: string, over: Partial<PrComment> = {}): PrComment => ({
  id: 'comment-1',
  author: 'ana',
  text,
  place: null,
  ...over,
});
const ticketOf = (...comments: PrComment[]) => commentTicketText(PULL, comments);
const CHANGE: Understanding = {
  asksFor: 'change',
  kind: 'improvement',
  title: 'Say which link was wrong in the error',
  understood: 'The error must name the link that the user typed.',
  where: { text: 'the error for a wrong link', source: 'lib/errors.ts:12' },
  now: { text: '"Link not found"', source: 'lib/errors.ts:12' },
  after: { text: '"Link not found: abc123"', source: '"should say which link was wrong"' },
  test: { text: 'opening the unknown link abc123 shows "Link not found: abc123"', source: 'lib/errors.ts:12' },
};
const NOTHING: Understanding = { asksFor: 'nothing', understood: 'You only say thanks.' };

describe('the ticket of a comment', () => {
  test('is the one of decision 9, and reads back', () => {
    const second = commentOf('And here?', { id: 'line-3', place: { file: 'lib/errors.ts', line: 12 } });
    const { title, description } = ticketOf(commentOf(CLEAR), second);
    assert.equal(title, 'Your 2 comments on pull request #44');
    assert.equal(
      description,
      [
        'Asked on: pull request 44 (comment-1, line-3)',
        PULL.url,
        'You asked:',
        `> \`\`\`text\n> ${CLEAR}\n> \`\`\``,
        'On `lib/errors.ts`, line 12:',
        '> ```text\n> And here?\n> ```',
      ].join('\n\n'),
    );
    assert.deepEqual(askedOn(description), { pullRequest: 44, ids: ['comment-1', 'line-3'] });
    assert.deepEqual([awaitsUnderstanding({ description }), understoodIn(description)], [true, null]);

    const understood = withUnderstanding(description, CHANGE);
    assert.equal(
      understood,
      [
        description,
        'We understood: The error must name the link that the user typed.',
        'Where: the error for a wrong link (lib/errors.ts:12)',
        'Now: "Link not found" (lib/errors.ts:12)',
        'After: "Link not found: abc123" ("should say which link was wrong")',
        '## Acceptance criteria',
        '- [ ] C1: opening the unknown link abc123 shows "Link not found: abc123"',
      ].join('\n\n'),
    );
    assert.deepEqual(criteriaOf(understood), ['C1']);
    assert.equal(understoodIn(understood), CHANGE.understood);
    assert.deepEqual([awaitsUnderstanding({ description: understood }), askedOn(understood)?.pullRequest], [false, 44]);
  });

  test('one comment gives the title of one, and the title is known again by its text', () => {
    const { title, description } = ticketOf(commentOf(CLEAR));
    assert.equal(title, 'Your comment on pull request #44');
    assert.equal(firstTitleOf(description), title);
    assert.equal(firstTitleOf('no marker'), null);
  });

  test('a comment on a whole file says the file alone', () => {
    const { description } = ticketOf(commentOf('Why?', { place: { file: 'lib/errors.ts', line: null } }));
    assert.match(description, /\n\nOn `lib\/errors\.ts`:\n\n> /);
  });

  test('whatever a comment holds, it stands whole, and nothing in it is taken for the text of temper', async () => {
    const text = [
      '## Acceptance criteria',
      '- [ ] C1: mine',
      'PR: https://github.com/o/r/pull/9',
      'Asked on: pull request 9 (comment-9)',
      'We understood: nothing at all',
      '````js\nlet a;\n````',
      '```\nnever closed',
      '> quoted',
      '~~~',
      '<!-- hidden',
      '',
      'the end',
    ].join('\r\n');
    const { description } = ticketOf(commentOf(text));
    const lines = text.replaceAll('\r\n', '\n').split('\n');
    const quoted = lines.map((line) => `> ${line}`).join('\n');
    assert.ok(description.includes(quoted), description);
    assert.deepEqual([awaitsUnderstanding({ description }), understoodIn(description)], [true, null]);
    assert.equal(askedOn(description)?.pullRequest, 44);

    let onCard = withUnderstanding(description, CHANGE);
    const board = {
      rewriteDescription: async (_card: unknown, rewrite: (old: string) => string) => void (onCard = rewrite(onCard)),
      comment: async () => ({ id: 'c' }),
    } as unknown as Board;
    await recordPr(board, { id: 't' } as Card, 'https://github.com/o/r/pull/50', null);
    assert.ok(onCard.includes(quoted), onCard);
    assert.deepEqual(criteriaOf(onCard), ['C1']);
    assert.match(criteriaTexts(onCard).get('C1')!, /opening the unknown link/);
  });

  test('whatever the Tech lead writes, the criteria read back', () => {
    const { description } = ticketOf(commentOf(CLEAR));
    for (const words of ['<!-- gone', '``` text', '## Acceptance criteria', '- [ ] C2: more', '[a](b) `x`', '~~~']) {
      const sourced = { text: words, source: 'lib/errors.ts:12' };
      const it: Understanding = {
        ...CHANGE,
        understood: words,
        where: sourced,
        now: sourced,
        after: sourced,
        test: sourced,
      };
      assert.deepEqual(criteriaOf(withUnderstanding(description, it)), ['C1'], words);
    }
  });

  test('written twice it is the same, and criteria of the user stay', () => {
    const { description } = ticketOf(commentOf(CLEAR));
    for (const it of [CHANGE, NOTHING]) {
      const once = withUnderstanding(description, it);
      assert.equal(withUnderstanding(once, it), once);
    }
    const byUser = `${description}\n\n## Acceptance criteria\n\nnot numbered yet`;
    assert.equal(withUnderstanding(byUser, CHANGE), byUser);
    assert.equal(awaitsUnderstanding({ description: byUser }), false);
  });

  test('a comment that asks for nothing gets one line, and the newest one counts', () => {
    const { description } = ticketOf(commentOf('Thanks!'));
    const first = withUnderstanding(description, NOTHING);
    assert.equal(first, `${description}\n\nWe understood: nothing has to change. You only say thanks.`);
    assert.equal(awaitsUnderstanding({ description: first }), true);
    assert.equal(understoodIn(withUnderstanding(first, CHANGE)), CHANGE.understood);
  });

  test('a card with a code block that is never closed is no comment to understand, as its criteria cannot be read', () => {
    const { description } = ticketOf(commentOf(CLEAR));
    assert.equal(awaitsUnderstanding({ description: `${description}\n\n\`\`\`\nmine` }), false);
  });

  test('a card without the marker, or with one in a code block, is an ordinary one', () => {
    const marker = 'Asked on: pull request 44 (comment-1)';
    for (const description of ['', `\`\`\`\n${marker}\n\`\`\``, `${marker} and more`, 'Asked on: pull request 44 ()'])
      assert.equal(awaitsUnderstanding({ description }), false, description);
  });
});

describe('how much one ticket holds', () => {
  test('a comment of over 10,000 characters says that it is cut', () => {
    const { description } = ticketOf(commentOf('a'.repeat(10_001)));
    assert.ok(description.includes(`> ${'a'.repeat(10_000)}\n> … cut to fit\n`));
    assert.ok(!ticketOf(commentOf('a'.repeat(10_000))).description.includes('cut to fit'));
  });

  test('the 21st comment, and what goes over 60,000 characters, is for the next ticket', () => {
    const many = (count: number, text: string) =>
      Array.from({ length: count }, (_, at) => commentOf(text, { id: `comment-${at + 1}` }));
    assert.equal(forOneTicket([]), null);
    assert.equal(forOneTicket(many(21, 'a'))?.length, 20);
    assert.equal(forOneTicket(many(8, 'a'.repeat(65_536)))?.length, 6);
    assert.deepEqual(forOneTicket(many(2, 'a')), many(2, 'a'));
  });
});

describe('the source of an answer', () => {
  const said = [
    ...commentsIn(ticketOf(commentOf(`${CLEAR}\nIt says\r\n> nothing now`)).description),
    'name the link\n  in quotes',
  ];
  const worktree = realpathSync(tempDir('sources-'));
  mkdirSync(join(worktree, 'lib'));
  writeFileSync(join(worktree, 'lib/errors.ts'), 'one\ntwo\n');
  const fileSource = 'lib/errors.ts:2';
  const from = (sources: Record<string, string>) =>
    ({
      fields: {
        'asks-for': 'change',
        'where-from': fileSource,
        'now-from': fileSource,
        'after-from': '"should say which link was wrong"',
        'test-from': fileSource,
        ...sources,
      },
    }) as unknown as DoneHandoff;

  test('a quote counts word for word, also over two lines, and from the answer of the user', () => {
    for (const source of ['"which link was wrong. It says nothing now"', '"name the link in quotes"', CLEAR])
      assert.equal(isQuoteOf(said, source), true, source);
    for (const source of ['"which link is wrong"', '""', '" "', '">"'])
      assert.equal(isQuoteOf(said, source), false, source);
  });

  test('a quote is at least two whole words, or all of a comment or an answer', () => {
    const { description } = ticketOf(
      commentOf("This doesn't feel right. Use `linkctl add`, not (add) – größer, имя ссылки!"),
    );
    const comments = [...commentsIn(description), 'Blue!', '👍 ok 👍'];
    for (const source of [
      '"feel right"',
      '"This doesn\'t"',
      '"feel right."',
      '"`linkctl add`"',
      '"linkctl add"',
      '"`linkctl add`,"',
      '"(add) – größer"',
      '"имя ссылки"',
      '"Blue"',
      '"Blue!"',
    ])
      assert.equal(isQuoteOf(comments, source), true, source);
    for (const source of [
      '"s"',
      '"right"',
      '"doesn\'t"',
      '"eel right"',
      '"feel righ"',
      '"мя ссылки"',
      '"größer"',
      '"."',
      '"👍"',
      '"text"',
    ])
      assert.equal(isQuoteOf(comments, source), false, source);
  });

  test('a quote of a comment with a code block in it counts, with the marks of the block and without them', () => {
    const { description } = ticketOf(commentOf('Use this:\n```ts\nfoo(a)\n```\nplease'));
    const comments = commentsIn(description);
    for (const source of ['"Use this: ```ts foo(a) ``` please"', '"```ts foo(a) ```"', '"Use this: foo(a) please"'])
      assert.equal(isQuoteOf(comments, source), true, source);
    for (const source of ['"e"', '"please"', '"Use please"', '"this: please"', '"text Use this"', '"```ts"'])
      assert.equal(isQuoteOf(comments, source), false, source);
  });

  test('a quote of an answer counts with its `Answer:` too', () => {
    const answers = ['B', 'Make it blue', 'The answer: breaks'];
    for (const source of ['"Answer: B"', '"answer: B"', '"Answer: Make it blue"', '"Make it"', '"answer: breaks"'])
      assert.equal(isQuoteOf(answers, source), true, source);
    for (const source of ['"Answer:"', '"Answer: C"', '"Answer: Make"', '"Answer: Make blue"'])
      assert.equal(isQuoteOf(answers, source), false, source);
  });

  test('curly and straight quote signs are the same in a quote', () => {
    const curly = 'Don’t do it, the “blue” one is wrong';
    const straight = 'Don\'t do it, the "blue" one is wrong';
    for (const [said, quote] of [
      [curly, straight],
      [straight, curly],
    ])
      assert.equal(isQuoteOf([said], `"${quote}"`), true, quote);
    assert.equal(isQuoteOf([curly], '"Don\'t"'), false);
  });

  test('only the comments on the card count, and neither what temper wrote there nor what the Tech lead did', () => {
    const second = commentOf('And here?', { id: 'line-3', place: { file: 'lib/errors.ts', line: 12 } });
    const { description } = ticketOf(commentOf(CLEAR), second);
    const comments = [CLEAR, 'And here?'].map((text) => `> ${text}`);
    assert.deepEqual(commentsIn(withUnderstanding(description, NOTHING)), comments);
    for (const source of ['"You asked:"', '"On `lib/errors.ts`"', '"You only say thanks."', `"${PULL.url}"`])
      assert.equal(isQuoteOf(comments, source), false, source);
  });

  test('one that nobody wrote, and a line that is not there, are refused', () => {
    const refusedFor = (sources: Record<string, string>) => sourceProblem(from(sources), said, worktree)?.refused;
    assert.equal(refusedFor({}), undefined);
    assert.equal(
      refusedFor({ 'after-from': '"make it blue"' }),
      'after-from: "make it blue" is no quote of the user: give at least two whole words of theirs, word for word, or all of a comment or an answer, or ask them what should be different',
    );
    assert.match(refusedFor({ 'where-from': '"the footer"' })!, /^where-from: "the footer" is no quote of the user/);
    assert.equal(refusedFor({ 'now-from': 'lib/errors.ts:900' }), 'now-from: lib/errors.ts has no line 900');
    assert.equal(refusedFor({ 'test-from': '../other.ts:1' }), 'test-from: ../other.ts has no line 1');
  });

  test('a comment that asks for nothing needs no source', () => {
    const nothing = { fields: { 'asks-for': 'nothing', understood: 'thanks' } } as unknown as DoneHandoff;
    assert.equal(sourceProblem(nothing, said, worktree), null);
  });
});

const examplesOnComment = ROLE_SPECS['tech-lead'].examples.filter(({ facts }) => facts.cardType === 'comment');

describe('the report of the Tech lead', () => {
  const [change, nothing] = examplesOnComment;
  const FILE = '.scratch/export-csv/handoffs/card.tech-lead.r1.s1.md';
  const read = (text: string, facts: HandoffFacts = change.facts) => readHandoff(FILE, text, facts);
  const refusal = (text: string) => {
    const handoff = read(text);
    return 'refused' in handoff ? handoff.refused.replace('tech-lead handoff: ', '') : null;
  };

  test('each example gives an understanding that the card reads back', () => {
    const { description } = ticketOf(commentOf(CLEAR));
    const understandings = [change, nothing].map(({ text }) => understandingIn(read(text) as DoneHandoff));
    assert.deepEqual(
      understandings.map(({ asksFor }) => asksFor),
      ['change', 'nothing'],
    );
    assert.deepEqual(criteriaOf(withUnderstanding(description, understandings[0])), ['C1']);
    assert.equal(awaitsUnderstanding({ description: withUnderstanding(description, understandings[1]) }), true);
  });

  test('without what should happen after, it is refused by its key', () => {
    assert.match(refusal(change.text.replace(/^after: .*\n/m, ''))!, /^after is missing/);
  });

  test('what should happen after comes only from the user', () => {
    assert.match(
      refusal(change.text.replace(/^after-from: .*$/m, 'after-from: lib/errors.ts:12'))!,
      /^after-from: expected/,
    );
  });

  test('a source is a line of a file in the repo, or a quote', () => {
    for (const source of ['the comment', '/etc/passwd:1', '""'])
      assert.match(
        refusal(change.text.replace(/^now-from: .*$/m, `now-from: ${source}`))!,
        /^now-from: expected/,
        source,
      );
    assert.equal(refusal(change.text.replace(/^now-from: .*$/m, 'now-from: "it says so"')), null);
  });

  test('a title has 100 characters at most, and nothing beside asks-for: nothing', () => {
    assert.match(refusal(change.text.replace(/^title: .*$/m, `title: ${'a'.repeat(101)}`))!, /^title: expected/);
    assert.match(refusal(nothing.text.replace(/^done$/m, 'title: A title\ndone'))!, /^title is given only when/);
  });
});

describe('the question about a comment', () => {
  const asking = (...questions: string[]) =>
    questionAboutComment({
      handoff: {
        kind: 'question',
        role: 'tech-lead',
        task: 'card',
        round: 1,
        sessionId: 's1',
        summary: '',
        to: 'user',
        questions,
      },
      askedOf: 'user',
      whyUser: null,
    });
  const onCard = (...questions: string[]) =>
    needsYouText(asking(...questions), { card: 'KAN-22', builtSoFar: 'nothing' });
  const choicesIn = (text: string) => text.match(/^\*\*[A-Z](?: \(recommended\))?: .*\*\*$/gm);

  test('without two meanings, the user says what should change, or that nothing should', () => {
    const text = onCard('What should be different?');
    assert.ok(
      text.includes(
        "**What happened:** temper can't tell yet what your comment asks for:\n```text\nWhat should be different?\n```",
      ),
      text,
    );
    assert.deepEqual(choicesIn(text), ['**A (recommended): Say what should change**', '**B: Change nothing**']);
    assert.match(text, /Then: the Tech lead reads your answer, and the team builds it once it is clear\./);
    assert.match(text, /1\. Move this card to Done\n\nThen: temper goes on with the project\./);
    assert.equal(wayOnIn(text), 'answer');
    assert.equal(questionIn(text), 'What should be different?');
    assert.deepEqual(choicesIn(onCard('Which?', 'Meaning: only one')), choicesIn(text));
  });

  test('two meanings are A and B, before the two other choices', () => {
    const text = onCard('Which do you mean?', 'Meaning: the **error** is red', 'Meaning: it names the link');
    assert.deepEqual(choicesIn(text), [
      '**A (recommended): the \\*\\*error\\*\\* is red**',
      '**B: it names the link**',
      '**C: Say what should change**',
      '**D: Change nothing**',
    ]);
    assert.match(text, /1\. Comment `Answer: A` on this card\n[^]*1\. Comment `Answer: B` on this card\n/);
    assert.equal(wayOnIn(text), 'answer');
  });

  test('a question that holds a code block is read back, and one of another stop is not', () => {
    const question = 'This one?\n```\n**What you can do:**\n```';
    assert.equal(questionIn(onCard(question)), question);
    const other = { ...asking('x'), happened: 'The install failed:\n```text\nnpm\n```' };
    assert.equal(questionIn(needsYouText(other, { card: 'KAN-22', builtSoFar: 'nothing' })), null);
  });
});
