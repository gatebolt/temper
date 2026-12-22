import type { CardFacts } from '../../lib/team/core/decisions/types.ts';
import { happeningsAt, usuallyNext } from './team-happenings.ts';
import { after, newCards, pathOf, reactionTo, whatHappened, type Reaction, type Stop } from './team-stops.ts';

const MOST_STEPS = 60;
export const MOST_PROBLEMS_SHOWN = 5;

// Every card walks to its end, and at every step on the way each other thing happens to it once.
export function sweep(): Stop[] {
  const stops = new Map<string, Stop>();
  const add = (stop: Stop): void => {
    const { card, facts, actions, counters } = stop;
    const key = withoutNumbering([card, facts, actions, counters]);
    if (!stops.has(key)) stops.set(key, stop);
  };
  for (const card of newCards()) {
    const usual = toItsEnd(card);
    usual.forEach(add);
    for (const stop of usual)
      for (const happening of happeningsAt(stop)) toItsEnd(after(reactionTo(stop, happening))).forEach(add);
  }
  return [...stops.values()];
}

function toItsEnd(first: Stop): Stop[] {
  const stops = [first];
  let stop = first;
  let next = usuallyNext(stop);
  while (next !== null) {
    stop = after(reactionTo(stop, next));
    stops.push(stop);
    if (stops.length > MOST_STEPS) throw new Error(`${pathOf(stop)} never comes to an end`);
    next = usuallyNext(stop);
  }
  return stops;
}

export function everyReaction(stops: readonly Stop[], change: Partial<CardFacts> = {}): Reaction[] {
  return stops.flatMap((stop) =>
    happeningsAt(stop).map((happening) => reactionTo(stop, { ...happening, facts: { ...happening.facts, ...change } })),
  );
}

// A card fails a check with its name, the steps that led there and the event.
export function problemsIn(
  reactions: readonly Reaction[],
  problemOf: (reaction: Reaction) => string | false | null,
): string[] {
  const problems: string[] = [];
  for (const reaction of reactions) {
    const problem = problemOf(reaction);
    if (problem) problems.push(`${whatHappened(reaction)}: ${problem}`);
    if (problems.length === MOST_PROBLEMS_SHOWN) break;
  }
  return problems;
}

// Two ways to the same place differ only in how many sessions, commits and answers it took.
export function withoutNumbering(value: unknown): string {
  return JSON.stringify(value)
    .replace(/"s\d+"/g, '"s"')
    .replace(/\bhead\d+/g, 'head')
    .replace(/\banswer \d+/g, 'answer')
    .replace(/"\d{4}-\d\d-\d\dT[^"]*"/g, '"then"');
}
