import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import { asPlainText } from '../team/core/markdown.ts';
import { withJsonForms } from '../transcripts.ts';
import type { Ctx, Options } from './types.ts';

type LinkedCard = { id: string; ticket: string; title: string };
type BoardAddress = { url: string; workspaceId: string; projectId: string };

const LONGEST_TITLE = 200;

// The address is the route of the board's own page. Without all of it, the card has no link.
export function cardLink({ id, ticket, title }: LinkedCard, { url, workspaceId, projectId }: BoardAddress): string {
  const name = `${ticket}: ${asPlainText(shortened(title))}`;
  if (!url || !workspaceId) return name;
  return `[${name}](${url}/dashboard/workspace/${workspaceId}/project/${projectId}/task/${id})`;
}

// Redacted before the title is cut and escaped: a secret would not be recognised after that.
export function redactedCardLink(o: Options, ctx: Ctx, card: Card): string {
  const title = redact(card.title, withJsonForms(o.secrets()));
  return cardLink({ ...card, title }, { ...ctx, url: o.kaneo.url });
}

export function linksOnBoard(o: Options, ctx: Ctx): (ticket: string) => string {
  return (ticket) => {
    const card = ctx.cards.find((one) => one.ticket === ticket);
    return card === undefined ? `${ticket} (no longer on the board)` : redactedCardLink(o, ctx, card);
  };
}

function shortened(title: string): string {
  const characters = [...title];
  return characters.length <= LONGEST_TITLE ? title : `${characters.slice(0, LONGEST_TITLE).join('')}…`;
}
