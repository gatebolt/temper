import type {
  BuiltAsEvent,
  CardEvent,
  LandingFailure,
  MemoryFull,
  PieceMoved,
  PlacedTry,
  RoundSoFar,
} from '../decisions/history.ts';
import { SESSION_ID } from '../line-format.ts';
import { MODELS } from '../plan.ts';
import { ROLES, type FailedHow, type HandoffName, type Model, type Refusal, type Role } from '../types.ts';
import {
  BETWEEN_STEPS,
  BUILT_AS_IN_WORDS,
  COMMIT_LENGTH,
  DOCS_ONLY_IN_WORDS,
  LINES_WITHOUT_FACTS,
  MERGED_INTO_ROUND,
  MOVE_IN_WORDS,
  WHILE_PLANNED,
  type EventWithoutFacts,
  type Now,
} from './progress.ts';

type RecordedFailure =
  // the CI log is not on the card
  Exclude<LandingFailure, { reason: 'ci-failed' }> | Omit<Extract<LandingFailure, { reason: 'ci-failed' }>, 'log'>;
// An event without what stands elsewhere.
export type Recorded =
  | { kind: 'round' | 'answered' | 'gate-in-doubt'; name: HandoffName; startCommit: string; endCommit: string }
  | { kind: 'asked'; name: HandoffName; soFar: RoundSoFar; endCommit: string } // its session is the last in soFar
  | { kind: 'user-answered'; comments: readonly string[] } // ids on the card
  | { kind: 'commented'; comments: readonly string[] } // ids on the pull request
  | { kind: 'landing-failed'; failure: RecordedFailure }
  | Extract<
      CardEvent,
      {
        kind:
          | EventWithoutFacts['kind']
          | 'built-as'
          | 'stopped'
          | 'memory-full'
          | 'split-made'
          | 'piece-moved'
          | 'piece-dropped'
          | 'others-committed'
          | 'place-unclear';
      }
    >;
export type RecordedPlace = { ticket: string; branch: string; events: Recorded[]; now: Now };

type Found = { card?: string; branch?: string; done?: Recorded[]; now?: Now };
// A group that is not in the line is undefined, as in RegExpExecArray.
type Groups = Record<string, string>;
type Reader<T> = [pattern: RegExp, read: (groups: Groups) => T | null];

const KEYS = ['card', 'branch', 'done', 'now'] as const;
const KEYS_FOR_PEOPLE = ['because:', 'next:'];
const KINDS_WITHOUT_FACTS = Object.keys(LINES_WITHOUT_FACTS) as EventWithoutFacts['kind'][];
const BUILT_TYPES = Object.keys(BUILT_AS_IN_WORDS) as BuiltAsEvent['type'][];
const MOVES = Object.keys(MOVE_IN_WORDS) as PieceMoved['to'][];
const FAILED_HOWS: readonly FailedHow[] = ['refused', 'crashed', 'stuck', 'not-started'];
const MODEL_REASON = 'it goes on with the model it had';
const COMMIT = `[\\da-f]{${COMMIT_LENGTH}}`;
const IDS = '[^\\s,]+(?: [^\\s,]+)*';
const WORKER = `(?<role>${ROLES.join('|')}), (?:the whole card|task (?<task>[1-9]\\d*)), round (?<round>[1-9]\\d*)`;
const RANGE = `(?<from>${COMMIT})\\.\\.(?<to>${COMMIT})`;
const SESSIONS =
  `on (?<model>${MODELS.join('|')}), sessions (?<sessions>none|${SESSION_ID}(?: ${SESSION_ID})*)` +
  '(?:, failed (?<failed>.+))?';
const ROUND_SO_FAR = `since (?<from>${COMMIT}), ${SESSIONS}`;
const ONE_SESSION = whole(SESSION_ID);
const OUTCOME = '(?<outcome>passed|failed|blocking(?: [A-Z]\\d+)+|answered|gates in doubt)';

