import { temperStopped } from './story-changes.ts';
import type { CardStory } from './story.ts';

const THE_USER_MERGES = 'you merge the pull request';
const FIX_UNLESS_MAIN_FAILS = 'a fix by the team, or your turn if it fails there too';

export function runsTheGates(): Pick<CardStory, 'now' | 'next'> {
  return { now: 'the team is done, and temper runs the gates', next: THE_USER_MERGES };
}

export function looksAtMain(main: string): Pick<CardStory, 'now' | 'next'> {
  const now = `a gate failed, and temper runs the gates on ${main} to see whether it fails there too`;
  return { now, next: FIX_UNLESS_MAIN_FAILS };
}

export function waitsForMain(check: string, main: string): Pick<CardStory, 'now' | 'next'> {
  const now = `the check ${check} failed on the pull request, and temper waits for the same check on ${main}`;
  return { now, next: FIX_UNLESS_MAIN_FAILS };
}

export function waitsForChecks(prUrl: string): Pick<CardStory, 'now' | 'next' | 'prUrl' | 'isTooEarlyToMerge'> {
  const now = 'the pull request is ready, and temper waits for its checks';
  return { now, next: THE_USER_MERGES, prUrl, isTooEarlyToMerge: false };
}

export function readyToMerge(): Pick<CardStory, 'now' | 'next'> {
  return { now: 'the pull request is ready to merge', next: THE_USER_MERGES };
}

export function pullRequestEnded(state: 'merged' | 'closed'): Pick<CardStory, 'now' | 'next' | 'isTooEarlyToMerge'> {
  const isTooEarlyToMerge = false;
  if (state === 'closed') return { ...temperStopped('as its pull request was closed'), isTooEarlyToMerge };
  return { now: 'the pull request is merged', next: null, isTooEarlyToMerge };
}
