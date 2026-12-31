import { oneLine } from '../../../watch/text.ts';
import {
  isFailing,
  type AcceptedRound,
  type BuiltAsEvent,
  type CardEvent,
  type LandingFailure,
  type MemoryFull,
  type PieceDropped,
  type PieceMoved,
  type PlacedTry,
  type RoundSoFar,
} from '../decisions/history.ts';
import { aboutText } from '../parties.ts';
import { blockingIn } from '../roles/field-checks.ts';
import type { DoneHandoff, HandoffName, Party } from '../types.ts';
import { cutTo } from './needs-you.ts';

export type Now =
  | { kind: 'role'; worker: Pick<HandoffName, 'role' | 'task' | 'round'>; soFar: RoundSoFar }
  | { kind: 'temper' } // between two steps
  // The ids of the answers that were there when temper asked the user. Null: it asked nothing.
  | { kind: 'stopped'; tip: string | null; answersBefore: readonly string[] | null }
  | { kind: 'done'; tip: string }; // handed to landing
export type Place = {
  ticket: string;
  branch: string;
  events: readonly CardEvent[];
  now: Now;
  because: string;
  next: string;
};
export type EventWithoutFacts = Extract<
  CardEvent,
  { kind: 'fix-did-not-help' | 'base-merged' | 'scratch-cleared' | 'ready-to-merge' | 'retried' | 'claude-back' }
>;
// What temper itself did or met, with its facts.
type OwnEvent = Extract<
  CardEvent,
  {
    kind: 'built-as' | 'stopped' | 'memory-full' | 'split-made' | 'piece-dropped' | 'place-unclear' | 'landing-failed';
  }
>;

export const COMMIT_LENGTH = 12;
export const BETWEEN_STEPS = 'temper, between two steps';
export const LINES_WITHOUT_FACTS: Record<EventWithoutFacts['kind'], string> = {
  'fix-did-not-help': 'temper: the first fix did not help',
  'base-merged': 'temper: merged the base branch',
  'scratch-cleared': 'temper: took .scratch/ out of the branch',
  'ready-to-merge': 'temper: the pull request is ready to merge',
  retried: 'you: moved the card to Ready',
  'claude-back': 'temper: Claude answers again',
};
export const MERGED_INTO_ROUND = `${LINES_WITHOUT_FACTS['base-merged']} into a round`;
export const BUILT_AS_IN_WORDS: Record<BuiltAsEvent['type'], string> = {
  improvement: 'an improvement',
  bug: 'a bug',
  chore: 'a chore',
  project: 'the design of a project',
  e2e: 'an e2e test',
  comment: 'a comment to understand',
};
export const DOCS_ONLY_IN_WORDS = 'a docs-only chore';
// What stands before and after the sub-ticket.
export const MOVE_IN_WORDS: Record<PieceMoved['to'], readonly [did: string, where: string]> = {
  'left-out': ['took', 'out'],
  held: ['put', 'on hold'],
  back: ['brought', 'back'],
};
export const WHILE_PLANNED = ', while it was being planned';
// Why it stopped. After both of these a NEEDS YOU has to follow.
export const AS_NEEDS_YOU_SAYS = 'temper stopped, as its NEEDS YOU comment says';
const ENDED_BEFORE = 'temper ended before this was done';
const LONGEST_JSON = 4_000;
const LONGEST_ITEM = 1_000;

// The texts in `place` must be redacted already, as long ones are cut.
export function progressLines({ ticket, branch, events, now, because, next }: Place): string[] {
  return [
    `card: ${ticket}`,
    `branch: ${branch}`,
    'done:',
    ...events.map((event) => `- ${eventLine(event)}`),
    ...linesAfterDone(now, because, next),
  ];
}

