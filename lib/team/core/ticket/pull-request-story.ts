import { isProjectBranch } from '../../../workflow.ts';
import { temperStopped } from './story-changes.ts';
import type { CardStory } from './story.ts';

const THE_USER_MERGES = 'you merge the pull request';
const FIX_UNLESS_BASE_FAILS = 'a fix by the team, or your turn if it fails there too';

const whoMergesInto = (base: string): string =>
  isProjectBranch(base) ? `temper merges the pull request into ${base}` : THE_USER_MERGES;

export function runsTheGates(base: string): Pick<CardStory, 'now' | 'next'> {
  return { now: 'the team is done, and temper runs the gates', next: whoMergesInto(base) };
}

export function looksAtBase(base: string): Pick<CardStory, 'now' | 'next'> {
  const now = `a gate failed, and temper runs the gates on ${base} to see whether it fails there too`;
  return { now, next: FIX_UNLESS_BASE_FAILS };
}

export function waitsForBase(check: string, base: string): Pick<CardStory, 'now' | 'next'> {
  const now = `the check ${check} failed on the pull request, and temper waits for the same check on ${base}`;
  return { now, next: FIX_UNLESS_BASE_FAILS };
}

export function waitsForChecks(
  prUrl: string,
  base: string,
): Pick<CardStory, 'now' | 'next' | 'prUrl' | 'isTooEarlyToMerge'> {
  const now = 'the pull request is ready, and temper waits for its checks';
  return { now, next: whoMergesInto(base), prUrl, isTooEarlyToMerge: false };
}

export function projectNotFinished(prUrl: string): Pick<CardStory, 'now' | 'next' | 'prUrl' | 'isTooEarlyToMerge'> {
  const now = 'the pull request is a draft, as cards of this project are not Done';
  return { now, next: 'temper goes on with them', prUrl, isTooEarlyToMerge: true };
}

export function readyToMerge(): Pick<CardStory, 'now' | 'next'> {
  return { now: 'the pull request is ready to merge', next: THE_USER_MERGES };
}

export function leftToYou(why: string): Pick<CardStory, 'now' | 'next'> {
  return { now: `the pull request is ready, but temper doesn't merge it: ${why}`, next: THE_USER_MERGES };
}

export function pullRequestEnded(state: 'merged' | 'closed'): Pick<CardStory, 'now' | 'next' | 'isTooEarlyToMerge'> {
  const isTooEarlyToMerge = false;
  if (state === 'closed') return { ...temperStopped('as its pull request was closed'), isTooEarlyToMerge };
  return { now: 'the pull request is merged', next: null, isTooEarlyToMerge };
}
