import { UploadRefused, type Card } from '../board.ts';
import { HostError } from '../githost/host-error.ts';
import { MirrorRefusal } from '../githost/mirror.ts';
import { KaneoError } from '../kaneo.ts';
import type { Ctx, CycleOptions, Memo, Options } from './types.ts';
import type { Skipped } from './bot-rights.ts';
import { ClaudeMissing, VersionChanged, WatchRefused } from './refusals.ts';
import { firstLine } from './text.ts';

export function skip(o: Options, m: Memo, projectId: string, name: string, { reason, passes }: Skipped) {
  if (m.skipped.get(projectId)?.reason !== reason) o.post(`watch: skipped — ${name}: ${reason}`);
  m.skipped.set(projectId, { name, reason, passes });
}

export const isForbidden = (err: unknown) => err instanceof KaneoError && err.status === 403;

// A 403 means the bot's rights changed under it: the board waits a cycle, and its workspace is checked again.
export function forbidden(
  o: CycleOptions,
  m: Memo,
  { projectId, workspaceId, name }: Pick<Ctx, 'projectId' | 'workspaceId' | 'name'>,
) {
  m.rights.delete(workspaceId);
  const reason = `Kaneo refused a request (403); checking ${o.keys.botUser()!.name}'s rights again next cycle`;
  skip(o, m, projectId, name, { reason, passes: true });
}

// Runs one board's part of the cycle; false when Kaneo refused it, and the board is marked refused and left out of
// the rest of the cycle.
export async function onBoard(o: CycleOptions, m: Memo, ctx: Ctx, fn: () => Promise<void>) {
  try {
    await fn();
    return true;
  } catch (err) {
    if (!isForbidden(err)) throw err;
    ctx.refused = true;
    forbidden(o, m, ctx);
    return false;
  }
}

// No answer at all, the watcher's key, the bot's rights and the limit on requests are never about one card.
const NOT_ABOUT_ONE_CARD: readonly number[] = [0, 401, 403, 429];

// Runs what the cycle does for one card; false when Kaneo failed on it, and the others go on without it.
export async function onCard(o: CycleOptions, ticket: string, fn: () => Promise<void>): Promise<boolean> {
  try {
    await fn();
    return true;
  } catch (err) {
    const isKaneos = err instanceof KaneoError || err instanceof UploadRefused;
    if (!isKaneos || NOT_ABOUT_ONE_CARD.includes(err.status)) throw err;
    o.noteOnce(
      `${ticket} watch: note — Kaneo fails on this card, so temper goes on with the others: ${firstLine(err)}`,
    );
    return false;
  }
}

// `onCard` deals with Kaneo's failures, and none of the others is about one card.
const NOT_FOR_THE_CARD = [KaneoError, UploadRefused, ClaudeMissing, WatchRefused, VersionChanged, MirrorRefusal];

// The next poll tries again.
export async function unlessItFails(o: CycleOptions, card: Card, work: () => Promise<void>): Promise<void> {
  try {
    await work();
  } catch (err) {
    if (NOT_FOR_THE_CARD.some((kind) => err instanceof kind)) throw err;
    const what =
      err instanceof HostError
        ? 'GitHub fails on this card, so temper goes on with the others'
        : 'temper fails on this card, and goes on with the others';
    o.noteOnce(`${card.ticket} watch: note — ${what}: ${firstLine(err)}`);
  }
}
