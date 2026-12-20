// One card session at a time, across every linked board.
import { checkResult, sessionComment } from './session-comment.ts';
import type { Transcript, TreeText } from './session-comment.ts';
import {
  accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync,
  lstatSync, statSync, writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createBoard, isTemperComment, listSeen, movedTo, sameColumn, whoSaidGo, workspaceOwner,
} from './board.ts';
import type { Board, Card, Comment, LinkedBoard } from './board.ts';
import { appendEvent, redact } from './events.ts';
import { MirrorRefusal, githubHost } from './githost/github.ts';
import type { GitHost, Permission, PermissionCheck } from './githost/github.ts';
import { type AgentNode, type NowCall, clearTreeCache, drawTree, readTree } from './agent-tree.ts';
import { KaneoError } from './kaneo.ts';
import type { Client } from './kaneo.ts';
import { BotLoginError } from './kaneo-auth.ts';
import {
  CONTAINER_RUN_MS, DEFAULT_SANDBOX_LIMITS, containerName, prepare, remove, removeLeftovers,
} from './card-container.ts';
import type { SandboxLimits } from './card-container.ts';
import { cardHookEnv, writeCardHooks } from './card-hooks.ts';
import { keyManager } from './keys.ts';
import type { KeyManager, KeyRecord } from './keys.ts';
import { KeyFileError, botFilePath, keyFilePath, readBotLogin, readKaneoKey } from './keyfile.ts';
import { type LandResult, landCard, openProjectPr } from './land.ts';
import { releaseLock, takeLock } from './loop-lock.ts';
import { cloneDir, mirrorDir, hooksDir, mirrorsDir, statePaths, trashDir, wrapperDir } from './paths.ts';
import { PLATFORM_REFUSAL } from './preflight.cjs';
import { prStore } from './prs.ts';
import { appendSession } from './session-log.ts';
import type { PrRecord, PrStore } from './prs.ts';
import { parseStreamLine } from './relay.ts';
import type { Usage, Versions } from './relay.ts';
import { BOT_RIGHTS, checkRights } from './rights.ts';
import type { RightsResult } from './rights.ts';
import {
  cloneProblem, distrustedConfig, globalGitConfig, runGit, runGitAsync, safeGit, ticketBranches, withoutSecrets,
  worktreesDirProblem,
} from './safe-git.ts';
import { ensureSafetyNet, writeSafetyNetConfig } from './safety-net.ts';
import { writeSessionSettings } from './settings.ts';
import { nodeCommand, shellWord } from './shell-words.ts';
import { clearScratch } from './scratch.ts';
import { composeProjectFor, removeComposeProject } from './docker-cleanup.ts';
import { SANDBOX_TYPES_TEXT, checksFor, isSandboxType, runProgram, unhandled } from './sandbox.ts';
import type { SandboxType } from './sandbox.ts';
import { reapLeftover, startSession } from './session.ts';
import type { Session } from './session.ts';
import { KILL_GRACE_MS } from './reap.ts';
import { landingEntry, sessionEntry, timeAndCostTable, withTimeAndCost } from './time-cost.ts';
import { upkeepPr } from './upkeep.ts';
import { UPLOAD_LIMIT, findTranscript, keepTranscript, transcriptUsage, uploadParts } from './transcripts.ts';
import { readVersion, versionText } from './version.ts';
import { readPause } from './vm/pause.ts';
import { parseWatchList, resolveWatchList } from './watch-list.ts';
import type { WatchList } from './watch-list.ts';
import {
  COLUMN, LABEL, buildQueue, epicRollUp, firstStarted, hasEnded, isTicket, pickAcross, projectBlockMove, topOf,
  treeOf, wrapUpDue,
} from './workflow.ts';

type Limits = {
  stallMs: number | null; fixRounds: number; killGraceMs: number; endGraceMs: number; backoffMs: number;
  backoffMaxMs: number; tickMs: number; cardCostLimitUsd: number | null;
  refusalWaitMs: number; uploadLimitBytes: number; stopMs: number; treeLimitBytes: number; quietMs: number;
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
  // Left out, watch.json says.
  sandbox?: SandboxType;
};

type Options = {
  sandbox: SandboxType;
  sandboxLimits: SandboxLimits;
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
type CycleOptions = Options & {
  claude: string; noteOnce: (line: string) => void; client: Client; keys: KeyManager;
};

type Ctx = {
  projectId: string; workspaceId: string; name: string; board: Board; host: GitHost; clone: string; main: string;
  cards: Card[]; dirty?: boolean; refused?: boolean;
};
type Skipped = { reason: string; passes: boolean; fix?: string | null; permissions?: true; missing?: Permission[] };
type KnownPermissions = { check: PermissionCheck; at: number };
type Cloned = { host: GitHost; clone: string; main: string };
type Opened = { problem: string; passes?: boolean; fix?: string } | (Cloned & { problem?: undefined });

type Memo = {
  waiting: Map<string, string>; idle: boolean; untyped: Set<string>; noted: Set<string>;
  lastBoard: string | undefined; safetyNet: string | null; safetyNetProblem: string | null;
  current: CurrentCard | null; session: Session | null; ctxs: Ctx[] | null; timeEntries: Parameters<typeof timeAndCostTable>[2];
  version: string | null; watcherPaused: StatusFile['watcherPaused'];
  secrets: string[]; login: ReturnType<typeof readBotLogin> | null; keys: KeyManager | null; started: boolean;
  rights: Map<string, { result: RightsResult; at: number }>; skipped: Map<string, StatusFile['skipped'][number]>;
  permissions: Map<string, KnownPermissions>; permissionNotes: Set<string>;
  githubStamp: string | null; kaneoUntil: KaneoUntil;
};

type CardState = {
  fixRounds: number; startedAt: string; elapsedMs: number; tokens: { input: number; output: number };
  costUsd?: number; blocked?: boolean; sessions: string[];
  // A land left waiting on GitHub or the network: how many tries in a row, since when.
  landWaits?: { count: number; since: number; last?: number };
};
type BoardState = {
  blockedByRule?: string[]; handledComments?: string[]; doneCards?: string[]; scanCursor?: number;
};

type CardRun = {
  started: number | null; lastProgress: number | null; lastLine: string | null; usage: Usage | null;
  lastLineAt: number | null; quietPostedAt: number | null; versions: Versions | null;
  result: { exitOk: boolean } | null; endedAt: number | null; endStopped: boolean; over: string | null;
  sessionId: string; keys: KeyRecord[] | null; startHead: string | null; verdictLine: string | null;
};
type Moves = { over: string | null; checkResult(): Promise<string | null>; read(): Promise<boolean> };
type Job = { card: Card; session: Session; run: CardRun; moves: Moves };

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
  // `permissions`: skipped for the GitHub token's permissions.
  skipped: { name: string; reason: string; passes?: boolean; fix?: string | null; permissions?: true }[];
  permissions: { repo: string; checkedAt: string; missing: PermissionCheck['missing']; unsure: string | null }[];
};

const ROOT = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..');
// How long a watcher that is told to stop may go on talking to Kaneo. Its unit gives it 90 seconds for all it does then.
const STOP_MS = 60_000;
// A session whose log and agent files add up to more than this is not read for the end-of-session tree.
const TREE_LIMIT_BYTES = 200 * 1024 * 1024;
const DEFAULT_LIMITS = {
  fixRounds: 3, killGraceMs: KILL_GRACE_MS, endGraceMs: 60_000,
  backoffMs: 65_000, backoffMaxMs: 600_000, refusalWaitMs: 300_000, stopMs: STOP_MS,
  treeLimitBytes: TREE_LIMIT_BYTES, quietMs: 5 * 60_000,
};
export type AutoUpdate = 'on' | 'off';
export const isAutoUpdate = (v: unknown): v is AutoUpdate => v === 'on' || v === 'off';
const DEFAULT_SETTINGS: {
  cardCostLimitUsd: number | null; stallMinutes: number | null; uploadLimitBytes: number; sandbox: SandboxType; sandboxLimits: SandboxLimits; watch: WatchList;
  autoUpdate: AutoUpdate;
} = {
  cardCostLimitUsd: null, stallMinutes: null, uploadLimitBytes: UPLOAD_LIMIT, sandbox: 'off', sandboxLimits: DEFAULT_SANDBOX_LIMITS, watch: null,
  autoUpdate: 'on',
};
const SIZE = /^\d+(\.\d+)?(B|kB|MB|GB|TB|KiB|MiB|GiB|TiB)$/;
const positiveInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v > 0;
const LIMIT_CHECKS: Record<keyof SandboxLimits, [(v: unknown) => boolean, string]> = {
  memory: [(v) => typeof v === 'string' && SIZE.test(v), 'a size such as "8GiB"'],
  cpus: [positiveInt, 'a positive whole number'],
  disk: [(v) => typeof v === 'string' && SIZE.test(v), 'a size such as "40GiB"'],
  processes: [positiveInt, 'a positive whole number'],
};
// The shapes skills/card's progress and fix lines use, relayed with the ticket.
const PROGRESS_LINE = /^[A-Z][A-Z0-9-]*-\d+ [a-z][\w-]*: .+ — /;
export const FIX_LINE = /^[A-Z][A-Z0-9-]*-\d+ [a-z][\w-]*: fixes — round\b/;

// The bot login can't be used: the watcher says why, waits, and stops rather than act as anyone else.
export class WatchRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WatchRefused';
  }
}

// Without claude no card can run, so the watcher stops instead of Blocking every card in turn.
export class ClaudeMissing extends Error {
  declare detail: string;
  constructor(detail: string) {
    super('claude not found');
    this.name = 'ClaudeMissing';
    this.detail = detail;
  }
}

export class VersionChanged extends Error {
  declare from: string;
  declare to: string;
  constructor(from: string, to: string) {
    super(`installed version changed from ${from} to ${to}`);
    this.name = 'VersionChanged';
    this.from = from;
    this.to = to;
  }
}

const executable = (file: string) => {
  try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; }
};

// An executable file, never a shell alias: the session is spawned without a shell.
export function resolveClaude(given?: string, env: NodeJS.ProcessEnv = process.env) {
  if (given !== undefined) {
    if (!path.isAbsolute(given) || !executable(given)) throw new ClaudeMissing(`${given} is not an executable file`);
    return given;
  }
  for (const dir of (env.PATH ?? '').split(':').filter(Boolean)) {
    const file = path.join(dir, 'claude');
    if (path.isAbsolute(file) && executable(file)) return file;
  }
  throw new ClaudeMissing('no claude on PATH');
}

function sandboxLimitsFrom(given: unknown): SandboxLimits {
  if (given === undefined) return { ...DEFAULT_SANDBOX_LIMITS };
  if (typeof given !== 'object' || given === null || Array.isArray(given)) {
    throw new Error('~/.config/temper/watch.json: sandboxLimits must be an object');
  }
  for (const [key, value] of Object.entries(given)) {
    if (!Object.hasOwn(LIMIT_CHECKS, key)) throw new Error(`~/.config/temper/watch.json: sandboxLimits.${key} isn't a limit`);
    const [valid, wanted] = LIMIT_CHECKS[key as keyof SandboxLimits];
    if (!valid(value)) throw new Error(`~/.config/temper/watch.json: sandboxLimits.${key} must be ${wanted}`);
  }
  return { ...DEFAULT_SANDBOX_LIMITS, ...given };
}

export function readWatchSettings({ home = os.homedir() } = {}): typeof DEFAULT_SETTINGS {
  const file = path.join(home, '.config', 'temper', 'watch.json');
  if (!existsSync(file)) return { ...DEFAULT_SETTINGS, sandboxLimits: { ...DEFAULT_SANDBOX_LIMITS } };
  let given;
  try {
    given = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`~/.config/temper/watch.json is not valid JSON: ${(err as Error).message}`);
  }
  if (typeof given !== 'object' || given === null || Array.isArray(given)) {
    throw new Error('~/.config/temper/watch.json must hold a JSON object');
  }
  const settings = { ...DEFAULT_SETTINGS, ...given, sandboxLimits: sandboxLimitsFrom(given.sandboxLimits),
    watch: parseWatchList(given.watch) };
  const limit = settings.cardCostLimitUsd;
  if (limit !== null && (typeof limit !== 'number' || !(limit > 0) || !Number.isFinite(limit))) {
    throw new Error('~/.config/temper/watch.json: cardCostLimitUsd must be a positive number of US dollars');
  }
  if (settings.stallMinutes !== null && !(positiveInt(settings.stallMinutes) && Number.isSafeInteger(settings.stallMinutes))) {
    throw new Error('~/.config/temper/watch.json: stallMinutes must be a positive whole number of minutes');
  }
  const upload = settings.uploadLimitBytes;
  if (typeof upload !== 'number' || !(upload > 0)) {
    throw new Error('~/.config/temper/watch.json: uploadLimitBytes must be a positive number of bytes');
  }
  if (!isSandboxType(settings.sandbox)) {
    throw new Error(`~/.config/temper/watch.json: sandbox must be one of ${SANDBOX_TYPES_TEXT}`);
  }
  if (!isAutoUpdate(settings.autoUpdate)) {
    throw new Error('~/.config/temper/watch.json: autoUpdate must be on or off');
  }
  return settings;
}

