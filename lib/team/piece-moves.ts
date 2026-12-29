import type { Card } from '../board.ts';
import { onSubTicket, refresh } from '../watch/sub-tickets.ts';
import type { Ctx, CycleOptions, Memo } from '../watch/types.ts';
import { KEPT_BY_USER, TO_BE_BUILT } from '../workflow.ts';
import type { StoppedCard } from './card-types.ts';
import type { PieceMoved, Progress } from './core/decisions/history.ts';
import { nextStepIfKnown } from './core/decisions/next-step.ts';
import { pieceToPlan, piecesInTheWay, piecesOf, type Piece, type PieceState } from './core/decisions/pieces.ts';
import { talkIn } from './core/decisions/questions.ts';
import { columnByUser } from './moved-on.ts';

type Asking = { o: CycleOptions; m: Pick<Memo, 'takenOutByUser'>; ctx: Ctx };
type PieceNotOut = Exclude<PieceState, 'left-out'>;
// `isTrusted`: every sub-ticket counts as put there by the user, so that Kaneo is asked nothing.
type Where = Asking & { isRoleAtWork: boolean; isTrusted?: true };

// What the user did with the sub-tickets since the card's last event about them. Kaneo is asked only about one that
// temper itself can have put where it is.
export async function newMoves(progress: Progress, where: Where): Promise<PieceMoved[]> {
  const { o, ctx, isRoleAtWork } = where;
  const pieces = piecesOf(progress) ?? [];
  await listAgainIfMissing(
    ctx,
    pieces.filter(({ state }) => state === 'held'),
  );
  const planned = pieceInPlanning(progress, isRoleAtWork);
  const waitedFor = new Set(piecesInTheWay(progress).map((piece) => piece.ticket));
  const moves: PieceMoved[] = [];
  for (const piece of pieces) {
    const { ticket, state } = piece;
    if (ticket === null) continue;
    const canComeBack = waitedFor.has(ticket) || !mustWait(progress, isRoleAtWork);
    const add = (to: PieceMoved['to'] | null) => {
      if (to === null || (to === 'back' && !canComeBack)) return;
      moves.push({ kind: 'piece-moved', ticket, to, wasBeingPlanned: planned === ticket });
    };
    const subTicket = subTicketOf(piece, ctx);
    // A sub-ticket that was deleted keeps nothing on hold.
    if (subTicket === undefined) add(state === 'held' ? 'back' : null);
    else if (state !== 'left-out' || canComeBack) {
      await onSubTicket(o, subTicket, async () => add(await moveByUser(state, subTicket, where)));
    }
  }
  return moves;
}

async function moveByUser(state: PieceState, subTicket: Card, where: Where): Promise<PieceMoved['to'] | null> {
  const { o, ctx, isTrusted } = where;
  if (state === 'left-out') {
    const isBack = isTrusted ? TO_BE_BUILT.has(subTicket.column) : await isBroughtBack(subTicket, where);
    return isBack ? 'back' : null;
  }
  if (isTrusted || !mayBeTempersMove(state, subTicket)) return moveTo(state, subTicket.column);
  const column = await columnByUser(o, ctx.board, subTicket.id);
  return column === null ? null : moveTo(state, column);
}

// For a piece that was taken out. temper may have taken its sub-ticket along with the parent since the user brought it
// back.
export async function isBroughtBack({ id, column }: Card, { o, m, ctx }: Asking): Promise<boolean> {
  if (TO_BE_BUILT.has(column)) return true;
  if (!KEPT_BY_USER.has(column) || m.takenOutByUser.has(id)) return false;
  const byUser = await columnByUser(o, ctx.board, id);
  const isBack = byUser !== null && TO_BE_BUILT.has(byUser);
  if (!isBack) m.takenOutByUser.add(id);
  return isBack;
}

// For a parent in Blocked: whether what it waits for is over, as the user has moved a sub-ticket.
export async function isFreedByMove(
  o: CycleOptions,
  m: Memo,
  ctx: Ctx,
  { wayOn, progress }: StoppedCard,
): Promise<boolean> {
  if (wayOn !== 'answer' && wayOn !== 'sub-ticket') return false;
  const { plan, events } = progress;
  const unfinished = (piecesOf(progress) ?? []).filter(({ state }) => state !== 'done' && state !== 'left-out');
  if (wayOn === 'sub-ticket') await listAgainIfMissing(ctx, unfinished);
  const isFreedBy = (moves: readonly PieceMoved[]) => {
    const step = nextStepIfKnown({ plan, events: [...events, ...moves] });
    if (step === null) return false;
    if (wayOn === 'answer') return step.kind === 'drop-piece';
    if (step.kind !== 'wait-for-sub-ticket') return true;
    // The last held piece was taken out: the card goes on, to ask what to do with nothing left to build.
    return step.held.length === 0 && moves.some(({ to }) => to === 'left-out');
  };
  const where = { o, m, ctx, isRoleAtWork: false };
  // At each poll, so Kaneo is asked only when the answer matters.
  if (!isFreedBy(await newMoves(progress, { ...where, isTrusted: true }))) return false;
  return isFreedBy(await newMoves(progress, where));
}

// A listing comes in pages, and a card can fall between two of them.
async function listAgainIfMissing(ctx: Ctx, pieces: readonly Piece[]): Promise<void> {
  if (pieces.some((piece) => subTicketOf(piece, ctx) === undefined)) await refresh(ctx);
}

function moveTo(state: PieceNotOut, column: string): PieceMoved['to'] | null {
  if (state === 'done') return null;
  const isHeld = state === 'held';
  if (TO_BE_BUILT.has(column)) return isHeld ? 'back' : null;
  if (KEPT_BY_USER.has(column)) return 'left-out';
  return isHeld ? null : 'held';
}

// It puts those of finished pieces in Done, and takes others along with their parent.
function mayBeTempersMove(state: PieceNotOut, { column }: Card): boolean {
  return KEPT_BY_USER.has(column) && state !== 'done';
}

// Only a round on a piece goes on as it was: before any other one, the piece that is back would be planned first.
function mustWait(progress: Progress, isRoleAtWork: boolean): boolean {
  const isBuilt = (piecesOf(progress) ?? []).some(({ state }) => state === 'being-built');
  return hasBegun(progress, isRoleAtWork) && !isBuilt;
}

// The ticket of the piece that the Tech lead was asked to plan, when that has begun.
function pieceInPlanning(progress: Progress, isRoleAtWork: boolean): string | null {
  return hasBegun(progress, isRoleAtWork) ? (pieceToPlan(progress)?.ticket ?? null) : null;
}

// The round that is next, or that is under way.
function hasBegun({ events }: Progress, isRoleAtWork: boolean): boolean {
  const { open, soFar } = talkIn(events);
  return isRoleAtWork || open !== null || soFar !== null;
}

export function subTicketOf({ ticket }: Pick<Piece, 'ticket'>, { subTickets, cards }: Ctx): Card | undefined {
  return [...subTickets, ...cards].find((card) => card.ticket === ticket);
}
