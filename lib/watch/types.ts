import type { Board, Card } from '../board.ts';
import type { GitHost } from '../githost/github.ts';
import type { Client } from '../kaneo.ts';
import type { KeyManager, KeyRecord } from '../keys.ts';
import type { readBotLogin } from '../keyfile.ts';
import type { landCard } from '../land.ts';
import type { statePaths } from '../paths.ts';
import type { PrRecord } from '../prs.ts';
import type { Usage, Versions } from '../relay.ts';
import type { RightsResult } from '../rights.ts';
import type { Session } from '../session.ts';
import type { timeAndCostTable } from '../time-cost.ts';
import type { upkeepPr } from '../upkeep.ts';
import type { WatchList } from '../watch-list.ts';

export type Limits = {
  stallMs: number | null;
  fixRounds: number;
  killGraceMs: number;
  endGraceMs: number;
  backoffMs: number;
  backoffMaxMs: number;
  tickMs: number;
  cardCostLimitUsd: number | null;
  refusalWaitMs: number;
  uploadLimitBytes: number;
  stopMs: number;
  treeLimitBytes: number;
  quietMs: number;
};
export type CurrentCard = { ticket: string; phase: string; startedAt: string };

export type WatchOptions = {
  hostFor?: (repo: string) => GitHost;
  pluginDir?: string;
  // The version of the code that runs, null when it couldn't be read; left out, it is read from pluginDir.
  version?: string | null;
  claude?: string;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  home?: string;
  limits?: Partial<Limits>;
  pollMs?: () => number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  land?: typeof landCard;
  upkeep?: typeof upkeepPr;
  platform?: string;
  npm?: string;
  fetch?: typeof globalThis.fetch;
  perMinute?: number;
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
  land: typeof landCard;
  upkeep: typeof upkeepPr;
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
  dirty?: boolean;
  refused?: boolean;
};

export type Memo = {
  waiting: Map<string, string>;
  idle: boolean;
  untyped: Set<string>;
  noted: Set<string>;
  lastBoard: string | undefined;
  safetyNet: string | null;
  safetyNetProblem: string | null;
  current: CurrentCard | null;
  session: Session | null;
  ctxs: Ctx[] | null;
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
  fixRounds: number;
  startedAt: string;
  elapsedMs: number;
  tokens: { input: number; output: number };
  costUsd?: number;
  blocked?: boolean;
  sessions: string[];
};
export type BoardState = {
  blockedByRule?: string[];
  handledComments?: string[];
  doneCards?: string[];
  scanCursor?: number;
};

export type CardRun = {
  started: number | null;
  lastProgress: number | null;
  lastLine: string | null;
  usage: Usage | null;
  lastLineAt: number | null;
  quietPostedAt: number | null;
  versions: Versions | null;
  result: { exitOk: boolean } | null;
  endedAt: number | null;
  endStopped: boolean;
  over: string | null;
  sessionId: string;
  keys: KeyRecord[] | null;
  startHead: string | null;
  verdictLine: string | null;
};
export type Moves = { over: string | null; checkResult(): Promise<string | null>; read(): Promise<boolean> };
export type Job = { card: Card; session: Session; run: CardRun; moves: Moves };

export type StatusFile = {
  updatedAt: string;
  version: string | null;
  current: CurrentCard | null;
  queue: string[];
  prs: { ticket: string | null; url: string; phase: PrRecord['phase'] }[];
  blocked: string[];
  paused: string[];
  watcherPaused: { since: string; idle: true } | null;
  kaneoRequestsLastMinute: number;
  actingAs: { name: string; email: string } | null;
  // `passes`: the watcher asks Kaneo again by itself, so nobody has to do anything.
  // `fix` is null when there is none to give, and not there when the bot's rights are the reason.
  skipped: { name: string; reason: string; passes?: boolean; fix?: string | null }[];
};

export type KaneoUntil = { fetch: typeof globalThis.fetch; sleep: (ms: number) => Promise<void> };