const firstLine = (err: unknown) => String((err as Failure | undefined)?.stderr || (err as Failure | undefined)?.message || err).trim().split('\n')[0];
type Failure = { stderr?: unknown; message?: unknown };
const memos = new WeakMap<WatchOptions, Memo>();

function abortableSleep(signal?: AbortSignal) {
  return (ms: number) => new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); }
    signal?.addEventListener('abort', done, { once: true });
  });
}

type KaneoUntil = { fetch: typeof globalThis.fetch; sleep: (ms: number) => Promise<void> };

// All that is asked of Kaneo, the waits between requests included, fails once `ms` have passed since the stop.
function untilStopped(signal: AbortSignal | undefined, ms: number, fetch?: typeof globalThis.fetch): KaneoUntil {
  const late = new AbortController();
  const begin = () => { setTimeout(() => late.abort(new Error('the watcher is stopping')), ms).unref(); };
  if (signal?.aborted) begin();
  else signal?.addEventListener('abort', begin, { once: true });
  return {
    fetch: (input, init) => (fetch ?? globalThis.fetch)(input, { ...init,
      signal: AbortSignal.any([late.signal, ...(init?.signal ? [init.signal] : [])]) }),
    sleep: (wait) => new Promise((resolve, reject) => {
      if (late.signal.aborted) return reject(late.signal.reason);
      const stop = () => { clearTimeout(timer); reject(late.signal.reason); };
      const timer = setTimeout(() => { late.signal.removeEventListener('abort', stop); resolve(); }, wait);
      late.signal.addEventListener('abort', stop, { once: true });
    }),
  };
}

/** How often supervise looks: every 30 s, or sooner when a stall time is set. */
export function supervisionTick(stallMs: number | null): number {
  return stallMs === null ? 30_000 : Math.min(30_000, stallMs / 4);
}

function resolveOptions(opts: WatchOptions, m: Memo): Options {
  const env = opts.env ?? process.env;
  const home = opts.home ?? os.homedir();
  const limits = { ...DEFAULT_LIMITS, ...opts.limits } as Limits;
  let settings;
  try {
    settings = readWatchSettings({ home });
  } catch (err) {
    // A settings file that can't be read is not a hiccup to wait out: nothing is built from it.
    throw new WatchRefused((err as Error).message);
  }
  limits.stallMs = opts.limits?.stallMs !== undefined ? opts.limits.stallMs
    : settings.stallMinutes === null ? null : settings.stallMinutes * 60_000;
  limits.cardCostLimitUsd = opts.limits?.cardCostLimitUsd !== undefined ? opts.limits.cardCostLimitUsd : settings.cardCostLimitUsd;
  limits.tickMs ??= supervisionTick(limits.stallMs);
  limits.uploadLimitBytes ??= settings.uploadLimitBytes;
  const o = {
    pluginDir: ROOT, env, home,
    pollMs: () => 30_000 + Math.floor(Math.random() * 30_000),
    now: Date.now, sleep: abortableSleep(opts.signal),
    hostFor: (repo: string) => githubHost({ repo, env, mirror: mirrorDir(home, repo) }),
    land: landCard, upkeep: upkeepPr,
    ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)),
    limits,
  } as Options;
  o.sandbox = opts.sandbox ?? settings.sandbox;
  o.sandboxLimits = settings.sandboxLimits;
  o.watch = settings.watch;
  o.paths = statePaths(home);
  // The watcher acts only as the bot: a client given in opts is never used.
  o.kaneo = { url: m.login?.url as string };
  o.keys = m.started ? m.keys : null;
  o.client = o.keys?.client() ?? null;
  o.secrets = () => {
    if (githubStampOf(o) !== m.githubStamp) readGithubTokens(o, m);
    return m.secrets;
  };
  o.fetch = m.kaneoUntil.fetch;
  o.post = (line: string) => appendEvent(line, { home, secrets: o.secrets() });
  return o;
}

// `secrets` is shared by every cycle's options, so each key the manager makes is redacted from then on.
function memoOf(opts: WatchOptions): Memo {
  if (!memos.has(opts)) {
    memos.set(opts, {
      waiting: new Map(), idle: false, untyped: new Set(), noted: new Set(), lastBoard: undefined,
      safetyNet: null, safetyNetProblem: null, current: null, session: null, ctxs: null, timeEntries: new Map(),
      version: opts.version === undefined ? readVersion(opts.pluginDir ?? ROOT) : opts.version, watcherPaused: null,
      secrets: [], login: null, keys: null, started: false, rights: new Map(), skipped: new Map(),
      permissions: new Map(), permissionNotes: new Set(),
      githubStamp: null,
      kaneoUntil: untilStopped(opts.signal, opts.limits?.stopMs ?? STOP_MS, opts.fetch),
    });
  }
  return memos.get(opts) as Memo;
}

const GITHUB_TOKEN_ENV = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN'];

// The GitHub tokens the watcher can see, for redaction only: a session's transcript may have found one.
function githubTokens(env: NodeJS.ProcessEnv) {
  const tokens = GITHUB_TOKEN_ENV.map((name) => env[name]).filter(Boolean) as string[];
  try {
    const given = execFileSync('gh', ['auth', 'token'], {
      env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000,
    }).trim();
    if (given) tokens.push(given);
  } catch { /* no gh, or not signed in: nothing more to redact */ }
  return tokens;
}

// Changes whenever gh writes the file it keeps its token in. It is looked at before each line the watcher logs, where
// asking gh itself would hold the watcher up.
function githubStampOf({ env, home }: Options) {
  const config = env.XDG_CONFIG_HOME || path.join(env.HOME ?? home, '.config');
  try {
    const { ino, size, mtimeNs } = statSync(path.join(env.GH_CONFIG_DIR || path.join(config, 'gh'), 'hosts.yml'),
      { bigint: true });
    return `${ino} ${size} ${mtimeNs}`;
  } catch { return 'none'; }
}

// Adds to what is known: an older token can still be in a transcript.
function readGithubTokens(o: Options, m: Memo) {
  m.githubStamp = githubStampOf(o);
  for (const token of githubTokens(o.env)) if (!m.secrets.includes(token)) m.secrets.push(token);
}

const oneLine = (text: string) => String(text).split('\n').map((l) => l.trim()).filter(Boolean).join(' ');

// Signs in as the bot once per memo: accepts its invites, clears leftover keys and makes the watcher's key. A bot
// file or login that can't be used is a WatchRefused.
async function startKeys(o: Options, m: Memo) {
  readGithubTokens(o, m);
  if (!m.started) {
    // Neither the watcher nor its card sessions use the user's key; it is redacted in case a session finds it.
    try {
      const { key } = readKaneoKey({ home: o.home });
      if (!m.secrets.includes(key)) m.secrets.push(key);
    } catch { /* no usable key file: nothing of it to redact */ }
    try {
      m.login ??= readBotLogin({ home: o.home });
    } catch (err) {
      if (err instanceof KeyFileError) throw new WatchRefused(oneLine(err.message));
      throw err;
    }
    o.kaneo = { url: m.login.url };
    m.keys ??= keyManager({
      login: m.login, now: o.now, post: o.post, secrets: m.secrets, keysDir: path.join(o.paths.state, 'keys'),
      board: (projectId) => m.ctxs?.find((c) => c.projectId === projectId)?.board, fetch: o.fetch, sleep: m.kaneoUntil.sleep,
      perMinute: o.perMinute, onJoin: (workspaceId) => m.rights.delete(workspaceId),
    });
    try {
      await m.keys.start();
    } catch (err) {
      if (err instanceof BotLoginError && err.code === 'SIGN_IN' && /\bINVALID_ORIGIN\b/.test(err.message)) {
        throw new WatchRefused(`could not sign in as ${m.login.email}: ${err.message}. The url in `
          + '~/.config/temper/kaneo-bot must be the address Kaneo is set up with (KANEO_CLIENT_URL or KANEO_API_URL)');
      }
      if (err instanceof BotLoginError && err.code === 'SIGN_IN') {
        throw new WatchRefused(`could not sign in as ${m.login.email}: ${err.message}. Check the email and password `
          + 'in ~/.config/temper/kaneo-bot');
      }
      if (err instanceof BotLoginError && err.code === 'NETWORK') throw new WatchRefused(err.message);
      throw err;
    }
    m.started = true;
    // Reading the boards can take minutes, with clones to make.
    writeStatus(o, m);
  }
  o.keys = m.keys;
  o.client = (m.keys as KeyManager).client();
}

async function stopKeys(o: Options, m: Memo) {
  if (!m.started) return;
  try {
    await (m.keys as KeyManager).stop();
  } catch (err) {
    o.post(`watch: note — could not delete the watcher's key: ${firstLine(err)}`);
  }
}

// A file a crash cut short is set aside as <file>.corrupt and said once; the watcher carries on from `fallback`.
function readJson<T>(o: Options, file: string, fallback: T): T {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    renameSync(file, `${file}.corrupt`);
    o.post(`watch: note — ${path.relative(o.paths.state, file)} was unreadable (${(err as Error).message.split('\n')[0]}); `
      + `kept as ${path.basename(file)}.corrupt and started afresh`);
    return fallback;
  }
}
// Written whole or not at all: a crash mid-write leaves the old file.
function writeJson(file: string, value: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, file);
}
const cardFile = (o: Options, ticket: string) => path.join(o.paths.cards, `${ticket}.json`);
const boardFile = (o: Options, ctx: Ctx) => path.join(o.paths.state, 'boards', `${ctx.projectId}.json`);
const loadBoardState = (o: Options, ctx: Ctx) => readJson<BoardState>(o, boardFile(o, ctx), {});
const saveBoardState = (o: Options, ctx: Ctx, state: BoardState) => writeJson(boardFile(o, ctx), state);

function formatLimit(ms: number) {
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000} h`;
  if (ms % 60_000 === 0) return `${ms / 60_000} min`;
  if (ms % 1000 === 0) return `${ms / 1000} s`;
  return `${ms} ms`;
}

function ordinal(n: number) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th')}`;
}

const dollars = (n: number) => `$${n.toFixed(2)}`;

// A time entry is a courtesy to the board: a refusal is a note, never a block, and is not retried.
async function logTime(o: Options, m: Memo, ctx: Ctx, card: Card, start: number, end: number, description: string) {
  m.timeEntries.delete(card.id);
  try {
    await ctx.board.timeEntry(card.id, { start, end, description: redact(description, o.secrets(), '[redacted]') });
  } catch (err) {
    o.post(`watch: note — time entry for ${card.ticket} failed: ${firstLine(err)}`);
  }
}

// Keeps the `## Time and cost` section of the Initiative over `card`, if it has one. A courtesy too: a failure is a
// note. Entries already read are kept in memory, as every read counts towards Kaneo's rate limit.
async function refreshTimeAndCost(o: Options, m: Memo, ctx: Ctx, card: { id: string }) {
  const known = ctx.cards.find((c) => c.id === card.id);
  const top = known && topOf(known, ctx.cards);
  if (top?.type !== 'initiative') return;
  try {
    const cards = await ctx.board.listCards();
    const initiative = cards.find((c) => c.id === top.id);
    if (!initiative) return;
    for (const { id } of treeOf(initiative, cards)) {
      if (!m.timeEntries.has(id)) m.timeEntries.set(id, await ctx.board.timeEntries(id));
    }
    const table = timeAndCostTable(initiative, cards, m.timeEntries);
    await ctx.board.rewriteDescription(initiative, (text) => withTimeAndCost(text, table));
  } catch (err) {
    o.post(`watch: note — time and cost of ${top.ticket} failed: ${firstLine(err)}`);
  }
}

const costOver = (o: Options, state: CardState) => (o.limits.cardCostLimitUsd !== null
  && (state.costUsd ?? 0) >= o.limits.cardCostLimitUsd
  ? `cost ${dollars(state.costUsd ?? 0)} of ${dollars(o.limits.cardCostLimitUsd)}` : null);

// A landed ticket stays In Progress while its PR waits on CI (or a human): only a fix brings it back to a session,
// so to the pick it is In Review. A PR left to the user ('blocked') or being fixed doesn't hold its card back.
function asPicked(o: Options, cards: Card[]) {
  const waiting = new Set(prStore(o.paths.prs).all().filter((r) => ['ci', 'review'].includes(r.phase))
    .map((r) => r.cardId));
  const onPr = (c: Card) => waiting.has(c.id) && c.column === COLUMN.inProgress;
  return cards.map((c) => (onPr(c) ? { ...c, column: COLUMN.inReview } : c));
}

const queueOf = (o: Options, ctx: Ctx, current: string | undefined) =>
  buildQueue(asPicked(o, ctx.cards)).map((c) => c.ticket).filter((t) => t !== current);

const botIdentity = (m: Memo) => {
  const user = m.started ? m.keys?.botUser() : null;
  return user ? { name: user.name, email: user.email } : null;
};

// What status.json says of the boards. Until this watcher has read them, what the last one wrote stands.
function boardLists(o: Options, m: Memo): Pick<StatusFile, 'queue' | 'prs' | 'blocked' | 'paused'> {
  const ctxs = m.ctxs;
  if (!ctxs) {
    const saved = readJson<Partial<StatusFile> | null>(o, o.paths.status, null);
    return { queue: saved?.queue ?? [], prs: saved?.prs ?? [], blocked: saved?.blocked ?? [],
      paused: saved?.paused ?? [] };
  }
  const tickets = new Map(ctxs.flatMap((c) => c.cards.map((card) => [card.id, card.ticket])));
  const all = ctxs.flatMap((c) => c.cards);
  return {
    queue: ctxs.flatMap((c) => queueOf(o, c, m.current?.ticket)),
    prs: prStore(o.paths.prs).all().map((r) => ({ ticket: tickets.get(r.cardId) ?? null, url: r.url, phase: r.phase })),
    blocked: all.filter((c) => c.column === COLUMN.blocked).map((c) => c.ticket),
    paused: all.filter((c) => c.labels.includes(LABEL.paused)).map((c) => c.ticket),
  };
}

