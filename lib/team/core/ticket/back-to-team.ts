import type { LandingFailure, WorkForTeam } from '../decisions/history.ts';
import type { Step } from '../decisions/next-step.ts';

const WHAT_BROKE: Record<LandingFailure['reason'], string> = {
  'land-failed': 'the gates failed',
  'ci-failed': 'CI failed on the pull request',
  conflict: 'the pull request conflicts with the base branch',
};

export function whyBackToTeam(work: WorkForTeam): string {
  switch (work.kind) {
    case 'commented':
      return 'there are new comments on the pull request';
    case 'piece-moved':
      return `you brought ${work.ticket} back`;
    case 'landing-failed':
      return WHAT_BROKE[work.failure.reason];
  }
}

// With what the team does about it.
export function backInWords(work: WorkForTeam, next: Step): string {
  return `${whyBackToTeam(work)}${promiseOf(work, next)}`;
}

function promiseOf({ kind }: WorkForTeam, next: Step): string {
  if (kind === 'commented') return ', and the team will read them';
  if (kind === 'piece-moved') return ', and temper builds it with this card';
  return next.kind === 'ask-user' ? '' : ', and temper will fix it';
}
