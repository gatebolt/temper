import type { PlanTask } from '../plan.ts';
import type { SplitPiece } from '../split.ts';
import type {
  About,
  CardType,
  DoneHandoff,
  Handoff,
  Model,
  Note,
  Party,
  Refusal,
  Restart,
  ReviewRange,
  Role,
  TaskRef,
} from '../types.ts';

export type SessionPlan = {
  role: Role;
  task: TaskRef;
  round: number;
  model: Model;
  reason: string;
  note: Note | null;
  restarts: readonly Restart[];
  reviewRange: ReviewRange | null;
  changeRequests?: readonly ChangeRequest[];
};
export type ChangeRequest = { id: string; text: string };
export type Session = SessionPlan & { sessionId: string };
export type AnswerRestart = Extract<Restart, { reason: 'answer' }>;
export type FaultRestart = Extract<Restart, { reason: 'fault-found' }>;
export type UnreadAnswer = Pick<AnswerRestart, 'from' | 'questions' | 'answer'>;
export type Waiting = {
  session: SessionPlan;
  because: string;
  // Null for a session that has not started yet, so there is nothing to tell it.
  restartAs: Exclude<Restart['reason'], 'answer' | 'fault-found'> | null;
  // Once these are answered, the answer is all it is told, unless it has saved work.
  openQuestions: readonly string[];
  savedCommit: string | null;
};
export type Blocked = {
  from: Party;
  about: About | null;
  why: string[];
  // Lines for the user alone, since the note of the session that gets the answer has them too.
  openResults?: readonly string[];
  options: string[];
  recommended: number;
};
export type CardFacts = {
  type: CardType;
  labels: readonly string[];
  criteria: readonly string[];
  base: string;
  headCommit: string;
  handoffs: readonly DoneHandoff[];
  plan: readonly PlanTask[] | null;
  qaFile: 'present' | 'missing' | { comesFrom: string };
  dependsOnBlocked: boolean;
  isSplitPiece: boolean;
  // The session that just ended is already counted.
  costUsd: number;
  costLimitUsd: number | null;
  freshSessionId: string;
};
export type LoopKey = `review:${TaskRef}` | 'docs' | 'qa' | 'check' | `fault:${TaskRef}` | 'landing';
export type Counters = {
  running: Session | null;
  looking: Session | null;
  waiting: readonly Waiting[];
  // What the last Blocked note told the user, with the options an answer may name.
  askedUser: readonly string[];
  unreadAnswers: readonly UnreadAnswer[];
  // Had by a role whose step gave way to a fix, for when that step comes again.
  answersForLater: readonly AnswerRestart[];
  lastAnswerAt: string | null;
  // A session stopped for being stuck has failed a try; one stopped for the user has not.
  stopping: { because: string; isStuck: boolean } | null;
  // The user has to act before anything starts.
  onHold: boolean;
  // Told one by one once the card is no longer on hold.
  owedToUser: readonly Blocked[];
  // The causes of the failed tries in a row of the session at work.
  failures: readonly string[];
  looksWithoutProgress: number;
  lastLook: string | null;
  questions: { card: number; tasks: Record<string, number> };
  // Set once an Investigator has started; its cause is null until it reports.
  investigated: { cause: string | null } | null;
  faults: number;
  landingFailures: number;
  // Handoffs before this index predate the user's last answer.
  freshFrom: number;
  decidedLoops: readonly LoopKey[];
  // What someone senior or the user was last asked to decide.
  lastRaised: { loop: LoopKey; questions: readonly string[] } | null;
  // Kept after the user's answer too, until a clean result ends the loop.
  loopDecisions: readonly { loop: LoopKey; answer: UnreadAnswer }[];
  // Work with no clean review yet, the first to start first.
  taskStarts: readonly { task: TaskRef; commit: string }[];
  // Their session has started; one that is dropped before it finished opens them again.
  handledChangeRequests: readonly string[];
  limitSaid: boolean;
  // The session whose split was refused: it stays refused, however the card changes.
  refusedSplit: string | null;
  split: boolean;
  closed: boolean;
};
export const NEW_CARD: Counters = {
  running: null,
  looking: null,
  waiting: [],
  askedUser: [],
  unreadAnswers: [],
  answersForLater: [],
  lastAnswerAt: null,
  stopping: null,
  onHold: false,
  owedToUser: [],
  failures: [],
  looksWithoutProgress: 0,
  lastLook: null,
  questions: { card: 0, tasks: {} },
  investigated: null,
  faults: 0,
  landingFailures: 0,
  freshFrom: 0,
  decidedLoops: [],
  lastRaised: null,
  loopDecisions: [],
  taskStarts: [],
  handledChangeRequests: [],
  limitSaid: false,
  refusedSplit: null,
  split: false,
  closed: false,
};
export type SessionEnd =
  | { kind: 'finished' }
  | { kind: 'died'; error: string }
  | { kind: 'stopped' }
  | { kind: 'usage-limit'; resetsAt: number | null }
  | { kind: 'outage' }
  | { kind: 'no-access'; error: string };
export type Event =
  | { kind: 'claimed' }
  | { kind: 'moved-to-ready' }
  | { kind: 'answered'; answer: string; createdAt: string }
  | { kind: 'parked' }
  | { kind: 'closed' }
  | {
      kind: 'session-ended';
      sessionId: string;
      end: SessionEnd;
      result: Handoff | Refusal | null;
      savedCommit: string | null;
      costUsd: number;
    }
  | { kind: 'quiet'; minutes: number; runningNow: string | null; log: string }
  | { kind: 'base-merged' }
  | { kind: 'conflict'; files: [string, ...string[]] }
  | { kind: 'land-failed'; detail: string }
  | { kind: 'ci-failed'; log: string }
  | { kind: 'changes-requested'; requests: [ChangeRequest, ...ChangeRequest[]] };
export type Action =
  | { kind: 'start'; session: Session }
  | { kind: 'stop'; sessionId: string }
  | { kind: 'merge-base' }
  | { kind: 'ready-to-land'; reviewRecord: string }
  | { kind: 'split'; pieces: readonly SplitPiece[]; reviewFrom: string; changeRequests: readonly ChangeRequest[] }
  | { kind: 'block'; text: string }
  | { kind: 'done' }
  | { kind: 'comment'; text: string }
  | { kind: 'label' | 'unlabel'; name: string }
  | { kind: 'pause'; until: number | null; reason: string }
  | { kind: 'wait'; reason: string };
export type ActionOf<K extends Action['kind']> = Extract<Action, { kind: K }>;
export type Decision = { actions: readonly [Action, ...Action[]]; counters: Counters };
export type TeamSettings = { questionsPerTask: number; questionsPerCard: number; quietMinutes: number };
export type EventOf<K extends Event['kind']> = Extract<Event, { kind: K }>;
export type LandingFailure = EventOf<'conflict' | 'land-failed' | 'ci-failed'>;
export type EventSituation<E extends Event> = {
  facts: CardFacts;
  counters: Counters;
  event: E;
  settings: TeamSettings;
};