function writeStatus(o: Options, m: Memo) {
  writeJson(o.paths.status, {
    updatedAt: new Date(o.now()).toISOString(),
    version: m.version,
    current: m.current,
    ...boardLists(o, m),
    watcherPaused: m.watcherPaused,
    kaneoRequestsLastMinute: m.keys?.client().recentRequests() ?? 0,
    actingAs: botIdentity(m),
    skipped: [...m.skipped.values()],
    permissions: [...m.permissions].map(([repo, { check, at }]) => ({ repo, checkedAt: new Date(at).toISOString(),
      missing: check.missing, unsure: check.unsure })),
  } satisfies StatusFile);
}

function setCurrent(o: Options, m: Memo, current: CurrentCard | null) {
  m.current = current;
  writeStatus(o, m);
}

// Whether no card session is left. One whose clean-up failed stays in `session` and `current` until its processes are
// shown to be gone: until then no pause is acknowledged and no other session starts.
function sessionGone(m: Memo) {
  if (!m.session) return true;
  if (m.session.running()) return false;
  m.session = null;
  m.current = null;
  return true;
}

// A card back in Ready starts its budget afresh, but keeps the list of every session it has had.
function loadCardState(o: Options, card: Card): CardState {
  const fresh: CardState = {
    fixRounds: 0, startedAt: new Date(o.now()).toISOString(), elapsedMs: 0, tokens: { input: 0, output: 0 }, costUsd: 0,
    sessions: [],
  };
  const saved = readJson(o, cardFile(o, card.ticket), fresh);
  if (card.column === COLUMN.ready) return { ...fresh, sessions: saved.sessions ?? [] };
  return { ...fresh, ...saved };
}

const sessionsOf = (o: Options, ctx: Ctx, cardId: string) => {
  const card = ctx.cards.find((c) => c.id === cardId);
  return card ? loadCardState(o, card).sessions : [];
};

async function block(o: Options, ctx: Ctx, card: Card, reason: string, gotTo: string | false | null,
  warning: string | null = null) {
  const note = gotTo === false
    ? `Needs you: ${reason}`
    : `Needs you: ${reason}. Got to: ${gotTo ?? 'no progress line yet'}`;
  await ctx.board.moveCard(card.id, COLUMN.blocked, redact(warning ? `${note}\n${warning}` : note, o.secrets()));
  markBlocked(o, card);
  await handBack(o, ctx, card);
  o.post(`${card.ticket} watch: blocked — ${reason}`);
}

// The person a card waits on: whoever said go on it, else on its Initiative, else its creator, else the workspace's
// owner. A project's cards all go back to whoever said go on the project, whoever made them.
async function personFor(o: Options, ctx: Ctx, card: Card) {
  const readySlug = (await ctx.board.columns()).find((c) => sameColumn(c.name, COLUMN.ready))?.slug;
  const said = { readySlug, botId: o.keys?.botUser()?.id };
  const own = await ctx.board.history(card.id);
  const moved = whoSaidGo(own.filter((e) => e.type === 'status_changed'), said);
  if (moved) return moved;
  const top = topOf(card, ctx.cards);
  if (top.id !== card.id && top.type === 'initiative') {
    const onProject = whoSaidGo(await ctx.board.history(top.id), said);
    if (onProject) return onProject;
  }
  return whoSaidGo(own, said) ?? workspaceOwner(o.client as Client, ctx.workspaceId);
}

// Who a card is assigned to only shows who it waits on: a failure is noted and the work goes on. A 403 still skips
// the board.
async function assignTo(o: Options, ctx: Ctx, card: Card, who: () => Promise<string | null | undefined>) {
  try {
    const userId = await who();
    if (userId) await ctx.board.assign(card.id, userId);
  } catch (err) {
    if (isForbidden(err)) throw err;
    o.post(`${card.ticket} watch: note — could not assign the card: ${firstLine(err)}`);
  }
}

const handBack = (o: Options, ctx: Ctx, card: Card) => assignTo(o, ctx, card, () => personFor(o, ctx, card));

// Whatever moved it (a land, a session, a roll-up, a merged PR), a card that waits on a person or is Done is never
// left with the bot. One already handed back is left alone.
const WITH_A_PERSON = new Set<string>([COLUMN.done, COLUMN.inReview, COLUMN.blocked]);
async function handBackLeftovers(o: Options, ctx: Ctx) {
  const botId = o.keys?.botUser()?.id;
  if (!botId) return;
  for (const card of ctx.cards.filter((c) => c.assigneeId === botId && WITH_A_PERSON.has(c.column))) {
    await handBack(o, ctx, card);
  }
}
const assignBot = (o: Options, ctx: Ctx, card: Card) => assignTo(o, ctx, card, async () => o.keys?.botUser()?.id);

// Moving a card out of Blocked answers it, so its budgets start again; state records that it was Blocked.
function markBlocked(o: Options, card: Card) {
  const file = cardFile(o, card.ticket);
  if (!existsSync(file)) return;
  const state = readJson<CardState | null>(o, file, null);
  if (state && !state.blocked) writeJson(file, { ...state, blocked: true });
}

function resetAnswered(o: Options, cards: Card[]) {
  const prs = prStore(o.paths.prs);
  for (const card of cards) {
    if (!card.ticket) continue;
    const file = cardFile(o, card.ticket);
    if (!existsSync(file)) continue;
    const state = readJson<CardState | null>(o, file, null);
    if (!state) continue;
    if (card.column === COLUMN.blocked) {
      if (!state.blocked) writeJson(file, { ...state, blocked: true });
    } else if (state.blocked) {
      writeJson(file, loadCardState(o, { ...card, column: COLUMN.ready }));
      // Its PR, if it has one, is being worked on again; the next land puts it back on CI.
      if (prs.get(card.id)) prs.update(card.id, { phase: 'fixing', noneSeen: 0 });
      o.post(`${card.ticket} watch: budget reset — moved out of Blocked to ${card.column}`);
    }
  }
}

function addFixRound(o: Options, card: Card, state: CardState) {
  state.fixRounds += 1;
  writeJson(cardFile(o, card.ticket), state);
  return state.fixRounds > o.limits.fixRounds ? `${ordinal(state.fixRounds)} fix round` : null;
}

// A move back to In Progress the watcher made (a failed land, red CI, a conflict with main) is a fix round.
async function watcherFixRound(o: Options, ctx: Ctx, card: Card, gotTo: string) {
  const state = loadCardState(o, { ...card, column: COLUMN.inProgress });
  const over = addFixRound(o, card, state);
  if (over) await block(o, ctx, card, `budget exceeded — ${over}`, gotTo);
}

function hasOwnCommits(clone: string, main: string) {
  try {
    return safeGit(clone, ['rev-list', '--count', `refs/remotes/origin/${main}..refs/heads/${main}`]) !== '0';
  } catch { return false; }
}

// The board's clone, checked, fetched and fast-forwarded: { host, clone, main }, or why not. GitHub is fetched
// into the host's mirror, and the clone from the mirror once its config is checked: a card session may have put a
// command there.
function openClone(o: Options, project: LinkedBoard): Opened {
  let clone: string;
  let host: GitHost;
  try {
    clone = cloneDir(o.home, project.github);
    host = o.hostFor(project.github);
  } catch (err) {
    return { problem: firstLine(err), fix: "correct the GitHub: line in the project's description in Kaneo" };
  }
  let main: string;
  try {
    host.fetch();
    main = host.defaultBranch();
  } catch (err) {
    if (err instanceof MirrorRefusal) return { problem: err.message };
    return { problem: `could not fetch: ${firstLine(err)}`, passes: true };
  }
  try {
    host.ensureClone(clone, main);
    const risky = distrustedConfig(clone, host.remote) ?? worktreesDirProblem(clone);
    if (risky) return { problem: `clone ${risky}; remove it` };
    host.fetchInto(clone);
  } catch (err) {
    return { problem: firstLine(err) };
  }
  const inClone = `git -C ${shellWord(clone)}`;
  const why = cloneProblem(clone, main);
  if (why) {
    const fix = why === 'has uncommitted changes' ? `${inClone} status shows them: move them elsewhere, or undo them`
      : `${inClone} switch ${main}`;
    return { problem: `clone ${why}`, fix };
  }
  try {
    safeGit(clone, ['merge', '-q', '--ff-only', `refs/remotes/origin/${main}`]);
  } catch (err) {
    const problem = `clone's ${main} does not fast-forward to origin/${main}: ${firstLine(err)}`;
    // A lock that a killed git left fails the merge too, and nothing is to be thrown away for that.
    if (!hasOwnCommits(clone, main)) return { problem };
    return { problem, fix: `${inClone} log origin/${main}..${main} shows what only it has: save that elsewhere, then `
      + `${inClone} reset --hard origin/${main}` };
  }
  return { host, clone, main };
}

function noteUntyped(o: Options, m: Memo, cards: Card[]) {
  for (const c of cards.filter((x) => x.type === null && x.column === COLUMN.ready && !m.untyped.has(x.id))) {
    m.untyped.add(c.id);
    o.post(`watch: note — card ${c.ticket} is in Ready without a type: label; it won't be built`);
  }
}

// An idle watcher signs in this often, to accept the bot's invites; a busy one signs in for each session's key.
const INVITE_CHECK_MS = 5 * 60_000;

// A failed check is asked again this long after: a full check costs some 40 requests of Kaneo's 100 a minute.
const RIGHTS_RECHECK_MS = 5 * 60_000;
const AGREED = Object.values(BOT_RIGHTS).flat().length;

function rightsReason(o: CycleOptions, result: RightsResult) {
  if (result.ok) return null;
  const bot = o.keys.botUser()!.name;
  if (!result.extra.length && result.missing.length === AGREED) return `${bot} isn't a member: run /temper:setup`;
  const said = (what: string, rights: string[]) => `${what} right${rights.length > 1 ? 's' : ''} ${rights.join(', ')}`;
  const parts: string[] = [];
  if (result.extra.length) parts.push(said('has extra', result.extra));
  if (result.missing.length) parts.push(said('is missing', result.missing));
  return `${bot} ${parts.join(' and ')}`;
}

// Why the bot may not build in this workspace, or null. Checked once per workspace (and again at each watcher key
// swap), and a failed one again a few minutes on, so a fixed role is picked up without a restart. A check that can't be made skips the board this cycle.
async function rightsProblem(o: CycleOptions, m: Memo, workspaceId: string): Promise<Skipped | null> {
  let known = m.rights.get(workspaceId);
  if (!known || (!known.result.ok && o.now() - known.at >= RIGHTS_RECHECK_MS)) {
    try {
      known = { result: await checkRights(o.client, workspaceId), at: o.now() };
    } catch (err) {
      const reason = `could not check ${o.keys.botUser()!.name}'s rights (${firstLine(err)}); trying again next cycle`;
      return { reason, passes: true };
    }
    m.rights.set(workspaceId, known);
  }
  const reason = rightsReason(o, known.result);
  return reason === null ? null : { reason, passes: false };
}

function skip(o: Options, m: Memo, projectId: string, name: string, { reason, passes, fix, permissions }: Skipped) {
  if (m.skipped.get(projectId)?.reason !== reason) o.post(`watch: skipped — ${name}: ${reason}`);
  m.skipped.set(projectId, { name, reason, passes, ...(fix === undefined ? {} : { fix }),
    ...(permissions ? { permissions } : {}) });
}