const EVENTS: readonly Reader<Recorded>[] = [
  [whole(`${WORKER}: ${OUTCOME}, ${RANGE}, session (?<session>${SESSION_ID})`), endedRound],
  [whole(`${WORKER}: asked (?:you|the (?:${ROLES.join('|')})), ${RANGE}, ${SESSIONS}`), question],
  [
    whole(`you: answered in comment (?<ids>${IDS})`),
    ({ ids }) => ({ kind: 'user-answered', comments: ids.split(' ') }),
  ],
  [
    whole(`you: commented on the pull request, (?<ids>${IDS})`),
    ({ ids }) => ({ kind: 'commented', comments: ids.split(' ') }),
  ],
  [whole(`${MERGED_INTO_ROUND}, ${RANGE}`), ({ from, to }) => ({ kind: 'base-merged', intoRound: { from, to } })],
  [whole(`others: committed ${RANGE}`), ({ from, to }) => ({ kind: 'others-committed', from, to })],
  [whole('temper: builds it as (?<what>.+)'), ({ what }) => builtAsRead(what)],
  [whole(`temper: stopped(?: a round, ${ROUND_SO_FAR})?`), stopped],
  [
    whole(
      `temper: memory full, ${WORKER}, at (?<tokens>\\d+|unknown) tokens, ${RANGE}, ${SESSIONS}, then (?<next>split|fresh)`,
    ),
    memoryFull,
  ],
  [whole(`temper: split into (?<ids>${IDS})`), ({ ids }) => ({ kind: 'split-made', tickets: ids.split(' ') })],
  ...MOVES.map(pieceMoved),
  [
    whole(`temper: dropped (?:no task|task (?<tasks>\\d+(?: \\d+)*)) of (?<ticket>[^\\s,]+)(?:, ${RANGE})?`),
    pieceDropped,
  ],
  [whole('temper: could not tell where the card was: (?<json>.+)'), ({ json }) => placeUnclear(textIn(json))],
  [whole('temper: landing failed: (?<json>.+)'), ({ json }) => landingFailed(textIn(json))],
  [
    whole(`temper: CI failed on (?<commit>${COMMIT}): (?<json>.+)`),
    ({ commit, json }) => ciFailed(commit, textsIn(json)),
  ],
  [whole('temper: conflict in (?<json>.+)'), ({ json }) => conflict(textsIn(json))],
];
const NOWS: readonly Reader<Now>[] = [
  [whole(`${WORKER}, at work ${ROUND_SO_FAR}`), atWork],
  [
    whole(`stopped at (?<tip>${COMMIT}|unknown), waits for (?:Ready|your answer, older answers (?<ids>${IDS}))`),
    stoppedNow,
  ],
  [whole(`done at (?<tip>${COMMIT}), handed to landing`), ({ tip }) => ({ kind: 'done', tip })],
];

// It takes exactly the lines that `progressLines` writes.
export function readProgress(lines: readonly string[]): RecordedPlace | Refusal {
  const found: Found = {};
  for (const [index, line] of lines.entries()) {
    if (!isTaken(found, line)) return { refused: `PROGRESS, line ${index + 1}: ${line}` };
  }
  const { card, branch, done, now } = found;
  if (card === undefined || branch === undefined || done === undefined || now === undefined) {
    return { refused: `PROGRESS has no ${KEYS.find((key) => found[key] === undefined)}: line` };
  }
  return { ticket: card, branch, events: done, now };
}

function isTaken(found: Found, line: string): boolean {
  if (line.trim() === '' || KEYS_FOR_PEOPLE.some((key) => line.startsWith(key))) return true;
  if (line.startsWith('- ')) return isEventTaken(found, line.slice('- '.length));
  const key = KEYS.find((known) => line.startsWith(`${known}:`));
  if (key === undefined || found[key] !== undefined) return false;
  const value = line.slice(`${key}:`.length).trim();
  switch (key) {
    case 'card':
    case 'branch':
      found[key] = value;
      return value !== '';
    case 'done':
      found.done = [];
      return value === '';
    case 'now':
      found.now = nowIn(value) ?? undefined;
      return found.now !== undefined;
  }
}

function isEventTaken({ done, now }: Found, text: string): boolean {
  const event = eventIn(text);
  if (event === null || done === undefined || now !== undefined) return false;
  done.push(event);
  return true;
}

function eventIn(text: string): Recorded | null {
  const kind = KINDS_WITHOUT_FACTS.find((known) => LINES_WITHOUT_FACTS[known] === text);
  return kind === undefined ? firstRead(EVENTS, text) : { kind };
}

function nowIn(text: string): Now | null {
  return text === BETWEEN_STEPS ? { kind: 'temper' } : firstRead(NOWS, text);
}

function firstRead<T>(readers: readonly Reader<T>[], text: string): T | null {
  for (const [pattern, read] of readers) {
    const groups = pattern.exec(text)?.groups;
    if (groups !== undefined) return read(groups);
  }
  return null;
}

// With `s`, as JSON keeps some line separators as they are.
function whole(pattern: string): RegExp {
  return new RegExp(`^${pattern}$`, 's');
}

function endedRound(groups: Groups): Recorded {
  const { outcome, from, to, session } = groups;
  return { kind: kindOf(outcome), name: { ...workerIn(groups), sessionId: session }, startCommit: from, endCommit: to };
}

function kindOf(outcome: string): 'round' | 'answered' | 'gate-in-doubt' {
  if (outcome === 'answered') return 'answered';
  return outcome === 'gates in doubt' ? 'gate-in-doubt' : 'round';
}

