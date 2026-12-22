import type { Session } from '../../lib/team/core/decisions/types.ts';
import type { Role } from '../../lib/team/core/types.ts';
import type { EndingKind, SessionEnding } from './team-endings.ts';
import { endingsAt, GETS_QUIET, isMovedToReady, LANDING_TROUBLE, usuallyNext } from './team-happenings.ts';
import { after, did, pathOf, reactionTo, type Happening, type Stop } from './team-stops.ts';

type Choose = (endings: readonly SessionEnding[], session: Session) => readonly SessionEnding[];
// What goes wrong for ever: how sessions end, how often they get quiet, and whether landing fails.
export type World = { choose: Choose; quiet: number; landingFails: boolean };

const MOST_EVENTS = 80;
const MOST_STARTS = 40;
const NOW_AND_THEN = 0.1;

const ofKind =
  (...wanted: readonly EndingKind[]): Choose =>
  (endings) =>
    endings.filter(({ kind }) => wanted.includes(kind));

const named =
  (name: string): Choose =>
  (endings) =>
    endings.filter((ending) => ending.name === name);

const everythingFails = (choose: Choose): World => ({ choose, quiet: NOW_AND_THEN, landingFails: true });
const onlyFor = (role: Role, name: string): World => ({
  choose: (endings, session) => (session.role === role ? named(name)(endings, session) : []),
  quiet: 0,
  landingFails: false,
});
const alwaysQuiet = (choose: Choose): World => ({ choose, quiet: 1, landingFails: false });

export const WORLDS: Record<string, World> = {
  'every session fails': everythingFails(ofKind('fails')),
  'every session asks': everythingFails(ofKind('asks')),
  'every session gets stuck and every report is bad': everythingFails(ofKind('gets stuck', 'reports')),
  'every result is sent back': everythingFails(ofKind('sends back', 'reports')),
  'every role but an expert asks an expert': everythingFails((endings, { note }) =>
    note?.reason === 'question' ? [] : endings.filter(({ kind, name }) => kind === 'asks' && name !== 'asks the user'),
  ),
  'anything goes wrong': everythingFails(ofKind('fails', 'asks', 'gets stuck', 'sends back', 'reports')),
  'only the landing fails': { choose: () => [], quiet: 0, landingFails: true },
  'only the Reviewer sends back': onlyFor('reviewer', 'sends it back'),
  'only the Reviewer sends back, for something new each time': onlyFor('reviewer', 'sends it back for something new'),
  'only the Tech writer sends back': onlyFor('tech-writer', 'sends it back'),
  'only the Tech writer sends back, for something new each time': onlyFor(
    'tech-writer',
    'sends it back for something new',
  ),
  'only QA sends back, for the product': onlyFor('qa', 'fails the product'),
  'only QA sends back, for the docs': onlyFor('qa', 'fails the docs'),
  'only the Check sends back': onlyFor('check', 'sends it back'),
  'only the Check sends back, for something new each time': onlyFor('check', 'sends it back for something new'),
  'the product is at fault again after each fix': onlyFor('reviewer', 'gets stuck'),
  'every session is quiet and no look sees progress': alwaysQuiet(() => []),
  'every session is quiet and every look sees it is stuck': alwaysQuiet(named('sees it is stuck')),
};

export type End = { stop: Stop; problem: string | null };

// Where a card ends in a world like this: Blocked, split, or landed where landing works.
export function endIn(world: World, first: Stop, random: () => number): End {
  let stop = first.counters.onHold ? after(reactionTo(first, isMovedToReady(first))) : first;
  let starts = 0;
  for (let events = 0; events < MOST_EVENTS && starts <= MOST_STARTS; events++) {
    if (stop.counters.onHold) return { stop, problem: null };
    const next = nextIn(world, stop, random);
    if (next === null) {
      const mayEnd = stop.counters.split || !world.landingFails;
      return { stop, problem: mayEnd ? null : `${pathOf(stop)}: is over without a block` };
    }
    stop = after(reactionTo(stop, next));
    starts += stop.actions.filter(({ kind }) => kind === 'start').length;
  }
  return { stop, problem: `${pathOf(stop)}: ${starts} starts without an end` };
}

function nextIn({ choose, quiet, landingFails }: World, stop: Stop, random: () => number): Happening | null {
  const { running, looking, stopping } = stop.counters;
  const pick = <T>(options: readonly T[]): T => options[Math.floor(random() * options.length)];
  if (did(stop, 'ready-to-land')) return landingFails ? pick(LANDING_TROUBLE) : null;
  const session = looking ?? running;
  if (session === null || (looking === null && stopping !== null)) return usuallyNext(stop);
  if (looking === null && random() < quiet) return GETS_QUIET;
  const endings = endingsAt(stop, session);
  const wrong = choose(endings, session);
  return wrong.length === 0 ? endings[0] : pick(wrong);
}

export function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}
