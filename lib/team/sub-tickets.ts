import type { Board, Card } from '../board.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { COLUMN, LABEL, TO_BE_BUILT } from '../workflow.ts';
import type { Advance, Build, PhaseOf } from './build.ts';
import { builtAsIn } from './core/decisions/built-as.ts';
import { splitToMake, withSplitMade, type SplitToMake } from './core/decisions/pieces.ts';
import { firstLineIn, firstLineOf, isPieceOf, splitInWords, subTicketText } from './core/ticket/sub-ticket.ts';
import { failureForTheWatcher } from './failures.ts';
import { ownStepDone } from './progress-on-card.ts';
import { reasonOf, redacted, redactedAll } from './session-result.ts';

type SubTicket = Pick<Card, 'id' | 'ticket' | 'parentId'>;

const SUBTASK = 'subtask';

// One sub-ticket for each call. A call that failed is made again, and finds what is there.
export async function makeSubTickets(
  build: Build,
  { board }: Ctx,
  phase: PhaseOf<'making-sub-tickets'>,
): Promise<Advance> {
  const { o, card, progress, ticket } = build;
  const { made, then } = phase;
  const toMake = splitToMake(progress.events);
  if (toMake === null) throw new Error('the card has no sub-tickets to make');
  const split = redactedAll(toMake, o);
  if (made.length < split.pieces.length) {
    const newest = await makeSubTicket(build, board, split, made.length + 1);
    return { phase: { ...phase, made: [...made, newest] } };
  }
  await putStrayOnesAway(o, board, card, made);
  const withTickets = { ...progress, events: withSplitMade(progress.events, made) };
  const pieces = split.pieces.map((piece, index) => ({ ...piece, ticket: made[index] }));
  await ticket.write(ownStepDone(build, withTickets, splitInWords(split.points, pieces)));
  return { phase: then, changes: { progress: withTickets } };
}

async function makeSubTicket(
  { o, card, progress }: Build,
  board: Board,
  split: SplitToMake,
  n: number,
): Promise<string> {
  const { id, ticket, parentId } = await foundOrMade(o, board, card, split, n);
  // First, so that it never looks like a card of its own.
  await board.label(id, LABEL.subTicket);
  await board.label(id, `type:${builtAsIn(progress.events).type}`);
  if (parentId === null) await board.link(card.id, id, SUBTASK);
  // One that was moved before is in Ready already, or where the user put it.
  const wasMoved = (await board.history(id)).some(({ type }) => type === 'status_changed');
  if (!wasMoved) await board.moveCard(id, COLUMN.ready);
  return ticket;
}

async function foundOrMade(
  o: CycleOptions,
  board: Board,
  card: Card,
  split: SplitToMake,
  n: number,
): Promise<SubTicket> {
  const firstLine = firstLineOf(card, split.session, n);
  const isIt = ({ description }: Card) => firstLineIn(description) === firstLine;
  let cards = await board.listCards();
  // A listing comes in pages, and a card can fall between two of them.
  if (!cards.some(isIt)) cards = await board.listCards();
  const found = cards.find(isIt);
  if (found !== undefined) return found;
  // The user can have changed its criteria since the claim.
  const parent = cards.find(({ id }) => id === card.id) ?? card;
  const description = subTicketText({ ...parent, description: redacted(parent.description, o) }, split, n);
  const made = await board.createTask({ title: split.pieces[n - 1].name, description, column: COLUMN.backlog });
  return { ...made, parentId: null };
}

// Those of a split that was done again, or one that was made twice.
async function putStrayOnesAway(o: CycleOptions, board: Board, card: Card, made: readonly string[]): Promise<void> {
  const isStray = ({ ticket, column, description }: Card) =>
    isPieceOf(card, description) && !made.includes(ticket) && TO_BE_BUILT.has(column);
  const why = `Not built: ${card.ticket} is now split into ${made.join(', ')}`;
  for (const stray of (await board.listCards()).filter(isStray)) {
    try {
      await board.moveCard(stray.id, COLUMN.backlog, why);
    } catch (err) {
      if (failureForTheWatcher(err) !== null) throw err;
      const what = 'it is not built any more, and temper could not move it to Backlog';
      o.noteOnce(`${stray.ticket} watch: note — ${what}: ${reasonOf(err, o)}`);
    }
  }
}
