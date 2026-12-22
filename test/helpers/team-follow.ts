import type { Session } from '../../lib/team/core/decisions/types.ts';
import { usuallyNext } from './team-happenings.ts';
import { after, reactionTo, type Stop } from './team-stops.ts';
import { startedIn } from './team-walk.ts';

export type Path = { stops: readonly [Stop, ...Stop[]]; started: Session | null };

// How a card gets to the next session that is wanted, or to its end without one.
export function pathToStart(first: Stop, isWanted: (session: Session) => boolean = isWork): Path {
  const stops: [Stop, ...Stop[]] = [first];
  let stop = first;
  for (;;) {
    const session = startedIn(stop);
    if (session !== undefined && isWanted(session)) return { stops, started: session };
    const next = usuallyNext(stop);
    if (next === null) return { stops, started: null };
    stop = after(reactionTo(stop, next));
    stops.push(stop);
  }
}

export function pathToEnd(first: Stop): Path['stops'] {
  return pathToStart(first, () => false).stops;
}

// A look only watches the session that does the work.
export function isWork({ note }: Session): boolean {
  return note?.reason !== 'quiet-session';
}

export function isSameWork(one: Session, other: Session): boolean {
  return one.role === other.role && one.task === other.task;
}
