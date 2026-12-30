import type { Card } from '../board.ts';
import { prTitle, withTrailers } from '../conventional.ts';
import { sectionText } from '../description.ts';
import { redact } from '../events.ts';
import { numberInPrLine } from '../pr-line.ts';
import { lastPullRequestText, whatYouGetIn, type ProjectTicket } from '../team/core/project/last-pull-request.ts';
import { isBugMadeByTemper } from '../team/core/project/made-cards.ts';
import { qaCardOf, ticketsBelow } from '../team/core/project/tree.ts';
import { isTeamsRecord, leftOpenIn } from '../team/core/ticket/review-record.ts';
import { withJsonForms } from '../transcripts.ts';
import { LABEL } from '../workflow.ts';
import { redactedCardLink } from './card-link.ts';
import { sessionsOf } from './card-state.ts';
import type { Ctx, CycleOptions } from './types.ts';

// Of a project that is over. All of it is read from the cards, so a new computer writes the same, but for the sessions.
export function lastPullRequest(o: CycleOptions, ctx: Ctx, initiative: Card): { title: string; body: string } {
  const { cards, host } = ctx;
  const forms = withJsonForms(o.secrets());
  const redacted = (text: string) => redact(text, forms);
  const tickets = ticketsBelow(initiative, cards).toSorted((a, b) => a.number - b.number);
  const asTicket = (card: Card): ProjectTicket => ({
    card: redactedCardLink(o, ctx, card),
    pullRequest: numberInPrLine(card, host.repo),
    isTested: isTestedByTeam(card),
  });
  const lastQaCard = redactedCardLink(o, ctx, qaCardOf(initiative, cards) as Card);
  const text = lastPullRequestText({
    whatYouGet: whatYouGetIn(redacted(initiative.description)),
    tickets: tickets.map(asTicket),
    wholeApp: `not by temper: ${lastQaCard} was moved to Done by hand`,
    bugsFixed: tickets.filter(isBugMadeByTemper).map((card) => redactedCardLink(o, ctx, card)),
    leftOpen: tickets.flatMap((card) => remarksOn(card).map((remark) => redacted(`${card.ticket}: ${remark}`))),
  });
  const { id, ticket } = initiative;
  return {
    title: redacted(prTitle(initiative)),
    body: withTrailers(text, { card: ticket, sessions: sessionsOf(o, ctx, id) }),
  };
}

const reviewRecordOf = ({ description }: Card): string => sectionText(description, 'Review record');

const remarksOn = (card: Card): string[] => leftOpenIn(reviewRecordOf(card));

// Only a team that is done writes the record, and QA has passed by then. A docs-only card has no QA.
const isTestedByTeam = (card: Card): boolean =>
  isTeamsRecord(reviewRecordOf(card)) && !card.labels.includes(LABEL.docsOnly);