const TOKEN_SETTINGS = 'https://github.com/settings/personal-access-tokens';
const listed = (words: string[]) => (words.length < 2 ? words.join('')
  : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

function permissionsReason(repo: string, { missing, unsure }: PermissionCheck): Skipped | null {
  if (missing.length) {
    const names = missing.map((x) => x.permission);
    return {
      reason: `the GitHub token is missing ${listed(names)} on ${repo} (${missing.map((x) => x.why).join('; ')})`,
      passes: false, permissions: true, missing: names,
      fix: `give the token ${listed(names.map((n) => `${n}: Read and write`))} for ${repo} at ${TOKEN_SETTINGS} `
        + '(a classic token needs the matching scopes); the watcher carries on by itself once it can',
    };
  }
  if (unsure) {
    return { reason: `could not check the GitHub token's permissions on ${repo} (${unsure}); trying again next cycle`,
      passes: true, permissions: true };
  }
  return null;
}

// Why the token can't do the watcher's work on the host's repo, or null. A check that passed stands until the next
// claim asks afresh (`fresh`); one that didn't is made again each cycle, so a permission added is seen by itself.
function permissionProblem(o: Options, m: Memo, host: GitHost, fresh: boolean): Skipped | null {
  const known = m.permissions.get(host.repo);
  const before = known && permissionsReason(host.repo, known.check);
  if (known && !before && !fresh) return null;
  let check: PermissionCheck;
  try { check = host.checkPermissions(); } catch (err) { check = { missing: [], unsure: firstLine(err) }; }
  m.permissions.set(host.repo, { check, at: o.now() });
  const why = permissionsReason(host.repo, check);
  if (!why && before) o.post(`watch: GitHub permissions ok — ${host.repo}`);
  return why;
}

// Said once on the card the watcher would have started, which stays where it is.
async function notStarted(m: Memo, board: Board, card: Card | undefined, why: Skipped) {
  const key = `${card?.id} ${why.missing?.join(', ')}`;
  if (!card || why.passes || m.permissionNotes.has(key)) return;
  m.permissionNotes.add(key);
  await board.comment(card.id, `Not started: ${why.reason}.\n\nFix: ${why.fix}.`);
}

const isForbidden = (err: unknown) => err instanceof KaneoError && err.status === 403;

// A 403 means the bot's rights changed under it: the board waits a cycle, and its workspace is checked again.
function forbidden(o: CycleOptions, m: Memo, { projectId, workspaceId, name }: Pick<Ctx, 'projectId' | 'workspaceId' | 'name'>) {
  m.rights.delete(workspaceId);
  const reason = `Kaneo refused a request (403); checking ${o.keys.botUser()!.name}'s rights again next cycle`;
  skip(o, m, projectId, name, { reason, passes: true });
}

// Runs one board's part of the cycle; false when Kaneo refused it, and the board is marked refused and left out of
// the rest of the cycle.
async function onBoard(o: CycleOptions, m: Memo, ctx: Ctx, fn: () => Promise<void>) {
  try {
    await fn();
    return true;
  } catch (err) {
    if (!isForbidden(err)) throw err;
    ctx.refused = true;
    forbidden(o, m, ctx);
    return false;
  }
}

// A board skipped for the bot's rights, or whose clone isn't ready, is said once and left out of this cycle.
async function openBoards(o: CycleOptions, m: Memo) {
  const ctxs: Ctx[] = [];
  const seen = new Set();
  const { boards, problems } = resolveWatchList(o.watch, await listSeen(o.client));
  for (const problem of problems) o.post(`watch: bad entry — ${problem}`);
  if (problems.length) {
    const n = problems.length;
    throw new WatchRefused(`the watch list in ~/.config/temper/watch.json has ${n} bad ${n === 1 ? 'entry' : 'entries'}; `
      + 'fix it with temper boards');
  }
  for (const project of boards) {
    seen.add(project.id);
    const name = `${project.name} (${project.github})`;
    const why = await rightsProblem(o, m, project.workspaceId);
    if (why) { skip(o, m, project.id, name, why); continue; }
    const opened = openClone(o, project);
    if (opened.problem) {
      if (m.waiting.get(project.id) !== opened.problem) o.post(`watch: waiting — ${name}: ${opened.problem}`);
      m.waiting.set(project.id, opened.problem);
      m.skipped.set(project.id, { name, reason: redact(opened.problem, o.secrets()), passes: opened.passes ?? false,
        fix: opened.fix ?? null });
      continue;
    }
    m.waiting.delete(project.id);
    const board = createBoard({ client: o.client, projectId: project.id, workspaceId: project.workspaceId,
      events: o.post, fetch: o.fetch });
    let cards: Card[];
    try {
      cards = await board.listCards();
    } catch (err) {
      if (!isForbidden(err)) throw err;
      forbidden(o, m, { projectId: project.id, workspaceId: project.workspaceId, name });
      continue;
    }
    const denied = permissionProblem(o, m, (opened as Cloned).host, false);
    if (denied) {
      skip(o, m, project.id, name, denied);
      await notStarted(m, board, pickAcross([{ projectId: project.id, cards: asPicked(o, cards) }])?.card, denied);
      continue;
    }
    m.skipped.delete(project.id);
    ctxs.push({ projectId: project.id, workspaceId: project.workspaceId, name, board, ...(opened as Cloned), cards });
  }
  for (const id of m.waiting.keys()) if (!seen.has(id)) m.waiting.delete(id);
  for (const id of m.skipped.keys()) if (!seen.has(id)) m.skipped.delete(id);
  return ctxs;
}

async function refresh(ctx: Ctx) {
  ctx.cards = await ctx.board.listCards();
}

// An Initiative put back in Ready (from Blocked, say) is picked up again.
async function resumeInitiatives(ctx: Ctx) {
  for (const init of ctx.cards.filter((c) => c.type === 'initiative' && c.column === COLUMN.ready)) {
    await ctx.board.moveCard(init.id, COLUMN.inProgress, 'Back from Ready: the watcher picks the Initiative up again');
    init.column = COLUMN.inProgress;
  }
}

// The Initiatives the watcher itself Blocked are kept in the board's state, so a restart still frees them; one the
// user Blocked, or moved out of Blocked, is forgotten.
async function projectBlocks(o: Options, ctx: Ctx) {
  const state = loadBoardState(o, ctx);
  const byRule = new Set(state.blockedByRule ?? []);
  const moves = projectBlockMove(ctx.cards, byRule);
  for (const move of moves) {
    await ctx.board.moveCard(move.id, move.to, move.note);
    const card = ctx.cards.find((c) => c.id === move.id) as Card;
    card.column = move.to;
    if (move.to === COLUMN.blocked) {
      byRule.add(move.id);
      await handBack(o, ctx, card);
    }
  }
  const kept = [...byRule].filter((id) => ctx.cards.find((c) => c.id === id)?.column === COLUMN.blocked);
  if (moves.length || kept.length !== (state.blockedByRule ?? []).length) {
    saveBoardState(o, ctx, { ...state, blockedByRule: kept });
  }
}

const slugOf = (title: string) => String(title).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'project';

// The project branch on GitHub, as the host's mirror last fetched it, or null: never the clone's refs, which a card
// can write. It is found by its ticket, so renaming the Initiative keeps it.
function projectBranchOf(o: CycleOptions, ctx: Ctx, initiative: Card) {
  const prefix = `project/${initiative.ticket.toLowerCase()}-`;
  const found = runGit(['--git-dir', ctx.host.mirror, 'for-each-ref', '--format=%(refname:lstrip=3)',
    'refs/remotes/origin/project/']).trim().split('\n').filter((b) => b.startsWith(prefix)).sort();
  if (found.length > 1) {
    o.noteOnce(`watch: note — ${initiative.ticket} has several project branches on ${ctx.host.repo}: `
      + `${found.join(', ')}; using ${found[0]}`);
  }
  return found[0] ?? null;
}

// Made from GitHub's <main> and pushed when the project's first card starts.
function ensureProjectBranch(o: CycleOptions, ctx: Ctx, initiative: Card) {
  const have = projectBranchOf(o, ctx, initiative);
  if (have) return have;
  const branch = `project/${initiative.ticket.toLowerCase()}-${slugOf(initiative.title)}`;
  ctx.host.createBranch(ctx.main, branch);
  ctx.host.fetch();
  // A card session may have put a command in the clone's config since openClone checked it.
  const risky = distrustedConfig(ctx.clone, ctx.host.remote);
  if (risky) throw new Error(`clone ${risky}; remove it`);
  ctx.host.fetchInto(ctx.clone);
  o.post(`${initiative.ticket} watch: project branch — ${branch} from ${ctx.main}`);
  return branch;
}

// Where a card lands and branches from: main for a ticket, or its Initiative's project branch. A card under a Done
// Initiative (a gap found after its project PR merged) is a ticket: its project branch gets no PR again.
function baseOf(o: CycleOptions, ctx: Ctx, card: Card): string {
  if (card.type === 'initiative') return ensureProjectBranch(o, ctx, card);
  if (isTicket(card)) return ctx.main;
  const top = topOf(card, ctx.cards);
  return top.type === 'initiative' && top.column !== COLUMN.done ? ensureProjectBranch(o, ctx, top) : ctx.main;
}

// The same upkeep failure this many times in a row, over at least this long, Blocks the PR's card: a token that
// can't read what upkeep needs never heals itself, and a GitHub outage this long is worth a look anyway.
const UPKEEP_TRIES = 5;
const UPKEEP_FAILING_MS = 15 * 60_000;

// Each PR and each land is on its own: an error anywhere in one (gh, git, a card gone from Kaneo) is noted, and the
// cycle goes on to the next.
async function upkeepAll(o: CycleOptions, m: Memo, ctxs: Ctx[]) {
  const prs = prStore(o.paths.prs);
  for (let rec of prs.all()) {
    const ctx = ctxs.find((c) => c.projectId === rec.projectId);
    if (!ctx || ctx.refused || o.signal?.aborted) continue;
    try {
      if (rec.failure?.blocked) rec = await resumeAfterFailures(o, ctx, prs, rec);
      const did = await o.upkeep({ rec, sessions: sessionsOf(o, ctx, rec.cardId), board: ctx.board, host: ctx.host, clone: ctx.clone, prs, home: o.home,
        events: o.post, handBack: (card) => handBack(o, ctx, card) });
      if (rec.failure && !rec.failure.blocked) prs.update(rec.cardId, { failure: undefined });
      if (['waiting', 'skipped'].includes(did)) continue;
      ctx.dirty = true;
      if (['blocked', 'fix', 'conflict'].includes(did)) {
        const card = await ctx.board.getCard(rec.cardId);
        if (did === 'blocked') markBlocked(o, card);
        if (did === 'fix') await watcherFixRound(o, ctx, card, 'CI red');
        if (did === 'conflict') await watcherFixRound(o, ctx, card, `conflict with ${ctx.main}`);
      }
      // The PR moved its card, and the section shows each card's status.
      await refreshTimeAndCost(o, m, ctx, { id: rec.cardId });
    } catch (err) {
      if (isForbidden(err)) {
        ctx.refused = true;
        forbidden(o, m, ctx);
        continue;
      }
      ctx.dirty = true;
      await upkeepFailed(o, ctx, prs, rec, firstLine(err));
    }
  }
}

// Noted each time until the card is Blocked for it, then quiet: the card's comment says it once.
async function upkeepFailed(o: Options, ctx: Ctx, prs: PrStore, rec: PrRecord, message: string) {
  const prev = rec.failure?.message === message ? rec.failure : null;
  const failure = { message, count: (prev?.count ?? 0) + 1, since: prev?.since ?? o.now(),
    blocked: !!rec.failure?.blocked };
  prs.update(rec.cardId, { failure });
  if (failure.blocked) return;
  o.post(`watch: note — upkeep of ${rec.url} failed: ${message}`);
  if (failure.count < UPKEEP_TRIES || o.now() - failure.since < UPKEEP_FAILING_MS) return;
  try {
    const card = await ctx.board.getCard(rec.cardId);
    await ctx.board.moveCard(card.id, COLUMN.blocked, `Needs you: upkeep of ${rec.url} failed ${failure.count} `
      + `times in a row: ${message}. Fix the cause, then move this card out of Blocked and the watcher follows the PR `
      + 'again.');
    prs.update(rec.cardId, { phase: 'blocked', failure: { ...failure, blocked: true } });
    markBlocked(o, card);
    await handBack(o, ctx, card);
    o.post(`${card.ticket} watch: blocked — upkeep of ${rec.url} failed ${failure.count} times`);
  } catch (err) {
    o.post(`watch: note — could not block the card of ${rec.url}: ${firstLine(err)}`);
  }
}

// A card Blocked for failing upkeep and moved out of Blocked goes back to waiting on CI.
async function resumeAfterFailures(o: Options, ctx: Ctx, prs: PrStore, rec: PrRecord): Promise<PrRecord> {
  const card = await ctx.board.getCard(rec.cardId);
  if (card.column === COLUMN.blocked) return rec;
  o.post(`${card.ticket} watch: following ${rec.url} again — moved out of Blocked to ${card.column}`);
  return prs.update(rec.cardId, { phase: 'ci', noneSeen: 0, failure: undefined }) as PrRecord;
}

// A land left waiting this many times in a row, over at least this long, Blocks the card, as upkeep does: a refusal
// temper didn't know for one is never fixed by trying again, and an outage this long is worth a look anyway.
async function landWaited(o: Options, ctx: Ctx, card: Card, result: LandResult | null) {
  const file = cardFile(o, card.ticket);
  const state = loadCardState(o, card);
  if (!result || result.ok || !result.waiting) {
    if (state.landWaits) writeJson(file, { ...state, landWaits: undefined });
    return;
  }
  // Waits too far apart, say across days the watcher was stopped, are counted afresh.
  const earlier = state.landWaits && o.now() - (state.landWaits.last ?? state.landWaits.since) <= UPKEEP_FAILING_MS
    ? state.landWaits : undefined;
  const waits = { count: (earlier?.count ?? 0) + 1, since: earlier?.since ?? o.now(), last: o.now() };
  writeJson(file, { ...state, landWaits: waits });
  if (waits.count < UPKEEP_TRIES || o.now() - waits.since < UPKEEP_FAILING_MS) return;
  const over = `landing waited ${waits.count} times over ${Math.round((o.now() - waits.since) / 60_000)} minutes`;
  await ctx.board.moveCard(card.id, COLUMN.blocked, redact(`Needs you: ${over}; the last try: ${result.reason}. `
    + 'Fix the cause, then move the card to Ready.', o.secrets()));
  await ctx.board.unlabel(card.id, LABEL.readyToLand);
  writeJson(file, { ...state, landWaits: undefined });
  o.post(`${card.ticket} watch: blocked — ${over}`);
}

// What a land's time entry says, or null for one that never really ran (skipped, or waiting on GitHub).
function landingOutcome(result?: { ok: boolean; reason?: string; skip?: boolean; aborted?: boolean } | null) {
  if (!result || result.skip) return null;
  if (result.aborted) return 'stopped with the watcher';
  return result.ok ? 'landed' : `failed: ${result.reason}`;
}

async function landAll(o: CycleOptions, m: Memo, ctx: Ctx) {
  const prs = prStore(o.paths.prs);
  for (const card of ctx.cards.filter((c) => c.type !== null && c.labels.includes(LABEL.readyToLand))) {
    if (o.signal?.aborted) return;
    let logged = false;
    const log = async (start: number, how: string) => {
      logged = true;
      await logTime(o, m, ctx, card, start, o.now(), landingEntry(how));
    };
    try {
      const target = baseOf(o, ctx, card);
      const landStart = o.now();
      setCurrent(o, m, { ticket: card.ticket, phase: 'land', startedAt: new Date(landStart).toISOString() });
      const result = await o.land({
        card, board: ctx.board, clone: ctx.clone, host: ctx.host, target, projectId: ctx.projectId, prs,
        sessions: loadCardState(o, card).sessions, version: m.version,
        home: o.home, events: o.post, signal: o.signal, env: o.env, killGraceMs: o.limits.killGraceMs,
      }).catch(async (err) => {
        await log(landStart, `failed: ${firstLine(err)}`);
        throw err;
      });
      ctx.dirty = true;
      const how = landingOutcome(result);
      if (how) await log(landStart, how);
      if (o.signal?.aborted) return;
      if (!result || result.ok || !result.aborted) await landWaited(o, ctx, card, result);
      const after = await ctx.board.getCard(card.id);
      // A land that went to Blocked (a Claude config change, say, or landWaited) spends no fix round; leaving Blocked
      // resets it.
      if (after.column === COLUMN.blocked) {
        markBlocked(o, card);
        await handBack(o, ctx, after);
      }
      const failed = result && !result.ok && !result.aborted && !result.skip;
      if (failed && after.column === COLUMN.inProgress) {
        await watcherFixRound(o, ctx, after, result.reason ? `land failed: ${result.reason}` : 'land failed');
      }
    } catch (err) {
      ctx.dirty = true;
      o.post(`watch: note — landing ${card.ticket} failed: ${firstLine(err)}`);
    } finally {
      setCurrent(o, m, null);
    }
    if (logged && !o.signal?.aborted) await refreshTimeAndCost(o, m, ctx, card);
  }
}

const hasPrLine = (card: Card) => /^PR: /m.test(card.description);

async function openProjectPrFor(o: CycleOptions, m: Memo, ctx: Ctx, initiative: Card) {
  try {
    const branch = projectBranchOf(o, ctx, initiative);
    if (!branch) {
      o.noteOnce(`watch: note — ${initiative.ticket} is wrapped, but ${ctx.host.repo} has no project branch for it`);
      return;
    }
    const pr = await openProjectPr({ initiative, board: ctx.board, host: ctx.host, branch, prs: prStore(o.paths.prs),
      projectId: ctx.projectId, sessions: loadCardState(o, initiative).sessions, version: m.version });
    o.post(`${initiative.ticket} watch: project PR — ${pr.url}`);
    ctx.dirty = true;
  } catch (err) {
    o.post(`watch: note — opening the project PR for ${initiative.ticket} failed: ${firstLine(err)}`);
  }
}

async function projectPrs(o: CycleOptions, m: Memo, ctx: Ctx) {
  const wrapped = ctx.cards.filter((c) => c.type === 'initiative' && c.column !== COLUMN.done
    && c.labels.includes(LABEL.wrapped) && !hasPrLine(c));
  for (const initiative of wrapped) await openProjectPrFor(o, m, ctx, initiative);
}

const sortByCreated = (comments: Comment[]) =>
  [...comments].sort((a, b) => (Date.parse(a.createdAt as string) || 0) - (Date.parse(b.createdAt as string) || 0));
const quoted = (text: string) => text.split('\n').map((l) => `> ${l}`).join('\n');

// Done-card comments after "Moved to Done" are follow-ups; one known Done card is re-read per cycle to spare the
// rate limit.
async function followUps(o: Options, ctx: Ctx) {
  const state = loadBoardState(o, ctx);
  const handled = new Set(state.handledComments ?? []);
  const known = new Set(state.doneCards ?? []);
  const done = ctx.cards.filter((c) => c.column === COLUMN.done && c.type !== null && c.type !== 'initiative');
  const fresh = done.filter((c) => !known.has(c.id));
  const old = done.filter((c) => known.has(c.id));
  const cursor = state.scanCursor ?? 0;
  const toRead = [...fresh, ...(old.length ? [old[cursor % old.length]] : [])];
  const save = () => saveBoardState(o, ctx, {
    ...loadBoardState(o, ctx), handledComments: [...handled], doneCards: [...known],
    scanCursor: old.length ? (cursor + 1) % old.length : 0,
  });

  for (const card of toRead) {
    const comments = sortByCreated(await ctx.board.comments(card));
    if (!known.has(card.id)) {
      const doneAt = comments.findLastIndex((c) => movedTo(c.content) === COLUMN.done);
      for (const c of doneAt >= 0 ? comments.slice(0, doneAt) : comments) handled.add(c.id);
      known.add(card.id);
      save();
    }
    for (const c of comments) {
      const text = String(c.content ?? '').trim();
      if (handled.has(c.id) || isTemperComment(text) || !text) continue;
      const gist = text.split('\n')[0].slice(0, 60);
      const made = await ctx.board.createCard({
        type: 'improvement',
        title: `Follow-up to ${card.ticket}: ${gist}`,
        description: `From a comment on ${card.ticket} (${card.title}):\n\n${quoted(text)}`,
        column: COLUMN.backlog,
      });
      await ctx.board.link(card.id, made.id, 'blocks');
      handled.add(c.id);
      ctx.dirty = true;
      save();
    }
  }
  save();
}

// Land rolls an epic up to Testing after its last story; this catches Spikes and hand moves.
async function rollUps(ctx: Ctx) {
  for (const epic of ctx.cards.filter((c) => c.type === 'epic')) {
    const children = ctx.cards.filter((c) => c.parentId === epic.id);
    const to = epicRollUp(epic, children);
    if (!to) continue;
    ctx.dirty = true;
    if (to === COLUMN.testing) await ctx.board.moveCard(epic.id, COLUMN.testing, 'Every child card is Done');
    else if (to === COLUMN.done) {
      await ctx.board.moveCard(epic.id, COLUMN.done, 'Every child card is Done; one child, so no whole-flow cycle');
    } else await ctx.board.moveCard(epic.id, to, `Rolled up: #${(firstStarted(children) as Card).number} has started`);
  }
}

async function rollUpStart(ctx: Ctx, card: Card) {
  if (!card.parentId || card.type === 'epic' || card.type === 'initiative') return;
  const parent = ctx.cards.find((c) => c.id === card.parentId);
  // The card about to start is enough to roll its epic up.
  const to = epicRollUp(parent, [{ ...card, column: COLUMN.inProgress }]);
  if (to) await ctx.board.moveCard((parent as Card).id, to, `Rolled up: #${card.number} has started`);
}

// Safety Net's package and rules must be in place before any card session: without its rules the session would
// run with no push ban. Tried again each cycle while it fails, and said once.
function safetyNetReady(o: Options, m: Memo) {
  if (m.safetyNet) return true;
  try {
    const pkgDir = ensureSafetyNet({ stateDir: o.paths.state, ...(o.npm ? { npm: o.npm } : {}) });
    writeSafetyNetConfig({ dir: o.paths.safetyNet, keyFile: keyFilePath(o.home), botFile: botFilePath(o.home), stateDir: o.paths.state,
      mirrorsDir: mirrorsDir(o.home), trashDir: trashDir(o.home), home: o.home });
    m.safetyNet = pkgDir;
    m.safetyNetProblem = null;
    return true;
  } catch (err) {
    const why = `no card session can start: ${firstLine(err)}`;
    if (m.safetyNetProblem !== why) o.post(`watch: waiting — ${why}`);
    m.safetyNetProblem = why;
    return false;
  }
}

// A card session's settings, env, context and pid files are named by its ticket; the wrappers are shared.
const cardSettingsPath = (o: Options, ticket: string) => path.join(o.paths.cards, `${ticket}.settings.json`);
const cardPidFile = (o: Options, ticket: string) => path.join(o.paths.cards, `${ticket}.pid`);

function writeCardSettings(o: Options, m: Memo, ctx: Ctx, card: Card) {
  return writeSessionSettings({
    out: cardSettingsPath(o, card.ticket), clone: ctx.clone, projectId: ctx.projectId, kaneoUrl: o.kaneo.url,
    composeProject: composeProjectFor(card.ticket, 'card'), stateDir: o.paths.state, mirrorsDir: mirrorsDir(o.home),
    trashDir: trashDir(o.home), protectedDirs: [wrapperDir(o.home), hooksDir(o.home)],
    safetyNet: { dir: o.paths.safetyNet, pkgDir: m.safetyNet as string }, keyFile: keyFilePath(o.home),
    botFile: botFilePath(o.home),
  });
}

// Wrappers call the watcher's Node by absolute path: a version manager's per-shell dir can disappear.
function writeWrappers(o: Options) {
  const dir = wrapperDir(o.home);
  mkdirSync(dir, { recursive: true });
  for (const name of ['temper-board', 'temper-gates', 'temper-review-plan']) {
    const file = path.join(dir, name);
    writeFileSync(file, `#!/bin/sh\nexec ${nodeCommand(path.join(o.pluginDir, 'bin', name))} "$@"\n`);
    chmodSync(file, 0o755);
  }
  return dir;
}

// git runs these as the session's children, with TEMPER_CARD and TEMPER_SESSION_ID in their env.
const writeHooks = (o: Options) => writeCardHooks(hooksDir(o.home),
  { commitMsg: nodeCommand(path.join(o.pluginDir, 'bin', 'temper-commit-msg')) });

// A resume touches neither the card's worktree nor .git/worktrees, which cards can write: the resumed
// session discards its own uncommitted work, and prunes a stale entry itself (skills/card).
function sayResume(o: Options, ctx: Ctx, card: Card, branch: string | undefined) {
  const at = () => safeGit(ctx.clone, ['rev-parse', '--short', `refs/heads/${branch}`]);
  o.post(`${card.ticket} watch: resume — ${branch ? `resuming from branch ${branch} at ${at()}` : 'no branch yet'}`);
}

async function reapLeftovers(o: Options) {
  const dir = o.paths.cards;
  const pidFiles = existsSync(dir)
    ? readdirSync(dir).filter((f) => f.endsWith('.pid')).sort().map((f) => path.join(dir, f))
    : [];
  for (const file of pidFiles) {
    const found = await reapLeftover(file, o.limits.killGraceMs);
    if (found?.stopped) o.post('watch: stopped a leftover card session');
    else if (found) {
      o.post(`watch: note — ${path.relative(o.paths.state, file)} names process ${found.pgid}, `
        + "which can't be shown to be a card session; left it running");
    }
  }
}

const runIncus = (o: Options) => runProgram(withoutSecrets(o.env), CONTAINER_RUN_MS);

async function deleteContainers(o: Options) {
  try {
    const { deleted, failed } = await removeLeftovers(runIncus(o));
    if (deleted.length) {
      o.post(`watch: deleted ${deleted.length} card container${deleted.length === 1 ? '' : 's'} that a killed watcher left`);
    }
    for (const { name, why } of failed) o.post(`watch: note — could not delete the card container ${name}: ${why}`);
  } catch (err) {
    o.post(`watch: note — could not look for card containers that a killed watcher left: ${firstLine(err)}`);
  }
}

// What can't be deleted must not keep the watcher from starting.
async function deleteLeftovers(o: Options) {
  let problems: Awaited<ReturnType<typeof clearScratch>>['problems'] = [];
  try {
    const found = await clearScratch(o.home);
    problems = found.problems;
    if (found.deleted) {
      o.post(`watch: deleted ${found.deleted} scratch clone${found.deleted === 1 ? '' : 's'} that a killed watcher left`);
    }
  } catch (err) {
    o.post(`watch: note — could not look for scratch clones that a killed watcher left: ${firstLine(err)}`);
  }
  for (const { dir, err } of problems) {
    o.post(`watch: note — could not delete ~/${path.relative(o.home, dir)}: ${firstLine(err)}`);
  }
}

// The card's branch head, read in the clone: never git inside the card's worktree.
async function headOf(ctx: Ctx, ticket: string): Promise<string | null> {
  try {
    const [branch, other] = ticketBranches(ctx.clone, ticket);
    if (!branch || other) return null;
    return (await runGitAsync(['-C', ctx.clone, 'rev-parse', `refs/heads/${branch}`])).trim();
  } catch { return null; }
}

// Undefined for a card deleted from the board.
async function endState(ctx: Ctx, card: Card) {
  const cards = await ctx.board.listCards();
  const after = cards.find((c) => c.id === card.id);
  return after && { ended: hasEnded(after, cards), column: after.column };
}

// Every move posts a `Moved to` comment: reading those, not polling the column, catches a bounce between ticks. A
// move is progress; an epic sent back from Testing (its whole-flow cycle failed) is a fix round, and `over` is the
// first one past the budget.
async function watchMoves(o: Options, ctx: Ctx, card: Card, state: CardState): Promise<Moves> {
  const seen = new Set((await ctx.board.comments(card)).map((c) => c.id));
  const before = new Set(seen);
  let column = card.column;
  const watch: Moves = {
    over: null,
    async checkResult() {
      const posted = sortByCreated(await ctx.board.comments(card)).filter((c) => !before.has(c.id));
      return posted.map((c) => checkResult(c.content)).filter(Boolean).at(-1) ?? null;
    },
    async read() {
      let moved = false;
      for (const c of sortByCreated(await ctx.board.comments(card))) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        const to = movedTo(c.content);
        if (!to) continue;
        moved = true;
        if (card.type === 'epic' && column === COLUMN.testing && to === COLUMN.inProgress) {
          watch.over ??= addFixRound(o, card, state);
        }
        column = to;
      }
      return moved;
    },
  };
  return watch;
}