// The lines of a card on which a role or temper itself was at work when temper ended, now that this has stopped.
export function stoppedLines(lines: readonly string[], soFar: RoundSoFar | null, tip: string | null): string[] {
  const done = lines.slice(
    0,
    lines.findIndex((line) => line.startsWith('now:')),
  );
  return [
    ...done.filter((line) => line !== ''),
    `- ${eventLine({ kind: 'stopped', soFar })}`,
    ...linesAfterDone({ kind: 'stopped', tip, answersBefore: null }, ENDED_BEFORE, 'nothing'),
  ];
}

// False when the user moved the card away, and so was told nothing.
export function promisesNeedsYou(lines: readonly string[]): boolean {
  return [AS_NEEDS_YOU_SAYS, ENDED_BEFORE].some((why) => lines.includes(`because: ${why}`));
}

function linesAfterDone(now: Now, because: string, next: string): string[] {
  return [
    '',
    `now: ${nowInWords(now)}`,
    `because: ${oneLine(cutTo(LONGEST_JSON, because))}`,
    `next: ${oneLine(cutTo(LONGEST_JSON, next))}`,
  ];
}

function eventLine(event: CardEvent): string {
  if (event.kind === 'base-merged' && event.intoRound !== undefined) {
    const { from, to } = event.intoRound;
    return `${MERGED_INTO_ROUND}, ${range(from, to)}`;
  }
  if (isWithoutFacts(event)) return LINES_WITHOUT_FACTS[event.kind];
  switch (event.kind) {
    case 'round':
      return endedRound(event, outcomeOf(event.handoff));
    case 'answered':
      return endedRound(event, 'answered');
    case 'gate-in-doubt':
      return endedRound(event, 'gates in doubt');
    case 'asked': {
      const { handoff, soFar, endCommit } = event;
      const asked = `asked ${askedParty(handoff.to)}`;
      return `${aboutText(handoff)}: ${asked}, ${range(soFar.startCommit, endCommit)}, ${sessionsSoFar(soFar)}`;
    }
    case 'user-answered':
      return `you: answered in comment ${event.comments.join(' ')}`;
    case 'commented':
      return `you: commented on the pull request, ${event.comments.map(({ id }) => id).join(' ')}`;
    case 'piece-moved':
      return movedPiece(event);
    case 'others-committed':
      return `others: committed ${range(event.from, event.to)}`;
    default:
      return `temper: ${ownEventInWords(event)}`;
  }
}

function ownEventInWords(event: OwnEvent): string {
  switch (event.kind) {
    case 'built-as':
      return `builds it as ${event.docsOnly ? DOCS_ONLY_IN_WORDS : BUILT_AS_IN_WORDS[event.type]}`;
    case 'stopped':
      return stopInWords(event.soFar);
    case 'memory-full':
      return fullMemory(event);
    case 'split-made':
      return `split into ${event.tickets.join(' ')}`;
    case 'piece-dropped':
      return droppedPiece(event);
    case 'place-unclear':
      return `could not tell where the card was: ${JSON.stringify(textThatFits(event.what, LONGEST_JSON))}`;
    case 'landing-failed':
      return landingFailure(event.failure);
  }
}

function isWithoutFacts(event: CardEvent): event is EventWithoutFacts {
  return event.kind in LINES_WITHOUT_FACTS;
}

function endedRound({ handoff, startCommit, endCommit }: AcceptedRound, outcome: string): string {
  return `${aboutText(handoff)}: ${outcome}, ${range(startCommit, endCommit)}, session ${handoff.sessionId}`;
}

function outcomeOf(handoff: DoneHandoff): string {
  const blocking = blockingIn(handoff.findings);
  if (blocking.length > 0) return `blocking ${blocking.map(({ id }) => id).join(' ')}`;
  return isFailing(handoff) ? 'failed' : 'passed';
}

function askedParty(party: Party): string {
  return party === 'user' ? 'you' : `the ${party}`;
}

function stopInWords(soFar: RoundSoFar | null): string {
  return soFar === null ? 'stopped' : `stopped a round, ${roundSoFar(soFar)}`;
}

