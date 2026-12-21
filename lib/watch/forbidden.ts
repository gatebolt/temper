import { KaneoError } from '../kaneo.ts';
import type { Ctx, CycleOptions, Memo, Options } from './types.ts';
import type { Skipped } from './bot-rights.ts';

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
