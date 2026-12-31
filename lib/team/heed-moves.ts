import type { Card } from '../board.ts';
import { moveSubTicket, onSubTicket } from '../watch/sub-tickets.ts';
import type { Ctx } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import { roundAtWork, type Build, type Ending } from './build.ts';
import { askUser } from './closing.ts';
import type { PieceMoved, Progress } from './core/decisions/history.ts';
import { nextStep, type Step } from './core/decisions/next-step.ts';
import { pieceName } from './core/decisions/piece-steps.ts';
import { piecesOf } from './core/decisions/pieces.ts';
import { asPlainText } from './core/markdown.ts';
import type { Now } from './core/ticket/progress.ts';
import { alsoTold, turnInWords } from './core/ticket/story-changes.ts';
import { columnByUser } from './moved-on.ts';
import { newMoves, subTicketOf } from './piece-moves.ts';
import { piecesOnCard, placeOnCard } from './progress-on-card.ts';
import { soFarOf, type Round } from './round.ts';
import { redacted } from './session-result.ts';

const TOLD_OF_MOVE: Record<PieceMoved['to'], (piece: string) => string> = {
  'left-out': (piece) => `You took ${piece} out, so this card is built without it`,
  held: (piece) => `You put ${piece} on hold`,
  back: (piece) => `You brought ${piece} back, so temper builds it with this card`,
};

// Before the build goes on, as what the user moved can end the work of the role, and change what comes next.
export async function heedMoves(build: Build, ctx: Ctx): Promise<void> {
  const { o, m, phase, progress, ending } = build;
  const round = roundAtWork(phase);
  if (ending !== null || (round === null && phase.kind !== 'between')) return;
  const moves = await newMoves(progress, { o, m, ctx, isRoleAtWork: round !== null });
  if (moves.length > 0) {
    const moved = { ...progress, events: [...progress.events, ...moves] };
    const step = nextStep(moved);
    const stop = round === null ? null : endingFor(step, build, moved, ctx);
    // The events come once the role has stopped, as they are about what it did.
    if (stop !== null) build.ending = stop;
    else await tellMoves(build, moved, { moves, round, step });
  }
  if (round !== null) await startAfreshFromReady(build, ctx);
}

function endingFor(step: Step, build: Build, moved: Progress, ctx: Ctx): Ending | null {
  if (step.kind === 'wait-for-sub-ticket') {
    return { kind: 'block', needs: askUser(step, build, ctx), ...piecesOnCard(build.o, moved) };
  }
  return step.kind === 'drop-piece' ? afresh(step.piece.ticket ?? step.piece.name) : null;
}

const afresh = (ticket: string): Ending => ({ kind: 'go-on-afresh', why: `you moved ${ticket}` });

type Told = { moves: readonly PieceMoved[]; round: Round | null; step: Step };

async function tellMoves(build: Build, moved: Progress, { moves, round, step }: Told): Promise<void> {
  const { o, ticket } = build;
  const texts = (piecesOf(moved) ?? []).flatMap((piece) =>
    moves
      .filter((move) => move.ticket === piece.ticket)
      .map(({ to }) => TOLD_OF_MOVE[to](asPlainText(redacted(pieceName(piece), o)))),
  );
  const now: Now = round === null ? { kind: 'temper' } : { kind: 'role', worker: round.step, soFar: soFarOf(round) };
  const next = round === null ? turnInWords(step) : ticket.story().next;
  const isWritten = await ticket.tryToWrite({
    ...alsoTold(ticket.story(), o.now(), texts),
    ...placeOnCard(build, { progress: moved, now, next }),
  });
  if (!isWritten) ticket.keepUnwritten();
  build.progress = moved;
}

// As for any card that the user moves to Ready while it is built. The sub-ticket goes first, or its role would be stopped
// at every poll.
async function startAfreshFromReady(build: Build, ctx: Ctx): Promise<void> {
  const { o, progress } = build;
  const piece = piecesOf(progress)?.find(({ state }) => state === 'being-built');
  const subTicket = piece === undefined ? undefined : subTicketOf(piece, ctx);
  if (build.ending !== null || subTicket?.column !== COLUMN.ready) return;
  await onSubTicket(o, subTicket, () => backToInProgress(build, ctx, subTicket));
}

async function backToInProgress(build: Build, ctx: Ctx, subTicket: Card): Promise<void> {
  if ((await columnByUser(build.o, ctx.board, subTicket.id)) !== COLUMN.ready) return;
  await moveSubTicket(ctx, subTicket, COLUMN.inProgress);
  if (subTicket.column === COLUMN.inProgress) build.ending ??= afresh(subTicket.ticket);
}