// The card session's only global git config: the user's identity, and no credential helper that would hand it the
// watcher's GitHub token.
function writeCardGitConfig(o: Options) {
  const get = (key: string) => globalGitConfig(key, o.env);
  const quote = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const lines = ['name', 'email'].map((k) => [k, get(`user.${k}`)]).filter(([, v]) => v)
    .map(([k, v]) => `\t${k} = ${quote(v)}\n`);
  const file = path.join(o.paths.state, 'card.gitconfig');
  mkdirSync(o.paths.state, { recursive: true });
  writeFileSync(file, lines.length ? `[user]\n${lines.join('')}` : '');
  return file;
}

type Spawn = { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv };

// Only the user's settings and the generated ones: a project's .claude/settings.json or .mcp.json, which a landed card
// could have changed, would run its hooks and servers.
const claudeArgs = (prompt: string, run: CardRun, settings: string[]) => ['-p', prompt,
  '--session-id', run.sessionId, ...settings, '--setting-sources', 'user', '--strict-mcp-config', '--permission-mode',
  'bypassPermissions', '--output-format', 'stream-json', '--verbose'];

function onVm(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, prompt: string, run: CardRun, keyFile: string): Spawn {
  const { settingsPath, envFile } = writeCardSettings(o, m, ctx, card);
  const wrappers = writeWrappers(o);
  // No Kaneo key in the session's environment, where /proc/<pid>/environ would show it: temper-board reads the
  // session's own key file.
  return {
    command: o.claude, args: [...claudeArgs(prompt, run, ['--settings', settingsPath]), '--plugin-dir', o.pluginDir], cwd: ctx.clone,
    env: {
      ...withoutSecrets(o.env), PATH: `${wrappers}:${o.env.PATH ?? ''}`, TEMPER_KANEO_PROJECT: ctx.projectId,
      TEMPER_CARD: card.ticket, CLAUDE_ENV_FILE: envFile, GIT_CONFIG_GLOBAL: writeCardGitConfig(o),
      GIT_CONFIG_NOSYSTEM: '1', ...cardHookEnv(writeHooks(o)), TEMPER_KANEO_KEY_FILE: keyFile,
      TEMPER_SESSION_ID: run.sessionId,
    },
  };
}

