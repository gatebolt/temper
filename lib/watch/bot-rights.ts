import { BOT_RIGHTS, checkRights } from '../rights.ts';
import type { RightsResult } from '../rights.ts';
import { firstLine } from './text.ts';
import type { CycleOptions, Memo } from './types.ts';

export type Skipped = { reason: string; passes: boolean };

// A failed check is asked again this long after: a full check costs some 40 requests of Kaneo's 100 a minute.
const RIGHTS_RECHECK_MS = 5 * 60_000;
const AGREED = Object.values(BOT_RIGHTS).flat().length;

function rightsReason(o: CycleOptions, result: RightsResult) {
  if (result.ok) return null;
  const bot = o.keys.botUser()!.name;
  if (!result.extra.length && result.missing.length === AGREED) return `${bot} isn't a member: run /temper:setup`;
  const said = (what: string, rights: string[]) => `${what} right${rights.length > 1 ? 's' : ''} ${rights.join(', ')}`;
  const parts: string[] = [];
  if (result.extra.length) parts.push(said('has extra', result.extra));
  if (result.missing.length) parts.push(said('is missing', result.missing));
  return `${bot} ${parts.join(' and ')}`;
}

// Why the bot may not build in this workspace, or null. Checked once per workspace (and again at each watcher key
// swap), and a failed one again a few minutes on, so a fixed role is picked up without a restart. A check that can't be made skips the board this cycle.
export async function rightsProblem(o: CycleOptions, m: Memo, workspaceId: string): Promise<Skipped | null> {
  let known = m.rights.get(workspaceId);
  if (!known || (!known.result.ok && o.now() - known.at >= RIGHTS_RECHECK_MS)) {
    try {
      known = { result: await checkRights(o.client, workspaceId), at: o.now() };
    } catch (err) {
      const reason = `could not check ${o.keys.botUser()!.name}'s rights (${firstLine(err)}); trying again next cycle`;
      return { reason, passes: true };
    }
    m.rights.set(workspaceId, known);
  }
  const reason = rightsReason(o, known.result);
  return reason === null ? null : { reason, passes: false };
}
