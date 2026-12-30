import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMMENT_MAX, MOVE_MARKER } from '../lib/board.ts';
import { keepBothFirst, whatWasTried } from '../lib/team/core/decisions/stops.ts';
import {
  ANSWER_STEP,
  GOES_ON_BY_ITSELF,
  needsYouText,
  wayOnIn,
  type NeedsYou,
  type OnTheCard,
} from '../lib/team/core/ticket/needs-you.ts';

const ON: OnTheCard = { card: 'KAN-12: The export comes out empty', builtSoFar: 'Nothing yet.' };
const MOVED_TO_BLOCKED = `${MOVE_MARKER} Moved to Blocked\n\n`;
const NEEDS: NeedsYou = {
  happened: 'The install failed.',
  wayOn: 'none',
  choices: [{ want: 'Build it', steps: ['Move the card to Ready'], then: 'temper starts on the card.' }],
};
const FOR_AN_ANSWER: NeedsYou = {
  ...NEEDS,
  wayOn: 'answer',
  choices: [{ want: 'Answer', steps: [ANSWER_STEP], then: 'the Engineer goes on with your answer.' }],
};
const FOR_A_SUB_TICKET: NeedsYou = {
  ...NEEDS,
  wayOn: 'sub-ticket',
  choices: [{ want: 'Build that too', steps: ['Move KAN-3 to Ready'], then: GOES_ON_BY_ITSELF }],
};

test('a NEEDS YOU has the card, what happened, what is built, and each choice with its steps', () => {
  const needs: NeedsYou = {
    happened:
      "This card has two labels that don't go together. type:bug means the code must be fixed. docs-only means only text may change.",
    wayOn: 'none',
    choices: [
      {
        want: 'Fix the code',
        steps: ['Remove the label `docs-only`', 'Move the card to Ready'],
        then: 'the team finds the cause and fixes it.',
      },
      {
        want: 'Change only text',
        steps: ['Replace the label `type:bug` with `type:chore`', 'Move the card to Ready'],
        then: 'the Tech writer changes the text.',
      },
    ],
  };
  const card = '[KAN-12: The export comes out empty](https://kaneo.test/task/12)';
  assert.equal(
    needsYouText(needs, { card, builtSoFar: 'Nothing yet.' }),
    `✋ **NEEDS YOU**

**Card:** [KAN-12: The export comes out empty](https://kaneo.test/task/12)
**What happened:** This card has two labels that don't go together. type:bug means the code must be fixed. docs-only means only text may change.
**Built so far:** Nothing yet.

**What you can do:**

**A (recommended): Fix the code**
1. Remove the label \`docs-only\`
2. Move the card to Ready

Then: the team finds the cause and fixes it.

**B: Change only text**
1. Replace the label \`type:bug\` with \`type:chore\`
2. Move the card to Ready

Then: the Tech writer changes the text.`,
  );
});

test('what else the user must know is a paragraph of its own under what happened', () => {
  const text = needsYouText({ ...NEEDS, also: ['One thing.', 'Another thing.'] }, ON);
  assert.ok(
    text.includes(
      '**What happened:** The install failed.\n\nOne thing. Another thing.\n\n**Built so far:** Nothing yet.\n\n**What you can do:**',
    ),
    text,
  );
});

test('a NEEDS YOU says itself what brings the card on', () => {
  assert.equal(wayOnIn(needsYouText(NEEDS, ON)), 'other');
  assert.equal(wayOnIn(needsYouText(FOR_AN_ANSWER, ON)), 'answer');
  assert.equal(wayOnIn(needsYouText(FOR_A_SUB_TICKET, ON)), 'sub-ticket');
  assert.equal(wayOnIn(''), 'other');
});

test('a NEEDS YOU that is quoted in what happened, in what else there is or in the title changes no way on', () => {
  const real = [NEEDS, FOR_AN_ANSWER, FOR_A_SUB_TICKET];
  for (const quoted of [FOR_AN_ANSWER, FOR_A_SUB_TICKET].map((needs) => needsYouText(needs, ON))) {
    for (const needs of real) {
      const alone = wayOnIn(needsYouText(needs, ON));
      const text = needsYouText(
        { ...needs, happened: `It said:\n${quoted}`, also: [quoted] },
        { ...ON, card: `KAN-1: ${quoted}` },
      );
      assert.equal(wayOnIn(text), alone);
    }
  }
});

test('however long the texts are, Kaneo takes the comment whole, with every choice', () => {
  const tried = [{ text: 'QA (round 1): C1 fail', log: null }] as const;
  const stop = whatWasTried(
    { kind: 'ask-user', what: 'QA has failed', tried: [...tried], needsCode: false },
    'feat/KAN-1-export',
  );
  const kept = keepBothFirst(stop, 'feat/KAN-1-export', `/home/temper/${'long-folder/'.repeat(10)}kan-1-export`);
  const needs = { ...kept, happened: 'a long line\n'.repeat(1_700), also: ['a long word '.repeat(420)] };
  const text = `${MOVED_TO_BLOCKED}${needsYouText(needs, { ...ON, card: `KAN-1: ${'x'.repeat(500)}` })}`;
  assert.ok(text.length <= COMMENT_MAX, `${text.length} characters`);
  assert.ok(text.endsWith(`Then: ${kept.choices[kept.choices.length - 1].then}`), text);
  assert.equal(text.match(/… cut to fit/g)?.length, 2);
  assert.equal(wayOnIn(text), 'answer');
});

for (const fence of ['```', '````']) {
  test(`a code block of ${fence.length} backticks that is cut is closed before what is built`, () => {
    const happened = `It failed:\n${fence}text\n${'a long line\n'.repeat(1_000)}${fence}\nYour answer can say how.`;
    const text = needsYouText({ ...NEEDS, happened }, ON);
    assert.ok(text.includes(`\n… cut to fit\n${fence}\n**Built so far:**`), text);
  });
}

test('a text that is cut after its code block gets no other fence', () => {
  const happened = `It failed:\n\`\`\`text\nexit 1\n\`\`\`\n${'a long line\n'.repeat(1_000)}`;
  assert.equal(needsYouText({ ...NEEDS, happened }, ON).match(/```/g)?.length, 2);
});
