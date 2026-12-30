import type { PrRecord } from '../prs.ts';

export type Failure = Pick<NonNullable<PrRecord['failure']>, 'message' | 'count' | 'since'>;

// The same failure this many times in a row, over at least this long, is one for the user: a token that can't read what
// temper needs never heals itself, and a GitHub outage this long is worth a look anyway.
const MOST_TRIES = 5;
const LONGEST_MS = 15 * 60_000;

export function failedAgain(before: Failure | undefined, message: string, now: number): Failure {
  const { count, since } = before?.message === message ? before : { count: 0, since: now };
  return { message, count: count + 1, since };
}

export const isLasting = ({ count, since }: Failure, now: number): boolean =>
  count >= MOST_TRIES && now - since >= LONGEST_MS;