function question(groups: Groups): Recorded | null {
  const soFar = soFarIn(groups);
  const sessionId = soFar?.sessions.at(-1);
  if (soFar === null || sessionId === undefined) return null;
  return { kind: 'asked', name: { ...workerIn(groups), sessionId }, soFar, endCommit: groups.to };
}

function builtAsRead(what: string): Recorded | null {
  if (what === DOCS_ONLY_IN_WORDS) return { kind: 'built-as', type: 'chore', docsOnly: true };
  const type = BUILT_TYPES.find((known) => BUILT_AS_IN_WORDS[known] === what);
  return type === undefined ? null : { kind: 'built-as', type, docsOnly: false };
}

function stopped(groups: Groups): Recorded | null {
  if (groups.from === undefined) return { kind: 'stopped', soFar: null };
  const soFar = soFarIn(groups);
  return soFar === null ? null : { kind: 'stopped', soFar };
}

function memoryFull(groups: Groups): Recorded | null {
  const { to, tokens, next } = groups;
  const soFar = soFarIn(groups);
  if (soFar === null) return null;
  return {
    kind: 'memory-full',
    worker: workerIn(groups),
    soFar,
    tip: to,
    tokens: tokens === 'unknown' ? null : Number(tokens),
    next: next as MemoryFull['next'],
  };
}

function pieceMoved(to: PieceMoved['to']): Reader<Recorded> {
  const [did, where] = MOVE_IN_WORDS[to];
  return [
    whole(`you: ${did} (?<ticket>[^\\s,]+) ${where}(?<planned>${WHILE_PLANNED})?`),
    ({ ticket, planned }) => ({ kind: 'piece-moved', ticket, to, wasBeingPlanned: planned !== undefined }),
  ];
}

function pieceDropped({ ticket, tasks, from, to }: Groups): Recorded {
  const undone = from === undefined ? null : { from, to };
  return { kind: 'piece-dropped', ticket, tasks: tasks === undefined ? [] : tasks.split(' ').map(Number), undone };
}

function placeUnclear(what: string | null): Recorded | null {
  return what === null ? null : { kind: 'place-unclear', what };
}

function landingFailed(detail: string | null): Recorded | null {
  return detail === null ? null : { kind: 'landing-failed', failure: { reason: 'land-failed', detail } };
}

function ciFailed(commit: string, checks: [string, ...string[]] | null): Recorded | null {
  return checks === null ? null : { kind: 'landing-failed', failure: { reason: 'ci-failed', commit, checks } };
}

function conflict(files: [string, ...string[]] | null): Recorded | null {
  return files === null ? null : { kind: 'landing-failed', failure: { reason: 'conflict', files } };
}

function atWork(groups: Groups): Now | null {
  const soFar = soFarIn(groups);
  return soFar === null ? null : { kind: 'role', worker: workerIn(groups), soFar };
}

function stoppedNow({ tip, ids }: Groups): Now {
  const answersBefore = ids === undefined ? null : idsIn(ids);
  return { kind: 'stopped', tip: tip === 'unknown' ? null : tip, answersBefore };
}

function workerIn({ role, task, round }: Groups): Pick<HandoffName, 'role' | 'task' | 'round'> {
  return { role: role as Role, task: task === undefined ? 'card' : Number(task), round: Number(round) };
}

function soFarIn({ from, model, sessions, failed }: Groups): RoundSoFar | null {
  const failedTries = failed === undefined ? [] : triesIn(failed);
  if (failedTries === null) return null;
  return {
    startCommit: from,
    sessions: idsIn(sessions),
    failedTries,
    model: model as Model,
    reason: MODEL_REASON,
  };
}

function idsIn(ids: string): string[] {
  return ids === 'none' ? [] : ids.split(' ');
}

function triesIn(json: string): PlacedTry[] | null {
  const value = parsed(json);
  if (!Array.isArray(value) || value.length === 0) return null;
  const tries = value.map(failedTryIn).filter((one) => one !== null);
  return tries.length === value.length ? tries : null;
}

function failedTryIn(value: unknown): PlacedTry | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const [sessionId, howInWords, why, answersBefore]: unknown[] = value;
  const how = FAILED_HOWS.find((known) => known === howInWords);
  if (how === undefined) return null;
  if (typeof sessionId !== 'string' || !ONE_SESSION.test(sessionId) || typeof why !== 'string') return null;
  if (typeof answersBefore !== 'number' || !Number.isInteger(answersBefore) || answersBefore < 0) return null;
  return { sessionId, how, why, answersBefore };
}

function textIn(json: string): string | null {
  const value = parsed(json);
  return typeof value === 'string' ? value : null;
}

function textsIn(json: string): [string, ...string[]] | null {
  const value = parsed(json);
  if (!Array.isArray(value)) return null;
  const texts = value.filter((one) => typeof one === 'string');
  const [first, ...rest] = texts;
  return first === undefined || texts.length < value.length ? null : [first, ...rest];
}

function parsed(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}
