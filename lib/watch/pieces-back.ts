import type { Card } from '../board.ts';
import { prStore } from '../prs.ts';
import type { NeedsYou } from '../team/core/ticket/needs-you.ts';
import type { RecordedPlace } from '../team/core/ticket/read-progress.ts';
import { isBroughtBack } from '../team/piece-moves.ts';
import { placeInStory } from '../team/restored-card.ts';
import { COLUMN, KEPT_BY_USER, LABEL, TO_BE_BUILT } from '../workflow.ts';
import { cardSpeaker, isFollowed } from './card-speaker.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import { holdAgain } from './held-again.ts';
import { parentOf } from './sub-tickets.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

type Watching = { o: CycleOptions; m: Memo; ctx: Ctx };
type WithParent = { subTicket: Card; parent: Card };

// For a finished parent, as no build is there to take the piece in. Only before upkeep and landing: a landing that runs
// its gates would not notice that the card went back.
export async function sendPiecesBack(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void> {
  for (const subTicket of ctx.subTickets.filter((one) => mayBeBack(m, one))) {
    const parent = parentOf(subTicket, ctx.cards);
    if (parent === undefined || !waitsForPullRequest(m, parent)) continue;
    if (!isNotBuilt(placeInStory(o, parent), subTicket.ticket)) continue;
    await onCard(o, parent.ticket, () =>
      unlessItFails(o, parent, () => sendIfBroughtBack({ o, m, ctx }, { subTicket, parent })),
    );
  }
}

function mayBeBack({ takenOutByUser }: Memo, { id, column }: Card): boolean {
  return TO_BE_BUILT.has(column) || (KEPT_BY_USER.has(column) && !takenOutByUser.has(id));
}

// One that is on its way to the team takes in what else came back once it is built.
function waitsForPullRequest({ build, notLookedAt, stoppedCards, finishedCards }: Memo, parent: Card): boolean {
  const { id } = parent;
  const isElsewhere = build?.card.id === id || notLookedAt.has(id) || stoppedCards.has(id);
  return isFollowed(parent) && !isElsewhere && finishedCards.get(id)?.isToFix !== true;
}

// A piece that is back, with no role at work since then, was not sent yet: temper ended before that.
function isNotBuilt(place: RecordedPlace | null, ticket: string): boolean {
  if (place?.now.kind !== 'done') return false;
  const { events } = place;
  const at = events.findLastIndex((event) => event.kind === 'piece-moved' && event.ticket === ticket);
  const move = events[at];
  if (move?.kind !== 'piece-moved') return false;
  return move.to === 'left-out' || (move.to === 'back' && !events.slice(at + 1).some((event) => 'name' in event));
}

async function sendIfBroughtBack(watching: Watching, { subTicket, parent }: WithParent): Promise<void> {
  const { o, m, ctx } = watching;
  if (!(await isBroughtBack(subTicket, watching))) return;
  const { ticket } = subTicket;
  const finished = await holdAgain(o, m, ctx, parent);
  if (finished === null) return;
  try {
    if ('cannot' in finished) await blockParent(watching, parent, cannotTakeIn(ticket, finished.cannot));
    else {
      const work = { kind: 'piece-moved', ticket, to: 'back', wasBeingPlanned: false } as const;
      await cardSpeaker(o, m, ctx).sendToTeam(parent, work);
    }
  } finally {
    ctx.dirty = true;
  }
}

function cannotTakeIn(ticket: string, cannot: NeedsYou): NeedsYou {
  const happened = `You brought ${ticket} back, and temper could not go on with this card.\n${cannot.happened}`;
  return { ...cannot, happened };
}

async function blockParent({ o, m, ctx }: Watching, parent: Card, needs: NeedsYou): Promise<void> {
  await cardSpeaker(o, m, ctx).block(parent, needs);
  // So that another piece of it that is back does not Block it again.
  parent.column = COLUMN.blocked;
  prStore(o.paths.prs).update(parent.id, { phase: 'blocked', noneSeen: 0 });
  if (parent.labels.includes(LABEL.readyToLand)) await ctx.board.unlabel(parent.id, LABEL.readyToLand);
}
