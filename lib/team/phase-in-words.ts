import type { Phase } from './build.ts';
import { workerOf, type Round } from './round.ts';

export function phaseInWords(phase: Phase): string {
  if (phase.kind === 'trying-again') return `between two tries of ${workerOf(phase.round)}`;
  if (phase.kind === 'waiting-for-claude') return `${workerOf(phase.round)}, waiting for Claude`;
  const round = roundOf(phase);
  if (round !== null) return workerOf(round);
  switch (phase.kind) {
    case 'installing':
      return 'the install';
    case 'asking-main':
      return 'the gates on main';
    case 'making-card':
      return 'making a new card';
    case 'between':
      return 'between two steps';
    case 'handing-over':
      return 'handing over to landing';
    case 'closing':
    case 'finished':
      return 'stopping';
    default:
      return 'getting ready';
  }
}

function roundOf(phase: Phase): Round | null {
  if ('round' in phase) return phase.round;
  return 'role' in phase ? phase.role.round : null;
}

export function whatFailed(phase: Phase): string {
  if (phase.kind === 'not-started') {
    return `temper could not write on the card that ${workerOf(phase.round)} was not started`;
  }
  if (phase.kind === 'ended') {
    return `temper could not write on the card that ${workerOf(phase.role.round)} has ended`;
  }
  if (phase.kind === 'trying-again') return `temper could not give ${workerOf(phase.round)} a second try`;
  if (phase.kind === 'making-card') return 'temper could not make and link the new card';
  if (phase.kind !== 'saving') return 'temper could not go on with the card';
  return `temper could not put all of the history of ${workerOf(phase.role.round)} on the card`;
}

export function detailsOf(phase: Phase): string[] {
  if (phase.kind === 'making-card') return [`its title is "${phase.wanted.title}"`];
  if (phase.kind !== 'saving') return [];
  const { log } = phase.role;
  return [log === null ? 'there is no copy of its log' : `its log is kept at ${log}`];
}
