import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import { isOneRoleCard } from '../team/core/decisions/built-as.ts';
import { withoutBranchChoices } from '../team/core/decisions/stops.ts';
import { NOTHING_YET } from '../team/core/ticket/built-so-far.ts';
import { inOneLine, needsYouText, type NeedsYou } from '../team/core/ticket/needs-you.ts';
import { reasonOf } from '../team/session-result.ts';
import { withJsonForms } from '../transcripts.ts';
import { COLUMN } from '../workflow.ts';
import type { Ctx, Options } from './types.ts';
import { keepWayOn, markBlocked } from './card-state.ts';
import { handBack } from './assignment.ts';
import { redactedCardLink } from './card-link.ts';

export async function block(o: Options, ctx: Ctx, card: Card, stop: NeedsYou): Promise<void> {
  const needs = isOneRoleCard(card) ? withoutBranchChoices(stop) : stop;
  // Redacted before it is cut to size or escaped: a secret would not be recognised after that.
  const forms = withJsonForms(o.secrets());
  const happened = redact(needs.happened, forms);
  const also = needs.also?.map((text) => redact(text, forms));
  const link = redactedCardLink(o, ctx, card);
  const text = needsYouText({ ...needs, happened, also }, { card: link, builtSoFar: needs.built ?? NOTHING_YET });
  await ctx.board.moveCard(card.id, COLUMN.blocked, redact(text, forms));
  o.post(`${card.ticket} watch: blocked — ${inOneLine(happened)}`);
  await noteFailure(o, card, async () => {
    keepWayOn(o, ctx, card, needs.wayOn);
    markBlocked(o, card);
    await handBack(o, ctx, card);
  });
}

export async function leaveWithUser(o: Options, ctx: Ctx, card: Card): Promise<void> {
  await noteFailure(o, card, () => handBack(o, ctx, card));
}

// The card is where it stays, so a failure here is a note: trying again would tell the user everything twice.
async function noteFailure(o: Options, card: Card, handCardBack: () => Promise<void>): Promise<void> {
  try {
    await handCardBack();
  } catch (err) {
    const reason = reasonOf(err, o);
    o.post(`${card.ticket} watch: note — could not hand the card back: ${reason}`);
  }
}
