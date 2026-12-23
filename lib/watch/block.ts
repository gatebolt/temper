import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import { needsYouText, type NeedsYou } from '../team/core/ticket/needs-you.ts';
import { withJsonForms } from '../transcripts.ts';
import { COLUMN } from '../workflow.ts';
import type { Ctx, Options } from './types.ts';
import { addFixRound, loadCardState, markBlocked } from './card-state.ts';
import { handBack } from './assignment.ts';
import { firstLine } from './text.ts';

export async function block(
  o: Options,
  ctx: Ctx,
  card: Card,
  reason: string,
  gotTo: string | false | null,
  warning: string | null = null,
) {
  const note =
    gotTo === false ? `Needs you: ${reason}` : `Needs you: ${reason}. Got to: ${gotTo ?? 'no progress line yet'}`;
  await ctx.board.moveCard(card.id, COLUMN.blocked, redact(warning ? `${note}\n${warning}` : note, o.secrets()));
  markBlocked(o, card);
  await handBack(o, ctx, card);
  o.post(`${card.ticket} watch: blocked — ${reason}`);
}

export async function blockForUser(o: Options, ctx: Ctx, card: Card, needs: NeedsYou): Promise<void> {
  // Redacted before it is cut to size: half a secret would not be recognised.
  const forms = withJsonForms(o.secrets());
  const happened = redact(needs.happened, forms);
  const also = needs.also?.map((text) => redact(text, forms));
  await ctx.board.moveCard(card.id, COLUMN.blocked, redact(needsYouText({ ...needs, happened, also }), forms));
  o.post(`${card.ticket} watch: blocked — ${happened.split('\n')[0]}`);
  await noteFailure(o, card, async () => {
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
    const reason = redact(firstLine(err), withJsonForms(o.secrets()));
    o.post(`${card.ticket} watch: note — could not hand the card back: ${reason}`);
  }
}

// A move back to In Progress the watcher made (a failed land, red CI, a conflict with main) is a fix round.
export async function watcherFixRound(o: Options, ctx: Ctx, card: Card, gotTo: string) {
  const state = loadCardState(o, { ...card, column: COLUMN.inProgress });
  const over = addFixRound(o, card, state);
  if (over) await block(o, ctx, card, `budget exceeded — ${over}`, gotTo);
}
