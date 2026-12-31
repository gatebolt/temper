import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { questionAboutComment } from '../lib/team/core/decisions/comment-stops.ts';
import { ticketFor } from '../lib/team/core/project/bug-card.ts';
import { commentTicketText, withUnderstanding } from '../lib/team/core/project/comment-ticket.ts';
import { JOURNEYS_EXAMPLE, journeysOf } from '../lib/team/core/project/journeys.ts';
import { runComments, withTickets, type Run, type TestResult } from '../lib/team/core/project/run-table.ts';
import {
  madeReply,
  mergedReply,
  needsUserReply,
  unchangedReply,
  understoodReply,
} from '../lib/team/core/pull-request/ticket-replies.ts';
import type { PrReply } from '../lib/team/core/pull-request/reply-mark.ts';
import { cardLink } from '../lib/watch/card-link.ts';

const README = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const BOARD = { url: 'https://kaneo.example.com', workspaceId: 'w1', projectId: 'p1' };
const linkTo = (number: number, title: string) => cardLink({ id: `t${number}`, ticket: `KAN-${number}`, title }, BOARD);
// The README's Bug card has a code block in it, so it stands between other marks than the rest.
const shows = (example: string, fence = '```') =>
  assert.ok(README.includes(`\n${fence}markdown\n${example}\n${fence}\n`), `the README does not show:\n${example}`);

describe('the README shows, as temper writes it,', () => {
  const journeys = journeysOf(JOURNEYS_EXAMPLE);
  assert.ok(!('refused' in journeys));
  const [journey] = journeys;
  const failed: TestResult = {
    id: journey.id,
    title: journey.title,
    failedAt: 'step 3',
    expected: journey.steps[2].expect,
    saw: 'It printed `clicks: 0`',
    ticket: null,
  };
  const passed = { id: 'J2', title: 'A deleted link is gone', failedAt: null, expected: '', saw: '', ticket: null };
  const run: Run = {
    n: 1,
    result: 'failed',
    tests: [failed, passed],
    commit: '4f2a91c',
    at: '30 December 2026, 14:05 UTC',
    screenshots: ['j1-step-3.png'],
  };
  const bug = ticketFor({
    foundOn: linkTo(14, 'QA: e2e test of Short links'),
    ticketOfQaCard: 'KAN-14',
    run,
    test: failed,
    journey,
    tries: { runs: [], tickets: [], askedAt: null },
    linkTo: (ticket) => ticket,
    said: [],
    printed: [],
  });

  test('a run of a QA card', () => {
    const [text] = runComments(run, 9_000);
    shows(withTickets(text, new Map([['J1', linkTo(19, bug.title)]])).trim());
  });

  test('a Bug card', () => shows(bug.description, '~~~'));

  const comment = {
    id: 'comment-2101234567',
    author: 'ana',
    text: 'The error for a wrong link should say which link was wrong.',
    place: null,
  };
  const understood = 'The error must name the link that the user typed.';

  test('a ticket made of a comment', () => {
    const pull = { number: 44, url: 'https://github.com/acme/links/pull/44' };
    const { description } = commentTicketText(pull, [comment]);
    const source = 'src/errors.ts:12';
    shows(
      withUnderstanding(description, {
        asksFor: 'change',
        kind: 'improvement',
        title: 'Say which link was wrong in the error',
        understood,
        where: { text: 'the error for a wrong link', source },
        now: { text: '"Link not found"', source },
        after: { text: '"Link not found: abc123"', source: '"should say which link was wrong"' },
        test: { text: 'opening the unknown link abc123 shows "Link not found: abc123"', source },
      }),
    );
  });

  test('how to pick a meaning of a comment', () => {
    const questions = ['Which one?', 'Meaning: name the link', 'Meaning: show it in red'];
    const handoff = { status: 'question', questions } as never;
    const { choices } = questionAboutComment({ handoff, askedOf: 'user', whyUser: null });
    assert.equal(choices[1].steps[0], 'Comment `Answer: B` on this card');
    assert.ok(README.includes('as in `Answer: B`'));
  });

  const ticket = { card: 'KAN-21', ids: [comment.id], comments: [comment], isMerged: false };
  const question = 'What should be different in the error for a wrong link?';
  const replies: [string, PrReply][] = [
    ['made', madeReply(ticket)],
    ['understood', understoodReply(ticket, understood)],
    ['question', needsUserReply(ticket, 1700, question)],
    ['in', mergedReply(ticket, null)],
    ['nothing changed', unchangedReply(ticket, 'You only say thanks.')],
  ];
  for (const [what, { text }] of replies) {
    test(`the reply: ${what}`, () => {
      const [, said] = text.split('\n\n');
      assert.ok(README.includes(`\n| \`${said}\` | `), said);
    });
  }
});
