import type { Card } from '../board.ts';
import { prTitle, withTrailers } from '../conventional.ts';
import { sectionText } from '../description.ts';
import { redact } from '../events.ts';
import type { GitHost } from '../githost/github.ts';
import { numberInPrLine } from '../pr-line.ts';
import { lastPullRequestText, whatYouGetIn, type ProjectTicket } from '../team/core/project/last-pull-request.ts';
import { DOCS_ROW, runsIn } from '../team/core/project/run-table.ts';
import { isBugMadeByTemper } from '../team/core/project/made-cards.ts';
import { qaCardOf, ticketsBelow } from '../team/core/project/tree.ts';
import { isTeamsRecord, leftOpenIn } from '../team/core/ticket/review-record.ts';
import { columnBeforeTemper } from '../team/moved-on.ts';
import { botId } from '../team/restored-card.ts';
import { withJsonForms } from '../transcripts.ts';
import { LABEL } from '../workflow.ts';
import { redactedCardLink } from './card-link.ts';
import { sessionsOf } from './card-state.ts';
import type { Ctx, CycleOptions } from './types.ts';

// Of a project that is over. All of it is read from the cards, so a new computer writes the same, but for the sessions.
export async function lastPullRequest(
  o: CycleOptions,
  ctx: Ctx,
  initiative: Card,
): Promise<{ title: string; body: string }> {
  const { cards, host } = ctx;
  const forms = withJsonForms(o.secrets());
  const redacted = (text: string) => redact(text, forms);
  const tickets = ticketsBelow(initiative, cards).toSorted((a, b) => a.number - b.number);
  const asTicket = (card: Card): ProjectTicket => ({
    card: redactedCardLink(o, ctx, card),
    pullRequest: numberInPrLine(card, host.repo),
    isTested: isTestedByTeam(card),
  });
  const text = lastPullRequestText({
    whatYouGet: whatYouGetIn(redacted(initiative.description)),
    tickets: tickets.map(asTicket),
    wholeApp: await wholeAppTested(o, ctx, qaCardOf(initiative, cards) as Card),
    bugsFixed: tickets
      .filter((card) => isBugMadeByTemper(card) && isPullRequestMerged(host, card))
      .map((card) => redactedCardLink(o, ctx, card)),
    leftOpen: tickets.flatMap((card) => remarksOn(card).map((remark) => redacted(`${card.ticket}: ${remark}`))),
  });
  const { id, ticket } = initiative;
  return {
    title: redacted(prTitle(initiative)),
    body: withTrailers(text, { card: ticket, sessions: sessionsOf(o, ctx, id) }),
  };
}

// temper moves a QA card to Done only after a run that passed.
async function wholeAppTested(o: CycleOptions, ctx: Ctx, qaCard: Card): Promise<string> {
  const { board } = ctx;
  const link = redactedCardLink(o, ctx, qaCard);
  const run = runsIn(await board.comments(qaCard), botId(o)).at(-1);
  if (run?.result === 'passed' && (await columnBeforeTemper(o, board, qaCard.id)) !== null) {
    const count = run.tests.filter(({ id }) => id !== DOCS_ROW).length;
    return `passed, ${count} of ${count} tests (${link})`;
  }
  const afterRun = run === undefined ? '' : `, after run ${run.n}: ${run.result}`;
  return `not by temper: ${link} was moved to Done by hand${afterRun}`;
}

function isPullRequestMerged(host: GitHost, card: Card): boolean {
  const number = numberInPrLine(card, host.repo);
  return number !== null && host.prState(number) === 'merged';
}

const reviewRecordOf = ({ description }: Card): string => sectionText(description, 'Review record');

const remarksOn = (card: Card): string[] => leftOpenIn(reviewRecordOf(card));

// Only a team that is done writes the record, and QA has passed by then. A docs-only card has no QA.
const isTestedByTeam = (card: Card): boolean =>
  isTeamsRecord(reviewRecordOf(card)) && !card.labels.includes(LABEL.docsOnly);