function fullMemory({ worker, soFar, tip, tokens, next }: MemoryFull): string {
  const size = `at ${tokens ?? 'unknown'} tokens`;
  const commits = range(soFar.startCommit, tip);
  return `memory full, ${aboutText(worker)}, ${size}, ${commits}, ${sessionsSoFar(soFar)}, then ${next}`;
}

function movedPiece({ ticket, to, wasBeingPlanned }: PieceMoved): string {
  const [did, where] = MOVE_IN_WORDS[to];
  return `you: ${did} ${ticket} ${where}${wasBeingPlanned ? WHILE_PLANNED : ''}`;
}

function droppedPiece({ ticket, tasks, undone }: PieceDropped): string {
  const which = tasks.length === 0 ? 'no task' : `task ${tasks.join(' ')}`;
  return `dropped ${which} of ${ticket}${undone === null ? '' : `, ${range(undone.from, undone.to)}`}`;
}

function landingFailure(failure: LandingFailure): string {
  switch (failure.reason) {
    case 'land-failed':
      return `landing failed: ${JSON.stringify(textThatFits(failure.detail, LONGEST_JSON))}`;
    case 'ci-failed':
      return `CI failed on ${short(failure.commit)}: ${listThatFits(failure.checks)}`;
    case 'conflict':
      return `conflict in ${listThatFits(failure.files)}`;
  }
}

function nowInWords(now: Now): string {
  switch (now.kind) {
    case 'role':
      return `${aboutText(now.worker)}, at work ${roundSoFar(now.soFar)}`;
    case 'temper':
      return BETWEEN_STEPS;
    case 'stopped':
      return `stopped at ${now.tip === null ? 'unknown' : short(now.tip)}, waits for ${waitsFor(now.answersBefore)}`;
    case 'done':
      return `done at ${short(now.tip)}, handed to landing`;
  }
}

function waitsFor(answersBefore: readonly string[] | null): string {
  return answersBefore === null ? 'Ready' : `your answer, older answers ${idsOrNone(answersBefore)}`;
}

function roundSoFar(soFar: RoundSoFar): string {
  return `since ${short(soFar.startCommit)}, ${sessionsSoFar(soFar)}`;
}

function sessionsSoFar({ model, sessions, failedTries }: RoundSoFar): string {
  const failed = failedTries.length === 0 ? '' : `, failed ${triesThatFit(failedTries)}`;
  return `on ${model}, sessions ${idsOrNone(sessions)}${failed}`;
}

function triesThatFit(tries: readonly PlacedTry[]): string {
  const room = Math.floor(LONGEST_JSON / tries.length);
  return JSON.stringify(
    tries.map(({ sessionId, how, why, answersBefore }) => [sessionId, how, textThatFits(why, room), answersBefore]),
  );
}

function listThatFits(items: readonly string[]): string {
  const kept: string[] = [];
  let room = LONGEST_JSON;
  for (const item of items) {
    const cut = textThatFits(item, LONGEST_ITEM);
    room -= JSON.stringify(cut).length + 1;
    if (room < 0) return JSON.stringify([...kept, `… and ${items.length - kept.length} more`]);
    kept.push(cut);
  }
  return JSON.stringify(kept);
}

// The length in JSON is known only afterwards: it writes some characters as six.
function textThatFits(text: string, longestInJson: number): string {
  let fitting = text;
  let room = longestInJson;
  while (JSON.stringify(fitting).length > longestInJson) {
    room = Math.floor(room * 0.9);
    fitting = cutTo(room, text);
  }
  return fitting;
}

function range(from: string, to: string): string {
  return `${short(from)}..${short(to)}`;
}

function short(commit: string): string {
  return commit.slice(0, COMMIT_LENGTH);
}

function idsOrNone(ids: readonly string[]): string {
  return ids.length === 0 ? 'none' : ids.join(' ');
}
