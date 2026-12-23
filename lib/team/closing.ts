import { blockForUser, leaveWithUser } from '../watch/block.ts';
import type { Ctx } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import type { BackupResult } from './backup.ts';
import type { Advance, Build, Ending } from './build.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { alsoTold, temperStopped } from './core/ticket/story-changes.ts';
import { reasonOf } from './session-result.ts';

const FINISHED: Advance = { phase: { kind: 'finished' } };

export function pushCommits({ o, backup, prUrl }: Build): BackupResult {
  if (backup === null) return { prUrl, isPushed: true, waiting: null, refused: null };
  try {
    return backup.run();
  } catch (err) {
    return { prUrl, isPushed: false, waiting: null, refused: reasonOf(err, o) };
  }
}

// A move that Kaneo made and could not confirm is temper's own, not the user's.
export function isWhereTemperPutIt({ phase, ending, column }: Build, columnNow: string): boolean {
  if (columnNow === column || columnNow === COLUMN.inProgress) return true;
  return columnNow === COLUMN.blocked && phase.kind === 'closing' && ending?.kind === 'block';
}

export async function close(build: Build, ctx: Ctx): Promise<Advance> {
  const { o, card, ticket } = build;
  const lastPush = pushCommits(build);
  const column = await ctx.board.columnOf(card.id);
  if (column === null) {
    o.post(`${card.ticket} watch: note — deleted from the board before temper could say why it stopped`);
    return FINISHED;
  }
  await ticket.hideRole();
  const ending = isWhereTemperPutIt(build, column) ? build.ending : ({ kind: 'leave', column } as const);
  if (ending === null) throw new Error('the build is closing, but nothing says why');
  await endAs(ending, build, ctx, lastPush);
  return FINISHED;
}

async function endAs(ending: Ending, { o, card, ticket }: Build, ctx: Ctx, lastPush: BackupResult): Promise<void> {
  const { prUrl } = lastPush;
  const notOnGithub = whatIsNotOnGithub(lastPush);
  if (ending.kind === 'block') {
    await ticket.tryToWrite({ ...temperStopped('and the card waits for you'), prUrl });
    await blockForUser(o, ctx, card, notOnGithub === null ? ending.needs : withAlso(ending.needs, notOnGithub));
    return;
  }
  const steps = notOnGithub === null ? {} : alsoTold(ticket.story(), o.now(), notOnGithub);
  await ticket.tryToWrite({ ...temperStopped(`as the card was moved to ${ending.column}`), prUrl, ...steps });
  await leaveWithUser(o, ctx, card);
}

function whatIsNotOnGithub({ isPushed, waiting, refused }: BackupResult): string | null {
  const reason = refused ?? waiting;
  if (reason === null) return null;
  return isPushed
    ? `The commits are on GitHub, but their draft pull request is not there yet: ${reason}`
    : `The newest commits are only in temper's clone, not on GitHub: ${reason}`;
}

export function withAlso(needs: NeedsYou, also: string): NeedsYou {
  return { ...needs, also: [...(needs.also ?? []), also] };
}
