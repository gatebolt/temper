import type { Board, Card } from '../board.ts';
import type { GitHost } from '../githost/github.ts';
import type { Client } from '../kaneo.ts';
import type { KeyManager } from '../keys.ts';
import type { readBotLogin } from '../keyfile.ts';
import type { statePaths } from '../paths.ts';
import type { PrRecord } from '../prs.ts';
import type { RightsResult } from '../rights.ts';
import type { StoppedCard } from '../team/card-types.ts';
import type { WayOn } from '../team/core/decisions/ways-on.ts';
import type { PrReply } from '../team/core/pull-request/reply-mark.ts';
import type { PrComment } from '../team/core/types.ts';
import type { FinishedCard } from '../team/finished-cards.ts';
import type { timeAndCostTable } from '../time-cost.ts';
import type { WatchList } from '../watch-list.ts';
import type { Stage } from './comment-replies.ts';
import type { Failure } from './lasting-failure.ts';
import type { CannotGoOn, KeptApart } from './project-upkeep.ts';
import type { WatchSettings } from './settings.ts';
import type { StopSteps } from './stop-steps.ts';

export type Limits = {
  quietMs: number;
  contextTokens: number;
  killGraceMs: number;
  backoffMs: number;
  backoffMaxMs: number;
  cardCostLimitUsd: number | null;
  refusalWaitMs: number;
  uploadLimitBytes: number;
  stopMs: number;
  treeLimitBytes: number;
};
export type CurrentCard = {
  ticket: string;
  phase: string;
  startedAt: string;
  // In a sentence, as in "the Engineer is on task 2". Not there while a pull request is opened.
  doing?: string;
};

export type Options = {
  watch: WatchList;
  // Null until the watcher has signed in as the bot.
  client: Client | null;
  keys: KeyManager | null;
  fetch: typeof globalThis.fetch;
  perMinute?: number;
  pluginDir: string;
  env: NodeJS.ProcessEnv;
  home: string;
  pollMs: () => number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  hostFor: (repo: string) => GitHost;
  signal?: AbortSignal;
  npm?: string;
  limits: Limits;
  paths: ReturnType<typeof statePaths>;
  kaneo: { url: string };
  // Every secret known by now, to be asked for anew at each use: the GitHub token can be rotated at any time.
  secrets: () => string[];
  post: (line: string) => void;
};
export type CycleOptions = Options & {
  claude: string;
  noteOnce: (line: string) => void;
  client: Client;
  keys: KeyManager;
};

export type Ctx = {
  projectId: string;
  workspaceId: string;
  name: string;
  board: Board;
  host: GitHost;
  clone: string;
  main: string;
  cards: Card[];
  // Each belongs to the parent that temper split, and is never in `cards`.
  subTickets: Card[];
  dirty?: boolean;
  refused?: boolean;
};

export type CardBuild = {
  readonly card: Card;
  readonly claimedOn: Ctx;
  backUp(): Promise<void>;
  tick(ctx: Ctx): Promise<'working' | 'moved-on' | 'finished'>;
  // Puts those of a split card in the columns of their pieces.
  moveSubTickets(ctx: Ctx): Promise<void>;
  // `why`: the error that ends the watcher, if one does.
  stop(ctx: Ctx, why: string | null, steps: StopSteps): Promise<void>;
  // Stops like `stop`, for a card that goes elsewhere: it is not Blocked.
  letGo(ctx: Ctx, why: string): Promise<void>;
  // Whether a role or an install, or anything one of them started, is still there.
  isRunning(): boolean;
  isFinished(): boolean;
  // Whether the card is finished and nothing that it started is left.
  isOver(): boolean;
  hasWorktree(): boolean;
  // Of the closing, in this stop or in a poll before it.
  hasToldProgress(): boolean;
  hasTriedToBlock(): boolean;
  // The column that temper last knew the card in, unless that is In Progress.
  lastSeenOutsideInProgress(): string | null;
  current(): Required<CurrentCard>;
  waitsFor(): StatusFile['waitsFor'];
};