// The session runs on the VM through `incus exec`.
async function inContainer(o: Options, ctx: Ctx, card: Card, prompt: string, run: CardRun,
  { name, base, branch }: { name: string; base: string; branch?: string }): Promise<Spawn> {
  const tmpDir = path.join(o.paths.cards, `${card.ticket}.container`);
  mkdirSync(tmpDir, { recursive: true });
  const { command, args } = await prepare(runIncus(o), { name, ticket: card.ticket, limits: o.sandboxLimits,
    pause: o.sleep, pluginDir: o.pluginDir, clone: ctx.clone, main: ctx.main, base, branch, remote: ctx.host.remote,
    tmpDir, sessionId: run.sessionId, claudeArgs: claudeArgs(prompt, run, []) });
  return { command, args, cwd: o.paths.cards, env: withoutSecrets(o.env) };
}

function startCard(o: CycleOptions, m: Memo, card: Card, run: CardRun, state: CardState, how: Spawn) {
  const session = startSession({
    ...how, pidFile: cardPidFile(o, card.ticket),
    stderrLog: path.join(o.paths.cards, `${card.ticket}.stderr.log`), secrets: o.secrets,
    killGraceMs: o.limits.killGraceMs,
    onLine: (text: string) => {
      const parsed = parseStreamLine(text, card.ticket);
      if (parsed.activity) run.lastProgress = o.now();
      for (const line of parsed.lines) {
        o.post(line);
        run.lastLine = redact(line, o.secrets());
        const checked = line.match(CHECK_VERDICT_LINE);
        if (checked) run.verdictLine = redact(checked[1], o.secrets());
        if (!PROGRESS_LINE.test(line)) continue;
        run.lastProgress = o.now();
        run.lastLineAt = run.lastProgress;
        run.quietPostedAt = null;
        if (FIX_LINE.test(line)) run.over ??= addFixRound(o, card, state);
        // A line that comes after the session was reaped must not bring `current` back.
        if (m.current?.ticket !== card.ticket) continue;
        setCurrent(o, m, { ...m.current, phase: line.split(' ')[1].replace(/:$/, '') });
      }
      if (parsed.usage) run.usage = parsed.usage;
      if (parsed.done) run.result = parsed.done;
      if (parsed.versions) run.versions = parsed.versions;
    },
  });
  run.started = o.now();
  run.lastProgress = run.started;
  run.lastLineAt = run.started;
  return session;
}

async function supervise(o: Options, ctx: Ctx, { card, session, run, moves }: Job, head: string | null) {
  const aborted = new Promise<void>((resolve) => {
    if (o.signal?.aborted) resolve();
    o.signal?.addEventListener('abort', resolve as () => void, { once: true });
  });
  while (!session.exit) {
    await Promise.race([session.exited, aborted, o.sleep(o.limits.tickMs)]);
    if (session.exit) break;
    if (o.signal?.aborted) { await session.stop(); break; }
    await o.keys?.maybeSwapSessionKey(run.sessionId);
    await o.keys?.maybeSwapWatcherKey();
    // A container's commits are not in the clone.
    const nowHead = containersOn(o) ? null : await headOf(ctx, card.ticket);
    if (nowHead && nowHead !== head) { head = nowHead; run.lastProgress = o.now(); }
    if (await moves.read().catch(() => false)) run.lastProgress = o.now();
    const t = o.now();
    const over = run.over ?? moves.over
      ?? (o.limits.stallMs !== null && t - (run.lastProgress as number) > o.limits.stallMs ? `stall ${formatLimit(o.limits.stallMs)}` : null);
    if (over) { await session.stop(); return over; }
    // Only the session's own lines count as progress: this one moves no stall clock and no phase.
    if (!session.exit && t - Math.max(run.lastLineAt as number, run.quietPostedAt ?? 0) >= o.limits.quietMs) {
      o.post(quietLine(o, card, run));
      run.quietPostedAt = t;
    }
    if (card.type === 'initiative') continue;
    // A session kept open after its card's end state (a background agent it never stopped) is stopped.
    const ended = await endState(ctx, card).then((e) => e?.ended, () => undefined) ?? run.endedAt !== null;
    run.endedAt = ended ? (run.endedAt ?? t) : null;
    if (run.endedAt !== null && o.now() - run.endedAt >= o.limits.endGraceMs) {
      run.endStopped = true;
      o.post(`${card.ticket} watch: ended — stopped the session ${formatLimit(o.limits.endGraceMs)} after the `
        + "card's end state");
      await session.stop();
      return null;
    }
  }
  return null;
}

function account(o: Options, card: Card, state: CardState, ms: number, usage: Usage | null) {
  state.elapsedMs += ms;
  state.tokens.input += usage?.input_tokens ?? 0;
  state.tokens.output += usage?.output_tokens ?? 0;
  state.costUsd = (state.costUsd ?? 0) + (usage?.cost_usd ?? 0);
  writeJson(cardFile(o, card.ticket), state);
}

// Why the card goes to Blocked after its session, or null when the session left it where it should.
async function verdict(o: Options, ctx: Ctx, { card, session, run }: Job, over: string | null) {
  if (over) return `budget exceeded — ${over}`;
  // The watcher stopped it, so its exit says nothing about the card.
  if (run.endStopped && (await endState(ctx, card))?.ended) return null;
  const { exit } = session as { exit: NonNullable<Session['exit']> };
  if (!run.result && exit.code !== 0) {
    const stderr = session.lastStderrLine();
    const said = stderr ? ` — stderr: ${redact(stderr, o.secrets()).slice(0, 200)}` : '';
    return `card session exited ${exit.code ?? exit.signal}${said}`;
  }
  if (run.result && !run.result.exitOk) return `card session exited ${exit.code ?? exit.signal} with an error result`;
  if (card.type === 'initiative') return null;
  // A session that ends normally must leave its card in an end state, or nothing would ever pick it up again.
  const after = await endState(ctx, card);
  return !after || after.ended ? null : `card session ended at ${after.column}`;
}

const CHECK_VERDICT_LINE = /\bcheck: verdict — (.*)$/;

function sessionChanges(o: Options, ctx: Ctx, ticket: string, startHead: string | null, base?: string) {
  try {
    const [branch] = ticketBranches(ctx.clone, ticket);
    if (!branch) return { commits: [], files: [] };
    const end = `refs/heads/${branch}`;
    const from = startHead ?? ['refs/remotes/origin/' + base, base as string]
      .map((ref) => { try { return safeGit(ctx.clone, ['merge-base', ref, end]).trim(); } catch { return null; } })
      .find(Boolean);
    if (!from) return { commits: [], files: [] };
    const commits = safeGit(ctx.clone, ['log', '--format=%h%x00%s', `${from}..${end}`]).split('\n').filter(Boolean)
      .map((l) => { const [sha, title] = l.split('\0'); return { sha, title }; });
    const files = safeGit(ctx.clone, ['diff', '--name-only', from, end]).split('\n').filter(Boolean);
    return { commits, files };
  } catch { return { commits: [], files: [] }; }
}

// How a session ended: `last` is its card afterwards, `why` the reason it was Blocked, `over` the budget it went over.
type Outcome = {
  last?: Card | null; why?: string | null; over?: string | null; exit?: Session['exit']; stopped?: boolean;
};

function sessionOutcome({ last, why, over, exit, stopped }: Outcome) {
  if (stopped) return 'stopped';
  if (over) return /^stall/.test(over) ? 'stalled' : 'over budget';
  if (why) return /^card session exited/.test(why) ? `crashed — ${exit?.code ?? exit?.signal}` : `Blocked — ${why}`;
  if (last?.labels?.includes(LABEL.readyToLand)) return 'ready to land';
  if (last?.column === COLUMN.done) return 'Done';
  return last?.column ?? 'ended';
}

type Kept = { file?: string; note?: string } | null;

// The VM's copy of the session's transcript, kept for ever: its path, a note why there is none, or null for none.
function keepSessionTranscript(o: Options, card: Card, run: CardRun): Kept {
  const from = findTranscript(o.env.HOME ?? o.home, run.sessionId, o.env);
  if (!from) return null;
  try {
    return { file: keepTranscript({ from, stateDir: o.paths.state, ticket: card.ticket, sessionId: run.sessionId }) };
  } catch (err) {
    o.post(`${card.ticket} watch: note — transcript not kept: ${firstLine(err)}`);
    return { note: `not kept — ${firstLine(err)}; Claude's copy is at ${from}` };
  }
}

// Uploaded redacted to the card, in parts if need be. A failure is only noted: the transcript never holds up a card.
async function uploadTranscript(o: Options, ctx: Ctx, card: Card, kept: Kept): Promise<Transcript | null> {
  if (!kept?.file) return kept as Transcript | null;
  try {
    const parts = uploadParts({ file: kept.file, secrets: o.secrets(), limit: o.limits.uploadLimitBytes });
    const links: { name: string; url: string }[] = [];
    for (const part of parts) links.push({ name: part.name, url: (await ctx.board.upload(card.id, part)).url });
    return { links };
  } catch (err) {
    const reason = redact(firstLine(err), o.secrets());
    o.post(`${card.ticket} watch: note — transcript not uploaded: ${reason}`);
    return { note: `not uploaded — ${reason}; kept on the VM at ${kept.file}` };
  }
}

// One line in sessions.jsonl. A failure is only noted: the log never holds up a card.
function logSession(o: Options, ctx: Ctx, card: Card, run: CardRun,
  { temper, ms, outcome }: { temper: string | null; ms: number; outcome: string }) {
  try {
    appendSession({ at: new Date(o.now()).toISOString(), repo: ctx.host.repo, ticket: card.ticket, type: card.type ?? null,
      session: run.sessionId, temper, minutes: Math.round(ms / 60_000), outcome, tokens: run.usage?.models ?? {},
      costUsd: run.usage?.cost_usd ?? null }, { home: o.home, secrets: o.secrets() });
  } catch (err) {
    o.post(`${card.ticket} watch: note — session log not written: ${redact(firstLine(err), o.secrets())}`);
  }
}

