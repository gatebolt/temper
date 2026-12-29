import type { Card } from '../board.ts';
import { onSubTicket, refresh } from '../watch/sub-tickets.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { KEPT_BY_USER, TO_BE_BUILT } from '../workflow.ts';
import type { StoppedCard } from './card-types.ts';
import type { PieceMoved, Progress } from './core/decisions/history.ts';
import { nextStepIfKnown } from './core/decisions/next-step.ts';
import {
  hasWholeCardWorkStarted,
  pieceToPlan,
  piecesInTheWay,
  piecesOf,
  splitIn,
  type Piece,
  type PieceState,
} from './core/decisions/pieces.ts';
import { talkIn } from './core/decisions/questions.ts';
import { columnByUser } from './moved-on.ts';

// `isTrusted`: every sub-ticket counts as put there by the user, so that Kaneo is asked nothing.
type Where = { o: CycleOptions; ctx: Ctx; isRoleAtWork: boolean; isTrusted?: true };

// What the user did with the sub-tickets since the card's last event about them. Kaneo is asked only about one that
// temper itself can have put where it is.
export async function newMoves(progress: Progress, { o, ctx, isRoleAtWork, isTrusted }: Where): Promise<PieceMoved[]> {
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
    const add = (to: PieceMoved['to'] | null) => {
      const mustWait = to === 'back' && !waitedFor.has(ticket) && !mayComeBack(progress, planned, isRoleAtWork);
      if (to === null || mustWait) return;
      moves.push({ kind: 'piece-moved', ticket, to, wasBeingPlanned: planned === ticket });
    };
    const subTicket = subTicketOf(piece, ctx);
    // A sub-ticket that was deleted keeps nothing on hold.
    if (subTicket === undefined) add(state === 'held' ? 'back' : null);
    else if (isTrusted || !mayBeTempersMove(state, subTicket)) add(moveTo(state, subTicket.column));
    else {
      await onSubTicket(o, subTicket, async () => {
        const column = await columnByUser(o, ctx.board, subTicket.id);
        add(column === null ? null : moveTo(state, column));
      });
    }
  }
  return moves;
}

// For a parent in Blocked: whether what it waits for is over, as the user has moved a sub-ticket.
export async function isFreedByMove(o: CycleOptions, ctx: Ctx, { wayOn, progress }: StoppedCard): Promise<boolean> {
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
  const where = { o, ctx, isRoleAtWork: false };
  // At each poll, so Kaneo is asked only when the answer matters.
  if (!isFreedBy(await newMoves(progress, { ...where, isTrusted: true }))) return false;
  return isFreedBy(await newMoves(progress, where));
}

// A listing comes in pages, and a card can fall between two of them.
async function listAgainIfMissing(ctx: Ctx, pieces: readonly Piece[]): Promise<void> {
  if (pieces.some((piece) => subTicketOf(piece, ctx) === undefined)) await refresh(ctx);
}

function moveTo(state: PieceState, column: string): PieceMoved['to'] | null {
  if (state === 'done') return null;
  const isOut = state === 'held' || state === 'left-out';
  if (TO_BE_BUILT.has(column)) return isOut ? 'back' : null;
  if (state === 'left-out') return null;
  if (KEPT_BY_USER.has(column)) return 'left-out';
  return isOut ? null : 'held';
}

// It puts those of finished pieces in Done, and takes others along with their parent.
function mayBeTempersMove(state: PieceState, { column }: Card): boolean {
  return KEPT_BY_USER.has(column) && state !== 'done' && state !== 'left-out';
}

// For a piece that the card doesn't wait for. While the next piece is being planned, another one would take its place.
// After the docs have begun, it is too late.
function mayComeBack(progress: Progress, planned: string | null, isRoleAtWork: boolean): boolean {
  return planned === null && !isTooLate(progress, isRoleAtWork);
}

export function isTooLate(progress: Progress, isRoleAtWork: boolean): boolean {
  const split = splitIn(progress.events);
  if (split === null || hasWholeCardWorkStarted(progress.events, split)) return true;
  const step = nextStepIfKnown(progress);
  return step?.kind === 'run' && step.role === 'tech-writer' && (isRoleAtWork || step.soFar !== null);
}

// The ticket of the piece that the Tech lead was asked to plan, when that has begun.
function pieceInPlanning(progress: Progress, isRoleAtWork: boolean): string | null {
  const { open, soFar } = talkIn(progress.events);
  const hasBegun = isRoleAtWork || open !== null || soFar !== null;
  return hasBegun ? (pieceToPlan(progress)?.ticket ?? null) : null;
}

export function subTicketOf({ ticket }: Pick<Piece, 'ticket'>, { subTickets, cards }: Ctx): Card | undefined {
  return [...subTickets, ...cards].find((card) => card.ticket === ticket);
}
