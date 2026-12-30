import { refusedGateInWords, refusedGates } from '../guarded-gates.ts';
import { withoutSecrets } from '../safe-git.ts';
import type { Ctx } from '../watch/types.ts';
import { worktreeOf, type Build } from './build.ts';
import { stoppedUntilMainIsRight, withDetails } from './core/decisions/stops.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';

const REFUSED = 'A guard refuses these commands of the Gates line, so the Check could not run them';

// Asked early, so the team does no work for a Check that could never pass. Null when each gate may run.
export function stopForRefusedGates(build: Build, ctx: Ctx, gates: readonly string[]): NeedsYou | null {
  const { o, m, branch, onTeam } = build;
  const refused = refusedGates(gates, {
    home: o.home,
    env: withoutSecrets(o.env),
    clone: ctx.clone,
    projectId: ctx.projectId,
    kaneoUrl: o.kaneo.url,
    worktree: worktreeOf(build).path,
    safetyNetPkg: m.safetyNet as string,
  });
  if (refused.length === 0) return null;
  return stoppedUntilMainIsRight(withDetails(REFUSED, refused.map(refusedGateInWords)), branch, onTeam.base);
}