// Regular files only, by lstat.
function treeBytes(file: string): number {
  const regular = (f: string) => {
    const st = lstatSync(f, { throwIfNoEntry: false });
    return st?.isFile() ? st.size : 0;
  };
  const dir = path.join(path.dirname(file), path.basename(file, '.jsonl'), 'subagents');
  let total = regular(file);
  if (lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) for (const name of readdirSync(dir)) total += regular(path.join(dir, name));
  return total;
}

// The session's final agent tree, or null with no session file (the sandbox). Never throws: a tree that can't be
// read or drawn is a note. The long-running watcher keeps no tree cache.
function sessionTree(o: Options, run: CardRun): TreeText | null {
  try {
    const file = findTranscript(o.env.HOME ?? o.home, run.sessionId, o.env);
    if (!file) return null;
    const bytes = treeBytes(file);
    if (bytes > o.limits.treeLimitBytes) return { note: `session too large to draw (${Math.round(bytes / 1024 / 1024)} MB)` };
    const tree = readTree(file);
    if (tree.agents === 0) return null; // the root's own `now:` line alone is no tree
    return { lines: drawTree(tree, { now: o.now(), finished: true, maxLines: 100 }) };
  } catch (err) {
    return { note: redact(firstLine(err), o.secrets()) };
  } finally {
    clearTreeCache();
  }
}

// The line the watcher posts while a session is quiet: the deepest running agent's open call, or `still working`.
// Never throws, and leaves no tree cache behind: it runs inside supervise.
function quietLine(o: Options, card: Card, run: CardRun): string {
  const step = run.lastLine?.slice(card.ticket.length + 1).split(' — ')[0] ?? 'card: session';
  const minutes = (since: number) => Math.max(0, Math.round((o.now() - since) / 60000));
  const working = `${card.ticket} ${step} — still working (${minutes(run.lastLineAt as number)} min since last line)`;
  try {
    const file = findTranscript(o.env.HOME ?? o.home, run.sessionId, o.env);
    if (!file || treeBytes(file) > o.limits.treeLimitBytes) return working;
    const now = deepestCall(readTree(file).root)?.now;
    if (!now) return working;
    let call = now.call.split('\n')[0] ?? '';
    if (call.length > 60) call = `${call.slice(0, 59)}…`;
    return `${card.ticket} ${step} — still running: ${call} (${minutes(now.since)} min)`;
  } catch {
    return working;
  } finally {
    clearTreeCache();
  }
}

// An `Agent …` call only waits on its child, so the child's own call is the one named.
function deepestCall(node: AgentNode): { now: NowCall; depth: number } | null {
  if (node.depth > 0 && node.status !== 'running') return null;
  let best = node.now && !node.now.call.startsWith('Agent ') ? { now: node.now, depth: node.depth } : null;
  for (const child of node.children) {
    const found = deepestCall(child);
    if (found && (!best || found.depth > best.depth)) best = found;
  }
  return best;
}

// The commented verdict wins over the progress line.
async function postSessionComment(o: Options, ctx: Ctx, { card, run, checked, state, last, why, over, exit, stopped, base, ms,
  transcript, versions, temper, warning }: Outcome & {
  card: Card; run: CardRun; checked: Promise<string | null>; state: CardState; base?: string; ms: number; transcript: Transcript | null;
  versions: string; temper: string | null; warning: string | null;
}) {
  const { commits, files } = sessionChanges(o, ctx, card.ticket, run.startHead, base);
  const commented = await checked;
  const outcome = sessionOutcome({ last, why, over, exit, stopped });
  logSession(o, ctx, card, run, { temper, ms, outcome });
  const text = sessionComment({
    sessionId: run.sessionId, outcome, ms, usage: run.usage,
    fixRound: state.fixRounds, fixRounds: o.limits.fixRounds, versions, warning, commits, files,
    verdictLine: commented ? redact(commented, o.secrets()) : run.verdictLine,
    keys: run.keys ?? [], transcript, tree: sessionTree(o, run),
  });
  await ctx.board.comment(card.id, redact(text, o.secrets()));
}

// Claims the card (Ready to In Progress) and runs its session in the clone. `resume` is decided here for a card
// picked from the board; the Initiative's sessions say it. Returns the update warning its comments
// carry, or null when they were not written: no session started, the watcher is stopping, or the card was deleted.
async function runCard(o: CycleOptions, m: Memo, ctx: Ctx, given: Card,
  { base, resume }: { base?: string; resume?: boolean } = {}): Promise<{ warning: string | null } | null> {
  const contained = containersOn(o);
  if (contained) o.post(`${given.ticket} ${SANDBOX_UNFINISHED_WARNING}`);
  let card = given;
  const isInitiative = card.type === 'initiative';
  const branches = isInitiative ? [] : ticketBranches(ctx.clone, card.ticket);
  if (branches.length > 1) {
    await block(o, ctx, card, `several branches for ${card.ticket}: ${branches.join(', ')}`, false);
    return null;
  }
  const state = loadCardState(o, card);
  writeJson(cardFile(o, card.ticket), state);
  const spent = costOver(o, state);
  if (spent) {
    await block(o, ctx, card, `budget exceeded — ${spent}`, false);
    return null;
  }
  const resuming = resume ?? (card.column === COLUMN.inProgress || branches.length === 1);
  if (card.column === COLUMN.ready) {
    await ctx.board.moveCard(card.id, COLUMN.inProgress, 'Claimed: the watcher is building it');
    card = { ...card, column: COLUMN.inProgress };
    await assignBot(o, ctx, card);
  }
  if (resuming && !isInitiative) sayResume(o, ctx, card, branches[0]);
  const prompt = `/temper:card ${card.ticket}${resuming ? ' resume' : ''} base=${base}`;

  const moves = await watchMoves(o, ctx, card, state);
  const run: CardRun = { started: null, lastProgress: null, lastLine: null, lastLineAt: null, quietPostedAt: null,
    usage: null, versions: null, result: null,
    endedAt: null, endStopped: false, over: null, sessionId: randomUUID(), keys: null, startHead: null, verdictLine: null };
  state.sessions = [...(state.sessions ?? []), run.sessionId];
  writeJson(cardFile(o, card.ticket), state);
  // Ended once, as soon as the session is reaped or, after a crash or a stop, in the finally; `run.keys` keeps
  // every key the session held.
  let keyEnded: Promise<void> | null = null;
  const endKey = () => {
    keyEnded ??= o.keys.endSession(run.sessionId).then((records) => { run.keys = records; });
    return keyEnded;
  };
  let container: string | null = null;
  setCurrent(o, m, { ticket: card.ticket, phase: 'starting', startedAt: new Date(o.now()).toISOString() });
  readGithubTokens(o, m);
  try {
    let how: Spawn;
    if (contained) {
      // Named before the launch, so the finally deletes what a launch that failed part-way left.
      container = containerName(card.ticket, run.sessionId);
      try {
        how = await inContainer(o, ctx, card, prompt, run, { name: container, base: base as string, branch: branches[0] });
      } catch (err) {
        // A stop kills the incus client too: the card is left for the next watcher, as after any stop.
        if (!o.signal?.aborted) await block(o, ctx, card, firstLine(err), false);
        return null;
      }
      if (o.signal?.aborted) return null;
    } else {
      const { file } = await o.keys.sessionKey({ ticket: card.ticket, sessionId: run.sessionId,
        projectId: ctx.projectId });
      how = onVm(o, m, ctx, card, prompt, run, file);
    }
    const session = startCard(o, m, card, run, state, how);
    m.session = session;
    const job = { card, session, run, moves };
    const head = await headOf(ctx, card.ticket);
    run.startHead = head;
    const failed = await session.spawned;
    if (failed) m.session = null;
    if (failed && ['ENOENT', 'EACCES'].includes(failed.code as string)) throw new ClaudeMissing(`${how.command}: ${failed.code}`);
    let over = await supervise(o, ctx, job, head);
    await session.reap();
    if (!run.result) {
      try {
        const file = findTranscript(o.env.HOME ?? o.home, run.sessionId, o.env);
        run.usage = (file ? transcriptUsage(file) : null) ?? run.usage;
      } catch (err) {
        o.post(`${card.ticket} watch: note — tokens not read: ${redact(firstLine(err), o.secrets())}`);
      }
    }
    m.session = null;
    readGithubTokens(o, m);
    const ms = o.now() - (run.started as number);
    account(o, card, state, ms, run.usage);
    const checked = moves.checkResult().catch(() => null);
    await endKey();
    const warning = updatedWarning(o, m);
    const commentWarning = [contained && SANDBOX_UNFINISHED_WARNING, warning].filter(Boolean).join('\n') || null;
    const kept = keepSessionTranscript(o, card, run);
    // Stopped by a shutdown: said on the card before all else, with no upload, as the stop has a limit.
    const sayStopped = async () => {
      const transcript = kept?.file ? { note: `on the VM at ${kept.file}` } : kept as Transcript | null;
      await postSessionComment(o, ctx, { card, run, checked, state, stopped: true, base, ms, transcript,
        versions: versionsLine(m, run.versions), temper: m.version, warning: commentWarning })
        .catch((err) => o.post(`${card.ticket} watch: note — could not post the session comment: ${firstLine(err)}`));
    };
    over ??= run.over ?? moves.over;
    const isStopped = !!o.signal?.aborted && !over;
    if (isStopped) await sayStopped();
    if (!contained) removeComposeProject(composeProjectFor(card.ticket, 'card'), { env: o.env });

    let last: Card | null = null;
    let deleted = false;
    if (!o.signal?.aborted) {
      // A move is often a session's last act, seconds before it exits and before any tick.
      await moves.read().catch(() => false);
      const cards = await ctx.board.listCards().catch(() => null);
      last = cards?.find((c) => c.id === card.id) ?? null;
      deleted = !!cards && !last;
    }
    over ??= run.over ?? moves.over;
    if (deleted) {
      o.post(`${card.ticket} watch: note — deleted from the board during its session; nothing to Block or comment on`);
      logSession(o, ctx, card, run, { temper: m.version, ms, outcome: 'deleted' });
      return null;
    }
    // Logged before anything below can fail or return: a session that was stopped or Blocked took its time too.
    await logTime(o, m, ctx, card, run.started as number, (run.started as number) + ms, sessionEntry(run.usage));
    // A session may Block its own card: the user's move out of Blocked must still reset the budget.
    if (last?.column === COLUMN.blocked) {
      markBlocked(o, card);
      await handBack(o, ctx, card);
    }
    if (o.signal?.aborted && !over) {
      if (!isStopped) await sayStopped();
      return null;
    }

    const why = await verdict(o, ctx, job, over);
    if (why) await block(o, ctx, card, why, run.lastLine, warning);
    else {
      // Over the ceiling, a card that needs another session is Blocked now; one ready to land or Done is left to go
      // on, and is stopped before any later session.
      const cost = costOver(o, state);
      const needsNoSession = last && (last.labels.includes(LABEL.readyToLand) || last.column === COLUMN.done);
      if (cost && last && !needsNoSession && last.column !== COLUMN.blocked) {
        await block(o, ctx, card, `budget exceeded — ${cost}`, false, warning);
      }
    }
    const transcript = await uploadTranscript(o, ctx, card, kept);
    await postSessionComment(o, ctx, { card, run, checked, state, last, why, over, exit: session.exit, base, ms, transcript,
      versions: versionsLine(m, run.versions), temper: m.version, warning: commentWarning });
    return { warning };
  } finally {
    // Still there only when something above threw: no cycle may leave a session running behind it.
    if (m.session) {
      try {
        await m.session.stop();
        await m.session.reap();
        m.session = null;
      } catch (err) {
        o.post(`watch: note — cleaning up after ${card.ticket}'s session failed: ${firstLine(err)}`);
      }
    }
    await endKey();
    if (container) {
      await remove(runIncus(o), container).catch((err) =>
        o.post(`${card.ticket} watch: note — could not delete the container ${container}: ${firstLine(err)}`));
    }
    if (sessionGone(m)) setCurrent(o, m, null);
  }
}

// The wrap-up session writes the Initiative's wrap-up and labels it wrapped; its project PR follows at once. One run
// again (after a stall, say) is a resume, so it adds to the wrap-up and gap cards already there rather than
// making them twice.
async function wrapUp(o: CycleOptions, m: Memo, ctx: Ctx, initiative: Card, base: string) {
  const resume = /^##\s+Wrap-up\s*$/im.test(initiative.description ?? '') || existsSync(cardFile(o, initiative.ticket));
  const ended = await runCard(o, m, ctx, initiative, { base, resume });
  if (!ended || o.signal?.aborted) return;
  const after = await ctx.board.getCard(initiative.id);
  if (after.labels.includes(LABEL.wrapped)) {
    await openProjectPrFor(o, m, ctx, after);
  } else if (after.column !== COLUMN.blocked) {
    await block(o, ctx, initiative, 'the wrap-up session ended without labelling the Initiative wrapped', null,
      ended.warning);
  }
}

