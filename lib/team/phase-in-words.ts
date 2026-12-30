import type { Phase } from './build.ts';
import { partyInWords, taskText } from './core/parties.ts';
import { workerOf, type Round } from './round.ts';

export function phaseInWords(phase: Phase): string {
  const round = roundOf(phase);
  if (round !== null) return roundInWords(phase.kind, workerOf(round));
  switch (phase.kind) {
    case 'installing':
      return 'the install';
    case 'asking-base':
      return 'the gates on main';
    case 'making-card':
      return 'making a new card';
    case 'making-sub-tickets':
      return 'making the sub-tickets';
    case 'between':
      return 'between two steps';
    case 'handing-over':
      return 'handing over to landing';
    case 'ending-run':
      return 'finishing the run';
    case 'closing':
    case 'finished':
      return 'stopping';
    default:
      return 'getting ready';
  }
}

function roundInWords(kind: Phase['kind'], worker: string): string {
  if (kind === 'trying-again') return `between two tries of ${worker}`;
  return kind === 'waiting-for-claude' ? `${worker}, waiting for Claude` : worker;
}

// For the line that says what temper stops: "KAN-1 is being built: the Engineer is on task 2."
export function doingInWords(phase: Phase): string {
  const round = roundOf(phase);
  if (round !== null) return doingInRound(phase.kind, round.step);
  switch (phase.kind) {
    case 'installing':
      return 'temper is installing the packages';
    case 'asking-base':
      return 'temper is running the gates on main';
    case 'making-card':
      return 'temper is making a new card';
    case 'making-sub-tickets':
      return 'temper is making the sub-tickets';
    case 'between':
      return 'temper is between two steps';
    case 'handing-over':
      return 'temper is handing it over to landing';
    case 'ending-run':
      return 'temper is finishing the run';
    case 'closing':
    case 'finished':
      return 'temper is stopping work on it';
    default:
      return 'temper is getting it ready';
  }
}

function doingInRound(kind: Phase['kind'], { role, task }: Round['step']): string {
  const who = partyInWords(role);
  switch (kind) {
    case 'running':
      return task === 'card' ? `${who} is at work` : `${who} is on ${taskText(task)}`;
    case 'waiting-for-claude':
      return `${who} waits for Claude`;
    case 'trying-again':
      return `${who} gets a second try`;
    case 'ended':
    case 'saving':
      return `temper is saving what ${who} did`;
    default:
      return `temper is starting ${who}`;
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
  if (phase.kind === 'making-sub-tickets') return 'temper could not make the sub-tickets';
  if (phase.kind !== 'saving') return 'temper could not go on with the card';
  return `temper could not put all of the history of ${workerOf(phase.role.round)} on the card`;
}

export function detailsOf(phase: Phase): string[] {
  if (phase.kind === 'making-card') return [`its title is "${phase.wanted.title}"`];
  if (phase.kind === 'making-sub-tickets') return [`made so far: ${phase.made.join(', ') || 'none'}`];
  if (phase.kind !== 'saving') return [];
  const { log } = phase.role;
  return [log === null ? 'there is no copy of its log' : `its log is kept at ${log}`];
}