export type Memo = {
  waiting: Map<string, string>;
  idle: boolean;
  noted: Set<string>;
  lastBoard: string | undefined;
  safetyNet: string | null;
  safetyNetProblem: string | null;
  current: CurrentCard | null;
  build: CardBuild | null;
  // By card id.
  finishedCards: Map<string, FinishedCard>;
  stoppedCards: Map<string, StoppedCard>;
  // By card id, oldest first: what is still to be said on its pull request.
  prReplies: Map<string, PrReply[]>;
  // By card id: comments that temper took, and the pull request doesn't say so yet.
  seenComments: Map<string, readonly PrComment[]>;
  // By card id: GitHub's `updated_at` when the comments on its pull request were last dealt with. `isReadAgain`: also
  // at the poll after that, as a comment can come within the same second as a read.
  conversationsRead: Map<string, { updatedAt: string; isReadAgain: boolean }>;
  // By card id of a ticket made of comments: how far it was when the pull request was last told of it.
  commentTickets: Map<string, Stage>;
  // The ids of such tickets that Kaneo has whole, wherever the user puts them, so that Kaneo is asked once.
  wholeCommentTickets: Set<string>;
  // By card id: the column where a card without a record of its pull request was last looked at. Null once the pull
  // request has ended: what the user then does with the card is a new start.
  lookedForPullRequest: Map<string, string | null>;
  // By card id: that look failed at this poll, so nothing else goes by what the card seems to be.
  notLookedAt: Set<string>;
  // By card id: STATUS says that temper goes on with the card, and it has not started yet.
  saidToGoOn: Set<string>;
  // The card that is Blocked as Claude's login or billing needs the user. Until it leaves Blocked, no role starts.
  claudeHold: { cardId: string; projectId: string; ticket: string; why: 'login' | 'billing' } | null;
  // By card id: what its STATUS says it waits for, the user's pause, the ticket of a hold, or what temper
  // said before it started. It can outlast each.
  toldToWait: Map<string, string>;
  // By card id: the mistakes in a project's tree that are to be asked about on that card, as JSON, and since when temper
  // has seen them.
  treeMistakes: Map<string, { mistakes: string; since: number; isAsked: boolean }>;
  // By card id of an Initiative: the failure of its last looks, which keeps it from its pull request into main.
  projectFailures: Map<string, Failure>;
  // By card id of a QA card: how long temper has failed to end its run, which holds up the cards that it waits for.
  unsettledRuns: Map<string, Failure>;
  // By card id of an Initiative: why main does not go into its branch, as long as the two commits stay the same.
  mainNotIn: Map<string, { commits: string; why: CannotGoOn | KeptApart }>;
  // The ids of blockers that were deleted or archived, so that Kaneo is asked once.
  goneBlockers: Set<string>;
  claudeMissingSince: number | null;
  // By project id: which Blocked card that temper does not hold is read next.
  blockedCursor: Map<string, number>;
  // Sub-tickets of finished pieces that do not follow their parent to Backlog or Done, so that Kaneo is asked once.
  putThereByUser: Set<string>;
  // By card id: sub-tickets that the user took out, so that Kaneo is asked once. `followParents` forgets one that it
  // moves.
  takenOutByUser: Set<string>;
  settings: WatchSettings | null;
  ctxs: Ctx[] | null;
  // The card being built was looked at beside a landing, so it can be elsewhere than the cards in `ctxs` say.
  isListingOld: boolean;
  // This watcher has looked at each board, and dealt with the cards that were cut off before it started.
  isEachBoardLookedAt: boolean;
  timeEntries: Parameters<typeof timeAndCostTable>[2];
  version: string | null;
  watcherPaused: StatusFile['watcherPaused'];
  secrets: string[];
  login: ReturnType<typeof readBotLogin> | null;
  keys: KeyManager | null;
  started: boolean;
  rights: Map<string, { result: RightsResult; at: number }>;
  skipped: Map<string, StatusFile['skipped'][number]>;
  githubStamp: string | null;
  kaneoUntil: KaneoUntil;
};

export type CardState = {
  startedAt: string;
  tokens: { input: number; output: number };
  costUsd?: number;
  blocked?: boolean;
  sessions: string[];
};
export type BoardState = {
  // The ids of the cards that temper Blocked for a mistake in a project's tree.
  blockedByRule?: string[];
  handledComments?: string[];
  doneCards?: string[];
  scanCursor?: number;
  // By card id: what brings on each card that temper Blocked.
  waysOn?: Record<string, WayOn>;
};

export type StatusFile = {
  updatedAt: string;
  version: string | null;
  current: CurrentCard | null;
  queue: string[];
  prs: { ticket: string | null; url: string; phase: PrRecord['phase'] }[];
  blocked: string[];
  // The Blocked cards that the user has to bring on. `needs` is null for a card that temper has no word of. The whole is
  // null until this watcher has looked at each board.
  waitsForUser: { ticket: string; needs: WayOn | null }[] | null;
  paused: string[];
  watcherPaused: { since: string; idle: true } | null;
  kaneoRequestsLastMinute: number;
  actingAs: { name: string; email: string } | null;
  // What keeps temper from using Claude now. `until` is null when it waits for the user.
  waitsFor: {
    // `-at-look`: only a look at a quiet role waits, and the role itself does not.
    what: 'limit' | 'outage' | 'limit-at-look' | 'outage-at-look' | 'login' | 'billing' | 'claude-missing';
    until: string | null;
    ticket: string | null;
  } | null;
  // `passes`: the watcher asks Kaneo again by itself, so nobody has to do anything.
  // `fix` is null when there is none to give, and not there when the bot's rights are the reason.
  skipped: { name: string; reason: string; passes?: boolean; fix?: string | null }[];
};

export type KaneoUntil = { fetch: typeof globalThis.fetch; sleep: (ms: number) => Promise<void> };