// The one session this cycle runs, in order: a due wrap-up, an Initiative fixing its project PR, then the next card
// across the boards. Returns whether anything ran.
async function buildOne(o: CycleOptions, m: Memo, ctxs: Ctx[]) {
  const prs = prStore(o.paths.prs);
  const startable = (c: Card) => c.column === COLUMN.inProgress && !c.labels.includes(LABEL.paused)
    && !c.labels.includes(LABEL.readyToLand);
  // Before the claim: Incus not ready, or a project branch that can't be made or pushed, leaves the card where it was.
  const baseFor = async (ctx: Ctx, card: Card) => {
    if (containersOn(o)) {
      const why = await incusNotReady(o);
      if (why) throw new WatchRefused(why);
    }
    const denied = permissionProblem(o, m, ctx.host, true);
    if (denied) {
      skip(o, m, ctx.projectId, ctx.name, denied);
      await notStarted(m, ctx.board, card, denied);
      return null;
    }
    try { return baseOf(o, ctx, card); } catch (err) {
      o.post(`watch: note — ${card.ticket} can't start: its base branch on ${ctx.host.repo}: ${firstLine(err)}`);
      return null;
    }
  };
  // After every session not stopped by a shutdown, the Initiative's time and cost is brought up to date.
  const run = (ctx: Ctx, card: Card, fn: () => Promise<unknown>) => onBoard(o, m, ctx, async () => {
    await fn();
    if (!o.signal?.aborted) await refreshTimeAndCost(o, m, ctx, card);
  });
  for (const ctx of ctxs) {
    const due = ctx.cards.find((c) => c.type === 'initiative' && startable(c) && !c.labels.includes(LABEL.wrapped)
      && wrapUpDue(ctx.cards, c));
    const base = due && await baseFor(ctx, due);
    if (base) return run(ctx, due, () => wrapUp(o, m, ctx, due, base));
  }
  for (const ctx of ctxs) {
    const fixing = ctx.cards.find((c) => c.type === 'initiative' && startable(c) && prs.get(c.id)?.phase === 'fixing');
    const base = fixing && await baseFor(ctx, fixing);
    if (base) return run(ctx, fixing, () => runCard(o, m, ctx, fixing, { base, resume: true }));
  }
  const picked = pickAcross(ctxs.map((c) => ({ projectId: c.projectId, cards: asPicked(o, c.cards) })), m.lastBoard);
  if (!picked) return false;
  m.lastBoard = picked.projectId;
  const ctx = ctxs.find((c) => c.projectId === picked.projectId) as Ctx;
  const base = await baseFor(ctx, picked.card);
  if (!base) return false;
  return run(ctx, picked.card, async () => {
    await rollUpStart(ctx, picked.card);
    await runCard(o, m, ctx, picked.card, { base });
  });
}

function sayIdle(o: Options, m: Memo, ctxs: Ctx[]) {
  if (m.idle) return;
  m.idle = true;
  const blocked = ctxs.flatMap((c) => c.cards).filter((c) => c.column === COLUMN.blocked).length;
  o.post(`watch: idle — ${blocked ? `${blocked} Blocked, ` : ''}nothing Ready`);
}

// The version on disk, when it isn't the one this watcher started with. One that can't be read (npm may be halfway
// through replacing it) is no change.
function newVersion(o: Options, m: Memo) {
  const onDisk = readVersion(o.pluginDir);
  return onDisk === m.version ? null : onDisk;
}

function updatedWarning(o: Options, m: Memo) {
  const to = newVersion(o, m);
  return to && `⚠ temper was updated from ${versionText(m.version)} to ${to} while this session was running, so it may `
    + 'have used files from both.';
}

const versionsLine = (m: Memo, v: Versions | null) => `temper ${versionText(m.version)}, `
  + `Claude Code ${versionText(v?.claude)}, Superpowers ${versionText(v?.superpowers)}, `
  + `Matt's skills ${versionText(v?.skills)}`;

function stopIfUpdated(o: Options, m: Memo) {
  const to = newVersion(o, m);
  if (!to) return;
  const changed = new VersionChanged(versionText(m.version), to);
  o.post(`watch: ${changed.message}, restarting`);
  throw changed;
}

// Whether the user or a command has paused the watcher. A waiting command takes `watcherPaused` as the word that no
// card session runs or will start, so it is written only here, and this is called only between card sessions.
function pausedNow(o: Options, m: Memo) {
  const pause = readPause(o.home);
  if (pause && pause.since !== m.watcherPaused?.since) {
    o.post(`watch: paused — by ${pause.by} since ${pause.since}; no card session starts`);
  }
  if (!pause && m.watcherPaused) o.post('watch: pause ended');
  m.watcherPaused = pause && { since: pause.since, idle: true };
  writeStatus(o, m);
  return !!pause;
}

async function cycle(o: CycleOptions, m: Memo) {
  o.noteOnce = (line: string) => {
    if (!m.noted.has(line)) o.post(line);
    m.noted.add(line);
  };
  if (!sessionGone(m)) throw new Error("the last card session's processes could not be stopped");
  const ctxs = await openBoards(o, m);
  m.ctxs = ctxs;
  const dropRefused = () => { for (const ctx of ctxs.filter((c) => c.refused)) ctxs.splice(ctxs.indexOf(ctx), 1); };
  const eachBoard = async (fn: (ctx: Ctx) => Promise<void>) => {
    for (const ctx of [...ctxs]) await onBoard(o, m, ctx, () => fn(ctx));
    dropRefused();
  };
  await eachBoard(async (ctx) => {
    noteUntyped(o, m, ctx.cards);
    resetAnswered(o, ctx.cards);
    await resumeInitiatives(ctx);
    await projectBlocks(o, ctx);
  });
  writeStatus(o, m);
  await upkeepAll(o, m, ctxs);
  dropRefused();
  await eachBoard(async (ctx) => {
    if (ctx.dirty) { await refresh(ctx); ctx.dirty = false; }
    await landAll(o, m, ctx);
    if (ctx.dirty) { await refresh(ctx); ctx.dirty = false; }
    await followUps(o, ctx);
    await rollUps(ctx);
    if (ctx.dirty) { await refresh(ctx); ctx.dirty = false; }
    await projectPrs(o, m, ctx);
    if (ctx.dirty) { await refresh(ctx); ctx.dirty = false; }
    await handBackLeftovers(o, ctx);
  });
  writeStatus(o, m);
  if (o.signal?.aborted) return 'idle';
  stopIfUpdated(o, m);
  if (pausedNow(o, m) || !safetyNetReady(o, m)) return 'idle';
  const ran = await buildOne(o, m, ctxs);
  dropRefused();
  if (!o.signal?.aborted) await eachBoard(async (ctx) => {
    await refresh(ctx);
    await handBackLeftovers(o, ctx);
  });
  writeStatus(o, m);
  if (ran) return 'ran';
  sayIdle(o, m, ctxs);
  return 'idle';
}

export async function runCycle(opts: WatchOptions) {
  const m = memoOf(opts);
  const o = resolveOptions(opts, m) as CycleOptions;
  const claude = claudeFor(o, opts.claude);
  if (claude) o.claude = claude;
  await startKeys(o, m);
  // A role changed since a check passed shows no 403 until the bot tries what it lost or gained: each new key asks
  // again.
  if (await o.keys.maybeSwapWatcherKey()) {
    for (const [workspaceId, known] of m.rights) if (known.result.ok) m.rights.delete(workspaceId);
  }
  await o.keys.maybeAcceptInvites(INVITE_CHECK_MS);
  const status = await cycle(o, m);
  if (status !== 'idle') m.idle = false;
  return status;
}

// Sleeps a back-off a poll at a time, so a pause or a new version is seen about as soon as when Kaneo answers.
async function backOff(o: Options, m: Memo, ms: number) {
  for (let left = ms; left > 0 && !o.signal?.aborted;) {
    if (sessionGone(m)) {
      stopIfUpdated(o, m);
      pausedNow(o, m);
    }
    const nap = Math.min(left, o.pollMs());
    await o.sleep(nap);
    left -= nap;
  }
}

export const UNSANDBOXED_WARNING = 'watch: warning — cards run unsandboxed: run the watcher only on a dedicated VM';
export const SANDBOX_NOT_BUILT =
  "the sandbox is set to incus, but the network wall and login proxy (TEMPER-1 step 3) aren't built yet: run temper sandbox off to run cards on the VM";
export const SANDBOX_UNFINISHED_WARNING = 'watch: warning — TEMPER_SANDBOX_UNFINISHED is set: cards run in containers '
  + 'with no network wall and no login proxy; for the step-2 live check only';
// An operator switch for the step-2 live check, past the refusal until the wall and proxy exist.
const containersOn = (o: Options) => o.sandbox === 'incus' && o.env.TEMPER_SANDBOX_UNFINISHED === '1';
// In container mode the claude that runs is the container's own.
const claudeFor = (o: Options, given?: string) => (containersOn(o) ? given : resolveClaude(given, o.env));
export class MacosRefused extends Error {
  constructor() { super(PLATFORM_REFUSAL); this.name = 'MacosRefused'; }
}

async function incusNotReady(o: Options) {
  const broken = (await checksFor('incus', runProgram(o.env), o.env)).filter((c) => c.result === 'broken');
  return broken.length
    ? `the sandbox is set to incus but isn't ready: ${broken.map((c) => c.found).join('; ')}. temper status says how to fix it`
    : null;
}

// Why no card may run with the sandbox set as it is, or null for "off". Strict: a value given past watch.json's own check
// is refused too, never taken for "off".
async function sandboxRefusal(o: Options): Promise<string | null> {
  const type: unknown = o.sandbox;
  if (!isSandboxType(type)) return `the sandbox is set to ${JSON.stringify(type)}, which isn't one of ${SANDBOX_TYPES_TEXT}`;
  switch (type) {
    case 'off':
      return null;
    case 'incus':
      return (await incusNotReady(o)) ?? (containersOn(o) ? null : SANDBOX_NOT_BUILT);
    default:
      return unhandled(type);
  }
}

// Waits before stopping, so systemd's restarts don't hammer Kaneo's sign-in.
async function refuse(o: Options, m: Memo, err: WatchRefused): Promise<void> {
  o.post(`watch: refused — ${err.message}`);
  await backOff(o, m, o.limits.refusalWaitMs);
  if (!o.signal?.aborted) stopFor(o, m, err);
}

// The last word on a pause written or cleared since the last cycle that got this far.
function stopFor(o: Options, m: Memo, err: Error): never {
  if (sessionGone(m)) pausedNow(o, m);
  throw err;
}

// A 401 means Kaneo no longer takes the watcher's key (it was deleted, or expired while the VM slept): one new key
// is tried before the watcher stops.
async function renewWatcherKey(o: Options, m: Memo) {
  o.post("watch: note — Kaneo rejected the watcher's key (401); signing in again for a new one");
  try {
    await (m.keys as KeyManager).renewWatcherKey();
  } catch (err) {
    if (o.signal?.aborted) return;
    stopFor(o, m, new Error(`Kaneo rejected the watcher's key, and a new one could not be made: ${(err as Error).message}`));
  }
}

// Retries for ever with backoff so an outage can't end an overnight run; only an unusable bot login, a watcher key
// Kaneo keeps rejecting, a missing claude or a new version on disk stops it.
export async function runWatcher(given: WatchOptions) {
  if ((given.platform ?? process.platform) === 'darwin') throw new MacosRefused();
  const opts = { ...given };
  const m = memoOf(opts);
  const o = resolveOptions(opts, m);
  opts.claude = claudeFor(o, given.claude);
  const holder = takeLock(o.paths.pid);
  if (holder) throw new Error(`a watcher is already running (pid ${holder})`);
  try {
    o.post(`watch: started — temper ${versionText(m.version)}`);
    const why = await sandboxRefusal(o);
    if (why) {
      await refuse(o, m, new WatchRefused(why));
      return;
    }
    if (containersOn(o)) {
      o.post(SANDBOX_UNFINISHED_WARNING);
      await deleteContainers(o);
    } else {
      o.post(UNSANDBOXED_WARNING);
    }
    await reapLeftovers(o);
    await deleteLeftovers(o);
    // Before Kaneo is asked anything: it may be refusing the sign-in, and a command may be waiting on the pause.
    pausedNow(o, m);
    // Any other failure here is tried again by the first cycle.
    await startKeys(o, m).catch((err) => (err instanceof WatchRefused ? refuse(o, m, err) : null));
    if (!o.signal?.aborted) safetyNetReady(o, m);
    let backoff = 0;
    let renewed = false;
    while (!o.signal?.aborted) {
      let status;
      try {
        status = await runCycle(opts);
        if (backoff) o.post('watch: resumed');
        backoff = 0;
        renewed = false;
      } catch (err) {
        if (o.signal?.aborted) return;
        if (err instanceof VersionChanged) throw err;
        if (err instanceof WatchRefused) { await refuse(o, m, err); return; }
        if ((err as KaneoError).status === 401) {
          if (renewed) stopFor(o, m, new Error("Kaneo rejected the watcher's key, and the new one made for it too"));
          renewed = true;
          await renewWatcherKey(o, m);
          continue;
        }
        if (err instanceof ClaudeMissing) stopFor(o, m, err);
        const reason = (err as Error).message.split('\n')[0];
        const what = isForbidden(err) ? `Kaneo refused a request (${reason})`
          : err instanceof KaneoError ? `Kaneo unreachable (${reason})` : `cycle failed (${reason})`;
        if (!backoff) o.post(`watch: waiting — ${what}`);
        backoff = backoff ? Math.min(backoff * 2, o.limits.backoffMaxMs) : o.limits.backoffMs;
        await backOff(o, m, backoff);
        continue;
      }
      // A cycle that ran a card goes straight on to the next.
      if (status !== 'ran') await o.sleep(o.pollMs());
    }
  } finally {
    await stopKeys(o, m);
    releaseLock(o.paths.pid);
  }
}
