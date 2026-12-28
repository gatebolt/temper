import { firstLine } from '../watch/text.ts';
import type { BackupResult } from './backup.ts';
import type { Phase, WorktreeAtStop } from './build.ts';
import { partyInWords } from './core/parties.ts';
import type { Look } from './quiet-look.ts';
import type { RoleSession } from './role-session.ts';

// Once whoever was at work has ended.
export function stoppedInWords(phase: Phase, look: Look): string[] {
  switch (phase.kind) {
    case 'installing':
      return ['Stopping the install... stopped.'];
    case 'asking-main':
      return ['Stopping the gates on main... stopped.'];
    case 'running': {
      const role = `Stopping ${partyInWords(phase.round.step.role)}... ${howItEnded(phase.session)}`;
      if (look.running === null) return [role];
      const investigator = partyInWords('investigator');
      return [role, `Stopping ${investigator} that looked at it... ${howItEnded(look.running.session)}`];
    }
    default:
      return [];
  }
}

function howItEnded(session: RoleSession): string {
  const end = session.poll();
  return end.state === 'ended' && !end.stoppedByWatcher ? 'it had ended already.' : 'stopped.';
}

// None: no role was at work, and GitHub has every commit. `isWorkSaved`: before this stop.
export function savedInWords(
  atStop: WorktreeAtStop,
  push: BackupResult,
  { hadRole, isWorkSaved, folder }: { hadRole: boolean; isWorkSaved: boolean; folder: string },
): string[] {
  const commitsOnlyHere = push.isPushed ? [] : [`Its newest commits are ${onThisMachineOnly(push)}`];
  if (!hadRole) return commitsOnlyHere;
  const saving = (end: string) => `Saving its unfinished work... ${end}`;
  const { whyNotSaved, notCommitted, isTipMoved } = atStop;
  if (whyNotSaved !== null) return [saving(whyNotSaved)];
  const isAllCommitted = !('unread' in notCommitted) && notCommitted.length === 0;
  if (!isAllCommitted) {
    return [saving(`not all of it is in a commit. The rest is in ${folder}.`), ...commitsOnlyHere];
  }
  if (isTipMoved) {
    return [saving(push.isPushed ? 'saved on the branch and on GitHub.' : `saved ${onThisMachineOnly(push)}`)];
  }
  if (!isWorkSaved) return [saving('there was none.'), ...commitsOnlyHere];
  if (push.isPushed) return [saving('it was saved already, on the branch and on GitHub.')];
  return [saving('it was saved already.'), ...commitsOnlyHere];
}

function onThisMachineOnly({ refused }: BackupResult): string {
  const why = refused === null ? ", because GitHub can't be reached" : `: ${firstLine(refused)}`;
  return `on this machine only${why}.`;
}
