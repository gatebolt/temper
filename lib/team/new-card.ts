import type { Card } from '../board.ts';
import type { Ctx } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import type { Advance, Build, PhaseOf } from './build.ts';
import { nextStep } from './core/decisions/next-step.ts';
import type { NewCard } from './core/roles/architect.ts';
import { temperDid, turnInWords } from './core/ticket/story-changes.ts';
import { redacted } from './session-result.ts';

const TYPE = 'improvement';
const RELATED = 'related';

// Does one thing at a time, as only what failed may be done again.
export async function makeNewCard(build: Build, ctx: Ctx, phase: PhaseOf<'making-card'>): Promise<Advance> {
  const { o, card, ticket, progress, ending } = build;
  const { wanted, made, isLinked, lastAtWork } = phase;
  if (made === null) {
    const text = { title: redacted(wanted.title, o), work: redacted(wanted.work, o) };
    return { phase: { ...phase, made: await cardFor(card, text, ctx) } };
  }
  if (!isLinked) {
    await ctx.board.link(card.id, made.id, RELATED);
    return { phase: { ...phase, isLinked: true } };
  }
  const did = `temper made ${made.ticket} in ${COLUMN.grilling} for work that is not part of this card`;
  await ticket.write(temperDid(ticket.story(), o.now(), did, turnInWords(nextStep(progress))));
  return { phase: ending === null ? { kind: 'between', lastAtWork } : { kind: 'closing' } };
}

// Kaneo may have made the card although an earlier try failed, and then its label may be missing.
async function cardFor(from: Card, { title, work }: NewCard, { board }: Ctx): Promise<Card> {
  const origin = `From the Architect on ${from.ticket} (${from.title}):`;
  const isIt = (card: Card) => card.title === title && card.description.startsWith(origin);
  const description = `${origin}\n\n> ${work}`;
  const made =
    (await board.listCards()).find(isIt) ??
    (await board.createCard({ type: TYPE, title, description, column: COLUMN.grilling }));
  await board.label(made.id, `type:${TYPE}`);
  return made;
}
