import { rootCauseIn } from '../decisions/bug-steps.ts';
import {
  droppedTasks,
  finishedTasks,
  hasDoneCardStep,
  isFailing,
  lastChangeAt,
  lastRound,
  type CardEvent,
  type Progress,
} from '../decisions/history.ts';
import { piecesOf, type Piece } from '../decisions/pieces.ts';

export const NOTHING_YET = 'Nothing yet.';
export const DESIGN_DONE = 'the design.';
export const PULL_REQUEST_OPEN = 'everything: the pull request is open.';
export const CANNOT_TELL =
  "temper can't tell from here. Look at the card's branch, and at its PROGRESS comment if it has one.";

type Events = readonly CardEvent[];

const inWords = new Intl.ListFormat('en-GB');

export function builtSoFar(progress: Progress): string {
  const { events } = progress;
  const done = [
    ...(rootCauseIn(events) === null ? [] : ['the root cause']),
    ...(hasDoneCardStep(events, 'architect') ? ['the design'] : []),
    ...(hasDoneCardStep(events, 'tech-lead') ? ['the plan'] : []),
    ...tasksAndPieces(progress),
    ...(cleanRoundAt(events, 'tech-writer') === null ? [] : ['the docs']),
    ...(isCleanSinceLastChange(events, 'qa') ? ['QA'] : []),
    ...(isCleanSinceLastChange(events, 'check') ? ['the Check'] : []),
    ...(events.some(({ kind }) => kind === 'ready-to-merge') ? ['the pull request'] : []),
  ];
  return done.length === 0 ? NOTHING_YET : `${inWords.format(done)}.`;
}

function tasksAndPieces(progress: Progress): string[] {
  const finished = finishedTasks(progress).length;
  const pieces = piecesOf(progress);
  if (pieces !== null) return [...(finished === 0 ? [] : [tasksInWords(finished)]), ...piecesInWords(pieces)];
  return finished === 0 ? [] : [`${finished} of ${tasksInWords(tasksToBuild(progress))}`];
}

function tasksToBuild({ plan, events }: Progress): number {
  const dropped = droppedTasks(events);
  return (plan?.tasks ?? []).filter(({ n }) => !dropped.has(n)).length;
}

function piecesInWords(pieces: readonly Piece[]): string[] {
  const toBuild = pieces.filter(({ state }) => state !== 'left-out');
  const done = toBuild.filter(({ state }) => state === 'done').length;
  return done === 0 ? [] : [`${done} of ${toBuild.length} ${toBuild.length === 1 ? 'sub-ticket' : 'sub-tickets'}`];
}

const tasksInWords = (count: number): string => `${count} ${count === 1 ? 'task' : 'tasks'}`;

function cleanRoundAt(events: Events, role: 'tech-writer' | 'qa' | 'check'): number | null {
  const last = lastRound(events, role, 'card');
  return last === null || isFailing(last.round.handoff) ? null : last.at;
}

// What passed before a later fix has to pass again.
function isCleanSinceLastChange(events: Events, role: 'qa' | 'check'): boolean {
  const at = cleanRoundAt(events, role);
  return at !== null && at > lastChangeAt(events);
}
