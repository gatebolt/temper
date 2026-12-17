// One card session at a time, across every linked board.
import { checkResult, sessionComment } from './session-comment.mjs';
import {
  accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync,
  statSync, writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createBoard, isTemperComment, listLinkedProjects, movedTo, sameColumn, whoSaidGo, workspaceOwner,
} from './board.mjs';
import { appendEvent, redact } from './events.mjs';
import { MirrorRefusal, githubHost } from './githost/github.mjs';
import { KaneoError } from './kaneo.mjs';
import { BotLoginError } from './kaneo-auth.mjs';
import { cardHookEnv, writeCardHooks } from './card-hooks.mjs';
import { keyManager } from './keys.mjs';
import { KeyFileError, botFilePath, keyFilePath, readBotLogin, readKaneoKey } from './keyfile.mjs';
import { landCard, openProjectPr } from './land.mjs';
import { releaseLock, takeLock } from './loop-lock.mjs';
import { cloneDir, mirrorDir, hooksDir, mirrorsDir, statePaths, wrapperDir } from './paths.mjs';
import { PLATFORM_REFUSAL } from './preflight.cjs';
import { prStore } from './prs.mjs';
import { parseStreamLine } from './relay.mjs';
import { BOT_RIGHTS, checkRights } from './rights.mjs';
import {
  cloneProblem, distrustedConfig, globalGitConfig, runGit, runGitAsync, safeGit, ticketBranches, withoutSecrets,
  worktreesDirProblem,
} from './safe-git.mjs';
import { ensureSafetyNet, writeSafetyNetConfig } from './safety-net.mjs';
import { writeSessionSettings } from './settings.mjs';
import { nodeCommand } from './shell-words.mjs';
import { composeProjectFor, removeComposeProject } from './docker-cleanup.mjs';
import { reapLeftover, startSession } from './session.mjs';
import { KILL_GRACE_MS } from './reap.mjs';
import { landingEntry, sessionEntry, timeAndCostTable, withTimeAndCost } from './time-cost.mjs';
import { upkeepPr } from './upkeep.mjs';
import { UPLOAD_LIMIT, findTranscript, keepTranscript, uploadParts } from './transcripts.mjs';
import {
  COLUMN, LABEL, buildQueue, epicRollUp, firstStarted, hasEnded, isTicket, pickAcross, projectBlockMove, topOf,
  treeOf, wrapUpDue,
} from './workflow.mjs';

const ROOT = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..');
const DEFAULT_LIMITS = {
  stallMs: 1_200_000, fixRounds: 3, killGraceMs: KILL_GRACE_MS, endGraceMs: 60_000,
  backoffMs: 65_000, backoffMaxMs: 600_000, refusalWaitMs: 300_000,
};
const DEFAULT_SETTINGS = { cardCostLimitUsd: 25, uploadLimitBytes: UPLOAD_LIMIT };
// The shapes skills/card's progress and fix lines use, relayed with the ticket.
const PROGRESS_LINE = /^[A-Z][A-Z0-9-]*-\d+ [a-z][\w-]*: .+ — /;
export const FIX_LINE = /^[A-Z][A-Z0-9-]*-\d+ [a-z][\w-]*: fixes — round\b/;

// The bot login can't be used: the watcher says why, waits, and stops rather than act as anyone else.
export class WatchRefused extends Error {
  constructor(message) {
    super(message);
    this.name = 'WatchRefused';
  }
}

// Without claude no card can run, so the watcher stops instead of Blocking every card in turn.
export class ClaudeMissing extends Error {
  constructor(detail) {
    super('claude not found');
    this.name = 'ClaudeMissing';
    this.detail = detail;
  }
}

const executable = (file) => {
  try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; }
};

// An executable file, never a shell alias: the session is spawned without a shell.
export function resolveClaude(given, env = process.env) {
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

export function readWatchSettings({ home = os.homedir() } = {}) {
  const file = path.join(home, '.config', 'temper', 'watch.json');
  if (!existsSync(file)) return { ...DEFAULT_SETTINGS };
  let given;
  try {
    given = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`~/.config/temper/watch.json is not valid JSON: ${err.message}`);
  }
  const settings = { ...DEFAULT_SETTINGS, ...given };
  const limit = settings.cardCostLimitUsd;
  if (typeof limit !== 'number' || !(limit > 0)) {
    throw new Error('~/.config/temper/watch.json: cardCostLimitUsd must be a positive number of US dollars');
  }
  const upload = settings.uploadLimitBytes;
  if (typeof upload !== 'number' || !(upload > 0)) {
    throw new Error('~/.config/temper/watch.json: uploadLimitBytes must be a positive number of bytes');
  }
  return settings;
}

const firstLine = (err) => String(err?.stderr || err?.message || err).trim().split('\n')[0];
const memos = new WeakMap();

function abortableSleep(signal) {
  return (ms) => new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); }
    signal?.addEventListener('abort', done, { once: true });
  });
}

function resolveOptions(opts, m) {
  const env = opts.env ?? process.env;
  const home = opts.home ?? os.homedir();
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  limits.tickMs ??= Math.min(30_000, limits.stallMs / 4);
  if (limits.cardCostLimitUsd === undefined || limits.uploadLimitBytes === undefined) {
    const settings = readWatchSettings({ home });
    limits.cardCostLimitUsd ??= settings.cardCostLimitUsd;
    limits.uploadLimitBytes ??= settings.uploadLimitBytes;
  }
  const o = {
    pluginDir: ROOT, env, home,
    pollMs: () => 30_000 + Math.floor(Math.random() * 30_000),
    now: Date.now, sleep: abortableSleep(opts.signal),
    hostFor: (repo) => githubHost({ repo, env, mirror: mirrorDir(home, repo) }),
    land: landCard, upkeep: upkeepPr,
    ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)),
    limits,
  };
  o.paths = statePaths(home);
  // The watcher acts only as the bot: a client given in opts is never used.
  o.kaneo = { url: m.login?.url };
  o.keys = m.started ? m.keys : null;
  o.client = o.keys?.client() ?? null;
  o.secrets = m.secrets;
  o.post = (line) => appendEvent(line, { home, secrets: o.secrets });
  return o;
}

// `secrets` is shared by every cycle's options, so each key the manager makes is redacted from then on.
function memoOf(opts) {
  if (!memos.has(opts)) {
    memos.set(opts, {
      waiting: new Map(), idle: false, untyped: new Set(), noted: new Set(), lastBoard: undefined,
      safetyNet: null, safetyNetProblem: null, current: null, ctxs: [], timeEntries: new Map(),
      secrets: [], login: null, keys: null, started: false, rights: new Map(), skipped: new Map(),
      githubTokensRead: false,
    });
  }
  return memos.get(opts);
}

const GITHUB_TOKEN_ENV = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN'];

// The GitHub tokens the watcher can see, for redaction only: a session's transcript may have found one.
function githubTokens(env) {
  const tokens = GITHUB_TOKEN_ENV.map((name) => env[name]).filter(Boolean);
  try {
    const given = execFileSync('gh', ['auth', 'token'], {
      env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000,
    }).trim();
    if (given) tokens.push(given);
  } catch { /* no gh, or not signed in: nothing more to redact */ }
  return tokens;
}

const oneLine = (text) => String(text).split('\n').map((l) => l.trim()).filter(Boolean).join(' ');

// Signs in as the bot once per memo: accepts its invites, clears leftover keys and makes the watcher's key. A bot
// file or login that can't be used is a WatchRefused.
async function startKeys(o, m) {
  if (!m.githubTokensRead) {
    m.githubTokensRead = true;
    for (const token of githubTokens(o.env)) if (!m.secrets.includes(token)) m.secrets.push(token);
  }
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
      board: (projectId) => m.ctxs.find((c) => c.projectId === projectId)?.board, fetch: o.fetch,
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
  }
  o.keys = m.keys;
  o.client = m.keys.client();
}

async function stopKeys(o, m) {
  if (!m.started) return;
  try {
    await m.keys.stop();
  } catch (err) {
    o.post(`watch: note — could not delete the watcher's key: ${firstLine(err)}`);
  }
}

// A file a crash cut short is set aside as <file>.corrupt and said once; the watcher carries on from `fallback`.
function readJson(o, file, fallback) {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    renameSync(file, `${file}.corrupt`);
    o.post(`watch: note — ${path.relative(o.paths.state, file)} was unreadable (${err.message.split('\n')[0]}); `
      + `kept as ${path.basename(file)}.corrupt and started afresh`);
    return fallback;
  }
}
// Written whole or not at all: a crash mid-write leaves the old file.
function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, file);
}
const cardFile = (o, ticket) => path.join(o.paths.cards, `${ticket}.json`);
const boardFile = (o, ctx) => path.join(o.paths.state, 'boards', `${ctx.projectId}.json`);
const loadBoardState = (o, ctx) => readJson(o, boardFile(o, ctx), {});
const saveBoardState = (o, ctx, state) => writeJson(boardFile(o, ctx), state);

function formatLimit(ms) {
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000} h`;
  if (ms % 60_000 === 0) return `${ms / 60_000} min`;
  if (ms % 1000 === 0) return `${ms / 1000} s`;
  return `${ms} ms`;
}

function ordinal(n) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th')}`;
}

const dollars = (n) => `$${n.toFixed(2)}`;

// A time entry is a courtesy to the board: a refusal is a note, never a block, and is not retried.
async function logTime(o, m, ctx, card, start, end, description) {
  m.timeEntries.delete(card.id);
  try {
    await ctx.board.timeEntry(card.id, { start, end, description: redact(description, o.secrets, '[redacted]') });
  } catch (err) {
    o.post(`watch: note — time entry for ${card.ticket} failed: ${firstLine(err)}`);
  }
}

// Keeps the `## Time and cost` section of the Initiative over `card`, if it has one. A courtesy too: a failure is a
// note. Entries already read are kept in memory, as every read counts towards Kaneo's rate limit.
async function refreshTimeAndCost(o, m, ctx, card) {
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

const costOver = (o, state) => ((state.costUsd ?? 0) >= o.limits.cardCostLimitUsd
  ? `cost ${dollars(state.costUsd ?? 0)} of ${dollars(o.limits.cardCostLimitUsd)}` : null);

// A landed ticket stays In Progress while its PR waits on CI (or a human): only a fix brings it back to a session,
// so to the pick it is In Review. A PR left to the user ('blocked') or being fixed doesn't hold its card back.
function asPicked(o, cards) {
  const waiting = new Set(prStore(o.paths.prs).all().filter((r) => ['ci', 'review'].includes(r.phase))
    .map((r) => r.cardId));
  const onPr = (c) => waiting.has(c.id) && c.column === COLUMN.inProgress;
  return cards.map((c) => (onPr(c) ? { ...c, column: COLUMN.inReview } : c));
}

const queueOf = (o, ctx, current) =>
  buildQueue(asPicked(o, ctx.cards)).map((c) => c.ticket).filter((t) => t !== current);

const botIdentity = (o) => {
  const user = o.keys?.botUser();
  return user ? { name: user.name, email: user.email } : null;
};

function writeStatus(o, m) {
  const ctxs = m.ctxs;
  const tickets = new Map(ctxs.flatMap((c) => c.cards.map((card) => [card.id, card.ticket])));
  const all = ctxs.flatMap((c) => c.cards);
  writeJson(o.paths.status, {
    updatedAt: new Date(o.now()).toISOString(),
    current: m.current,
    queue: ctxs.flatMap((c) => queueOf(o, c, m.current?.ticket)),
    prs: prStore(o.paths.prs).all().map((r) => ({ ticket: tickets.get(r.cardId) ?? null, url: r.url, phase: r.phase })),
    blocked: all.filter((c) => c.column === COLUMN.blocked).map((c) => c.ticket),
    paused: all.filter((c) => c.labels.includes(LABEL.paused)).map((c) => c.ticket),
    kaneoRequestsLastMinute: o.client?.recentRequests?.() ?? 0,
    actingAs: botIdentity(o),
    skipped: [...m.skipped.values()],
  });
}

function setCurrent(o, m, current) {
  m.current = current;
  writeStatus(o, m);
}

// A card back in Ready starts its budget afresh, but keeps the list of every session it has had.
function loadCardState(o, card) {
  const fresh = {
    fixRounds: 0, startedAt: new Date(o.now()).toISOString(), elapsedMs: 0, tokens: { input: 0, output: 0 }, costUsd: 0,
    sessions: [],
  };
  const saved = readJson(o, cardFile(o, card.ticket), fresh);
  if (card.column === COLUMN.ready) return { ...fresh, sessions: saved.sessions ?? [] };
  return { ...fresh, ...saved };
}

const sessionsOf = (o, ctx, cardId) => {
  const card = ctx.cards.find((c) => c.id === cardId);
  return card ? loadCardState(o, card).sessions : [];
};

async function block(o, ctx, card, reason, gotTo) {
  const note = gotTo === false
    ? `Needs you: ${reason}`
    : `Needs you: ${reason}. Got to: ${gotTo ?? 'no progress line yet'}`;
  await ctx.board.moveCard(card.id, COLUMN.blocked, note);
  markBlocked(o, card);
  await handBack(o, ctx, card);
  o.post(`${card.ticket} watch: blocked — ${reason}`);
}

// The person a card waits on: whoever said go on it, else on its Initiative, else its creator, else the workspace's
// owner. A project's cards all go back to whoever said go on the project, whoever made them.
async function personFor(o, ctx, card) {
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
  return whoSaidGo(own, said) ?? workspaceOwner(o.client, ctx.workspaceId);
}

// Who a card is assigned to only shows who it waits on: a failure is noted and the work goes on. A 403 still skips
// the board.
async function assignTo(o, ctx, card, who) {
  try {
    const userId = await who();
    if (userId) await ctx.board.assign(card.id, userId);
  } catch (err) {
    if (isForbidden(err)) throw err;
    o.post(`${card.ticket} watch: note — could not assign the card: ${firstLine(err)}`);
  }
}

const handBack = (o, ctx, card) => assignTo(o, ctx, card, () => personFor(o, ctx, card));

// Whatever moved it (a land, a session, a roll-up, a merged PR), a card that waits on a person or is Done is never
// left with the bot. One already handed back is left alone.
const WITH_A_PERSON = new Set([COLUMN.done, COLUMN.inReview, COLUMN.blocked]);
async function handBackLeftovers(o, ctx) {
  const botId = o.keys?.botUser()?.id;
  if (!botId) return;
  for (const card of ctx.cards.filter((c) => c.assigneeId === botId && WITH_A_PERSON.has(c.column))) {
    await handBack(o, ctx, card);
  }
}
const assignBot = (o, ctx, card) => assignTo(o, ctx, card, async () => o.keys?.botUser()?.id);

// Moving a card out of Blocked answers it, so its budgets start again; state records that it was Blocked.
function markBlocked(o, card) {
  const file = cardFile(o, card.ticket);
  if (!existsSync(file)) return;
  const state = readJson(o, file, null);
  if (state && !state.blocked) writeJson(file, { ...state, blocked: true });
}

function resetAnswered(o, cards) {
  const prs = prStore(o.paths.prs);
  for (const card of cards) {
    if (!card.ticket) continue;
    const file = cardFile(o, card.ticket);
    if (!existsSync(file)) continue;
    const state = readJson(o, file, null);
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

function addFixRound(o, card, state) {
  state.fixRounds += 1;
  writeJson(cardFile(o, card.ticket), state);
  return state.fixRounds > o.limits.fixRounds ? `${ordinal(state.fixRounds)} fix round` : null;
}

// A move back to In Progress the watcher made (a failed land, red CI, a conflict with main) is a fix round.
async function watcherFixRound(o, ctx, card, gotTo) {
  const state = loadCardState(o, { ...card, column: COLUMN.inProgress });
  const over = addFixRound(o, card, state);
  if (over) await block(o, ctx, card, `budget exceeded — ${over}`, gotTo);
}

// The board's clone, checked, fetched and fast-forwarded: { host, clone, main }, or { problem }. GitHub is fetched
// into the host's mirror, and the clone from the mirror once its config is checked: a card session may have put a
// command there.
function openClone(o, project) {
  let clone;
  let host;
  try {
    clone = cloneDir(o.home, project.github);
    host = o.hostFor(project.github);
  } catch (err) {
    return { problem: firstLine(err) };
  }
  let main;
  try {
    host.fetch();
    main = host.defaultBranch();
  } catch (err) {
    return { problem: err instanceof MirrorRefusal ? err.message : `could not fetch: ${firstLine(err)}` };
  }
  try {
    host.ensureClone(clone, main);
    const risky = distrustedConfig(clone, host.remote) ?? worktreesDirProblem(clone);
    if (risky) return { problem: `clone ${risky}; remove it` };
    host.fetchInto(clone);
  } catch (err) {
    return { problem: firstLine(err) };
  }
  const why = cloneProblem(clone, main);
  if (why) return { problem: `clone ${why}` };
  try {
    safeGit(clone, ['merge', '-q', '--ff-only', `refs/remotes/origin/${main}`]);
  } catch (err) {
    return { problem: `clone's ${main} does not fast-forward to origin/${main}: ${firstLine(err)}` };
  }
  return { host, clone, main };
}

function noteUntyped(o, m, cards) {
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

function rightsReason(o, result) {
  if (result.ok) return null;
  const bot = o.keys.botUser().name;
  if (!result.extra.length && result.missing.length === AGREED) return `${bot} isn't a member: run /temper:setup`;
  const said = (what, rights) => `${what} right${rights.length > 1 ? 's' : ''} ${rights.join(', ')}`;
  const parts = [];
  if (result.extra.length) parts.push(said('has extra', result.extra));
  if (result.missing.length) parts.push(said('is missing', result.missing));
  return `${bot} ${parts.join(' and ')}`;
}

// Why the bot may not build in this workspace, or null. Checked once per workspace (and again at each watcher key
// swap), and a failed one again a few minutes on, so a fixed role is picked up without a restart. A check that can't be made skips the board this cycle.
async function rightsProblem(o, m, workspaceId) {
  let known = m.rights.get(workspaceId);
  if (!known || (!known.result.ok && o.now() - known.at >= RIGHTS_RECHECK_MS)) {
    try {
      known = { result: await checkRights(o.client, workspaceId), at: o.now() };
    } catch (err) {
      return `could not check ${o.keys.botUser().name}'s rights (${firstLine(err)}); trying again next cycle`;
    }
    m.rights.set(workspaceId, known);
  }
  return rightsReason(o, known.result);
}

function skip(o, m, projectId, name, reason) {
  if (m.skipped.get(projectId)?.reason !== reason) o.post(`watch: skipped — ${name}: ${reason}`);
  m.skipped.set(projectId, { name, reason });
}

const isForbidden = (err) => err instanceof KaneoError && err.status === 403;

// A 403 means the bot's rights changed under it: the board waits a cycle, and its workspace is checked again.
function forbidden(o, m, { projectId, workspaceId, name }) {
  m.rights.delete(workspaceId);
  skip(o, m, projectId, name, `Kaneo refused a request (403); checking ${o.keys.botUser().name}'s rights again next cycle`);
}

// Runs one board's part of the cycle; false when Kaneo refused it, and the board is marked refused and left out of
// the rest of the cycle.
async function onBoard(o, m, ctx, fn) {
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
async function openBoards(o, m) {
  const ctxs = [];
  const seen = new Set();
  for (const project of await listLinkedProjects(o.client)) {
    seen.add(project.id);
    const name = `${project.name} (${project.github})`;
    const why = await rightsProblem(o, m, project.workspaceId);
    if (why) { skip(o, m, project.id, name, why); continue; }
    const opened = openClone(o, project);
    if (opened.problem) {
      if (m.waiting.get(project.id) !== opened.problem) o.post(`watch: waiting — ${name}: ${opened.problem}`);
      m.waiting.set(project.id, opened.problem);
      continue;
    }
    m.waiting.delete(project.id);
    const board = createBoard({ client: o.client, projectId: project.id, workspaceId: project.workspaceId,
      events: o.post });
    let cards;
    try {
      cards = await board.listCards();
    } catch (err) {
      if (!isForbidden(err)) throw err;
      forbidden(o, m, { projectId: project.id, workspaceId: project.workspaceId, name });
      continue;
    }
    m.skipped.delete(project.id);
    ctxs.push({ projectId: project.id, workspaceId: project.workspaceId, name, board, ...opened, cards });
  }
  for (const id of m.waiting.keys()) if (!seen.has(id)) m.waiting.delete(id);
  for (const id of m.skipped.keys()) if (!seen.has(id)) m.skipped.delete(id);
  return ctxs;
}

async function refresh(ctx) {
  ctx.cards = await ctx.board.listCards();
}

// An Initiative put back in Ready (from Blocked, say) is picked up again.
async function resumeInitiatives(ctx) {
  for (const init of ctx.cards.filter((c) => c.type === 'initiative' && c.column === COLUMN.ready)) {
    await ctx.board.moveCard(init.id, COLUMN.inProgress, 'Back from Ready: the watcher picks the Initiative up again');
    init.column = COLUMN.inProgress;
  }
}

// The Initiatives the watcher itself Blocked are kept in the board's state, so a restart still frees them; one the
// user Blocked, or moved out of Blocked, is forgotten.
async function projectBlocks(o, ctx) {
  const state = loadBoardState(o, ctx);
  const byRule = new Set(state.blockedByRule ?? []);
  const moves = projectBlockMove(ctx.cards, byRule);
  for (const move of moves) {
    await ctx.board.moveCard(move.id, move.to, move.note);
    const card = ctx.cards.find((c) => c.id === move.id);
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

const slugOf = (title) => String(title).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'project';

// The project branch on GitHub, as the host's mirror last fetched it, or null: never the clone's refs, which a card
// can write. It is found by its ticket, so renaming the Initiative keeps it.
function projectBranchOf(o, ctx, initiative) {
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
function ensureProjectBranch(o, ctx, initiative) {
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
function baseOf(o, ctx, card) {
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
async function upkeepAll(o, m, ctxs) {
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
async function upkeepFailed(o, ctx, prs, rec, message) {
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
async function resumeAfterFailures(o, ctx, prs, rec) {
  const card = await ctx.board.getCard(rec.cardId);
  if (card.column === COLUMN.blocked) return rec;
  o.post(`${card.ticket} watch: following ${rec.url} again — moved out of Blocked to ${card.column}`);
  return prs.update(rec.cardId, { phase: 'ci', noneSeen: 0, failure: undefined });
}

// What a land's time entry says, or null for one that never really ran (skipped, or waiting on GitHub).
function landingOutcome(result) {
  if (!result || result.skip) return null;
  if (result.aborted) return 'stopped with the watcher';
  return result.ok ? 'landed' : `failed: ${result.reason}`;
}

async function landAll(o, m, ctx) {
  const prs = prStore(o.paths.prs);
  for (const card of ctx.cards.filter((c) => c.type !== null && c.labels.includes(LABEL.readyToLand))) {
    if (o.signal?.aborted) return;
    let logged = false;
    const log = async (start, how) => {
      logged = true;
      await logTime(o, m, ctx, card, start, o.now(), landingEntry(how));
    };
    try {
      const target = baseOf(o, ctx, card);
      setCurrent(o, m, { ticket: card.ticket, phase: 'land' });
      const landStart = o.now();
      const result = await o.land({
        card, board: ctx.board, clone: ctx.clone, host: ctx.host, target, projectId: ctx.projectId, prs,
        sessions: loadCardState(o, card).sessions,
        home: o.home, events: o.post, signal: o.signal, env: o.env, killGraceMs: o.limits.killGraceMs,
      }).catch(async (err) => {
        await log(landStart, `failed: ${firstLine(err)}`);
        throw err;
      });
      ctx.dirty = true;
      const how = landingOutcome(result);
      if (how) await log(landStart, how);
      if (o.signal?.aborted) return;
      const after = await ctx.board.getCard(card.id);
      // A land that went to Blocked (a Claude config change, say) spends no fix round; leaving Blocked resets it.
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

const hasPrLine = (card) => /^PR: /m.test(card.description);

async function openProjectPrFor(o, m, ctx, initiative) {
  try {
    const branch = projectBranchOf(o, ctx, initiative);
    if (!branch) {
      o.noteOnce(`watch: note — ${initiative.ticket} is wrapped, but ${ctx.host.repo} has no project branch for it`);
      return;
    }
    const pr = await openProjectPr({ initiative, board: ctx.board, host: ctx.host, branch, prs: prStore(o.paths.prs),
      projectId: ctx.projectId, sessions: loadCardState(o, initiative).sessions });
    o.post(`${initiative.ticket} watch: project PR — ${pr.url}`);
    ctx.dirty = true;
  } catch (err) {
    o.post(`watch: note — opening the project PR for ${initiative.ticket} failed: ${firstLine(err)}`);
  }
}

async function projectPrs(o, m, ctx) {
  const wrapped = ctx.cards.filter((c) => c.type === 'initiative' && c.column !== COLUMN.done
    && c.labels.includes(LABEL.wrapped) && !hasPrLine(c));
  for (const initiative of wrapped) await openProjectPrFor(o, m, ctx, initiative);
}

const sortByCreated = (comments) =>
  [...comments].sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));
const quoted = (text) => text.split('\n').map((l) => `> ${l}`).join('\n');

// Done-card comments after "Moved to Done" are follow-ups; one known Done card is re-read per cycle to spare the
// rate limit.
async function followUps(o, ctx) {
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
async function rollUps(ctx) {
  for (const epic of ctx.cards.filter((c) => c.type === 'epic')) {
    const children = ctx.cards.filter((c) => c.parentId === epic.id);
    const to = epicRollUp(epic, children);
    if (!to) continue;
    ctx.dirty = true;
    if (to === COLUMN.testing) await ctx.board.moveCard(epic.id, COLUMN.testing, 'Every child card is Done');
    else if (to === COLUMN.done) {
      await ctx.board.moveCard(epic.id, COLUMN.done, 'Every child card is Done; one child, so no whole-flow cycle');
    } else await ctx.board.moveCard(epic.id, to, `Rolled up: #${firstStarted(children).number} has started`);
  }
}

async function rollUpStart(ctx, card) {
  if (!card.parentId || card.type === 'epic' || card.type === 'initiative') return;
  const parent = ctx.cards.find((c) => c.id === card.parentId);
  // The card about to start is enough to roll its epic up.
  const to = epicRollUp(parent, [{ ...card, column: COLUMN.inProgress }]);
  if (to) await ctx.board.moveCard(parent.id, to, `Rolled up: #${card.number} has started`);
}

// Safety Net's package and rules must be in place before any card session: without its rules the session would
// run with no push ban. Tried again each cycle while it fails, and said once.
function safetyNetReady(o, m) {
  if (m.safetyNet) return true;
  try {
    const pkgDir = ensureSafetyNet({ stateDir: o.paths.state, ...(o.npm ? { npm: o.npm } : {}) });
    writeSafetyNetConfig({ dir: o.paths.safetyNet, keyFile: keyFilePath(o.home), botFile: botFilePath(o.home), stateDir: o.paths.state,
      mirrorsDir: mirrorsDir(o.home), home: o.home });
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
const cardSettingsPath = (o, ticket) => path.join(o.paths.cards, `${ticket}.settings.json`);
const cardPidFile = (o, ticket) => path.join(o.paths.cards, `${ticket}.pid`);

function writeCardSettings(o, m, ctx, card) {
  return writeSessionSettings({
    out: cardSettingsPath(o, card.ticket), clone: ctx.clone, projectId: ctx.projectId, kaneoUrl: o.kaneo.url,
    composeProject: composeProjectFor(card.ticket, 'card'), stateDir: o.paths.state, mirrorsDir: mirrorsDir(o.home),
    protectedDirs: [wrapperDir(o.home), hooksDir(o.home)],
    safetyNet: { dir: o.paths.safetyNet, pkgDir: m.safetyNet }, keyFile: keyFilePath(o.home),
    botFile: botFilePath(o.home),
  });
}

// Wrappers call the watcher's Node by absolute path: a version manager's per-shell dir can disappear.
function writeWrappers(o) {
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
const writeHooks = (o) => writeCardHooks(hooksDir(o.home),
  { commitMsg: nodeCommand(path.join(o.pluginDir, 'bin', 'temper-commit-msg')) });

// A resume touches neither the card's worktree nor .git/worktrees, which cards can write: the resumed
// session discards its own uncommitted work, and prunes a stale entry itself (skills/card).
function sayResume(o, ctx, card, branch) {
  const at = () => safeGit(ctx.clone, ['rev-parse', '--short', `refs/heads/${branch}`]);
  o.post(`${card.ticket} watch: resume — ${branch ? `resuming from branch ${branch} at ${at()}` : 'no branch yet'}`);
}

async function reapLeftovers(o) {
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

// The card's branch head, read in the clone: never git inside the card's worktree.
async function headOf(ctx, ticket) {
  try {
    const [branch, other] = ticketBranches(ctx.clone, ticket);
    if (!branch || other) return null;
    return (await runGitAsync(['-C', ctx.clone, 'rev-parse', `refs/heads/${branch}`])).trim();
  } catch { return null; }
}

async function endState(ctx, card) {
  const cards = await ctx.board.listCards();
  const after = cards.find((c) => c.id === card.id);
  return { ended: hasEnded(after, cards), column: after.column };
}

// Every move posts a `Moved to` comment: reading those, not polling the column, catches a bounce between ticks. A
// move is progress; an epic sent back from Testing (its whole-flow cycle failed) is a fix round, and `over` is the
// first one past the budget.
async function watchMoves(o, ctx, card, state) {
  const seen = new Set((await ctx.board.comments(card)).map((c) => c.id));
  const before = new Set(seen);
  let column = card.column;
  const watch = {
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
function writeCardGitConfig(o) {
  const get = (key) => globalGitConfig(key, o.env);
  const quote = (v) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const lines = ['name', 'email'].map((k) => [k, get(`user.${k}`)]).filter(([, v]) => v)
    .map(([k, v]) => `\t${k} = ${quote(v)}\n`);
  const file = path.join(o.paths.state, 'card.gitconfig');
  mkdirSync(o.paths.state, { recursive: true });
  writeFileSync(file, lines.length ? `[user]\n${lines.join('')}` : '');
  return file;
}

// Fills `run` as output arrives: the last line, the usage, the result and when it last made progress.
function startCard(o, m, ctx, card, prompt, run, state, keyFile) {
  const { settingsPath, envFile } = writeCardSettings(o, m, ctx, card);
  const wrappers = writeWrappers(o);
  // Only the user's settings and the generated ones: a project's .claude/settings.json or .mcp.json, which a
  // landed card could have changed, would run its hooks and servers.
  const args = ['-p', prompt, '--session-id', run.sessionId, '--settings', settingsPath, '--setting-sources', 'user',
    '--strict-mcp-config', '--permission-mode', 'bypassPermissions', '--output-format', 'stream-json', '--verbose',
    '--plugin-dir', o.pluginDir];
  // No Kaneo key in the session's environment, where /proc/<pid>/environ would show it: temper-board reads the
  // session's own key file.
  const session = startSession({
    command: o.claude, args, cwd: ctx.clone, pidFile: cardPidFile(o, card.ticket),
    env: {
      ...withoutSecrets(o.env), PATH: `${wrappers}:${o.env.PATH ?? ''}`, TEMPER_KANEO_PROJECT: ctx.projectId,
      TEMPER_CARD: card.ticket, CLAUDE_ENV_FILE: envFile, GIT_CONFIG_GLOBAL: writeCardGitConfig(o),
      GIT_CONFIG_NOSYSTEM: '1', ...cardHookEnv(writeHooks(o)), TEMPER_KANEO_KEY_FILE: keyFile,
      TEMPER_SESSION_ID: run.sessionId,
    },
    stderrLog: path.join(o.paths.cards, `${card.ticket}.stderr.log`), secrets: o.secrets,
    killGraceMs: o.limits.killGraceMs,
    onLine: (text) => {
      const parsed = parseStreamLine(text, card.ticket);
      for (const line of parsed.lines) {
        o.post(line);
        run.lastLine = redact(line, o.secrets);
        const checked = line.match(CHECK_VERDICT_LINE);
        if (checked) run.verdictLine = redact(checked[1], o.secrets);
        if (!PROGRESS_LINE.test(line)) continue;
        run.lastProgress = o.now();
        if (FIX_LINE.test(line)) run.over ??= addFixRound(o, card, state);
        setCurrent(o, m, { ticket: card.ticket, phase: line.split(' ')[1].replace(/:$/, '') });
      }
      if (parsed.usage) run.usage = parsed.usage;
      if (parsed.done) run.result = parsed.done;
    },
  });
  run.started = o.now();
  run.lastProgress = run.started;
  return session;
}

async function supervise(o, ctx, { card, session, run, moves }, head) {
  const aborted = new Promise((resolve) => {
    if (o.signal?.aborted) resolve();
    o.signal?.addEventListener('abort', resolve, { once: true });
  });
  while (!session.exit) {
    await Promise.race([session.exited, aborted, o.sleep(o.limits.tickMs)]);
    if (session.exit) break;
    if (o.signal?.aborted) { await session.stop(); break; }
    await o.keys?.maybeSwapSessionKey(run.sessionId);
    await o.keys?.maybeSwapWatcherKey();
    const nowHead = await headOf(ctx, card.ticket);
    if (nowHead && nowHead !== head) { head = nowHead; run.lastProgress = o.now(); }
    if (await moves.read().catch(() => false)) run.lastProgress = o.now();
    const t = o.now();
    const over = run.over ?? moves.over
      ?? (t - run.lastProgress > o.limits.stallMs ? `stall ${formatLimit(o.limits.stallMs)}` : null);
    if (over) { await session.stop(); return over; }
    if (card.type === 'initiative') continue;
    // A session kept open after its card's end state (a background agent it never stopped) is stopped.
    const ended = await endState(ctx, card).then((e) => e.ended, () => run.endedAt !== null);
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

function account(o, card, state, ms, usage) {
  state.elapsedMs += ms;
  state.tokens.input += usage?.input_tokens ?? 0;
  state.tokens.output += usage?.output_tokens ?? 0;
  state.costUsd = (state.costUsd ?? 0) + (usage?.cost_usd ?? 0);
  writeJson(cardFile(o, card.ticket), state);
}

// Why the card goes to Blocked after its session, or null when the session left it where it should.
async function verdict(o, ctx, { card, session, run }, over) {
  if (over) return `budget exceeded — ${over}`;
  // The watcher stopped it, so its exit says nothing about the card.
  if (run.endStopped && (await endState(ctx, card)).ended) return null;
  const { exit } = session;
  if (!run.result && exit.code !== 0) {
    const stderr = session.lastStderrLine();
    const said = stderr ? ` — stderr: ${redact(stderr, o.secrets).slice(0, 200)}` : '';
    return `card session exited ${exit.code ?? exit.signal}${said}`;
  }
  if (run.result && !run.result.exitOk) return `card session exited ${exit.code ?? exit.signal} with an error result`;
  if (card.type === 'initiative') return null;
  // A session that ends normally must leave its card in an end state, or nothing would ever pick it up again.
  const after = await endState(ctx, card);
  return after.ended ? null : `card session ended at ${after.column}`;
}

const CHECK_VERDICT_LINE = /\bcheck: verdict — (.*)$/;

function sessionChanges(o, ctx, ticket, startHead, base) {
  try {
    const [branch] = ticketBranches(ctx.clone, ticket);
    if (!branch) return { commits: [], files: [] };
    const end = `refs/heads/${branch}`;
    const from = startHead ?? ['refs/remotes/origin/' + base, base]
      .map((ref) => { try { return safeGit(ctx.clone, ['merge-base', ref, end]).trim(); } catch { return null; } })
      .find(Boolean);
    if (!from) return { commits: [], files: [] };
    const commits = safeGit(ctx.clone, ['log', '--format=%h%x00%s', `${from}..${end}`]).split('\n').filter(Boolean)
      .map((l) => { const [sha, title] = l.split('\0'); return { sha, title }; });
    const files = safeGit(ctx.clone, ['diff', '--name-only', from, end]).split('\n').filter(Boolean);
    return { commits, files };
  } catch { return { commits: [], files: [] }; }
}

function sessionOutcome({ last, why, over, exit, stopped }) {
  if (stopped) return 'stopped';
  if (over) return /^stall/.test(over) ? 'stalled' : 'over budget';
  if (why) return /^card session exited/.test(why) ? `crashed — ${exit?.code ?? exit?.signal}` : `Blocked — ${why}`;
  if (last?.labels?.includes(LABEL.readyToLand)) return 'ready to land';
  if (last?.column === COLUMN.done) return 'Done';
  return last?.column ?? 'ended';
}

// The VM's copy of the session's transcript, kept for ever: its path, a note why there is none, or null for none.
function keepSessionTranscript(o, card, run) {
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
async function uploadTranscript(o, ctx, card, kept) {
  if (!kept?.file) return kept;
  try {
    const parts = uploadParts({ file: kept.file, secrets: o.secrets, limit: o.limits.uploadLimitBytes });
    const links = [];
    for (const part of parts) links.push({ name: part.name, url: (await ctx.board.upload(card.id, part)).url });
    return { links };
  } catch (err) {
    const reason = redact(firstLine(err), o.secrets);
    o.post(`${card.ticket} watch: note — transcript not uploaded: ${reason}`);
    return { note: `not uploaded — ${reason}; kept on the VM at ${kept.file}` };
  }
}

// The commented verdict wins over the progress line.
async function postSessionComment(o, ctx, { card, run, moves, state, last, why, over, exit, stopped, base, ms,
  transcript }) {
  const { commits, files } = sessionChanges(o, ctx, card.ticket, run.startHead, base);
  const commented = await moves.checkResult().catch(() => null);
  const text = sessionComment({
    sessionId: run.sessionId, outcome: sessionOutcome({ last, why, over, exit, stopped }), ms, usage: run.usage,
    fixRound: state.fixRounds, fixRounds: o.limits.fixRounds, commits, files,
    verdictLine: commented ? redact(commented, o.secrets) : run.verdictLine,
    keys: run.keys ?? [], transcript,
  });
  await ctx.board.comment(card.id, redact(text, o.secrets));
}

// Claims the card (Ready to In Progress) and runs its session in the clone. `resume` is decided here for a card
// picked from the board; the Initiative's sessions say it.
async function runCard(o, m, ctx, given, { base, resume } = {}) {
  let card = given;
  const isInitiative = card.type === 'initiative';
  const branches = isInitiative ? [] : ticketBranches(ctx.clone, card.ticket);
  if (branches.length > 1) {
    await block(o, ctx, card, `several branches for ${card.ticket}: ${branches.join(', ')}`, false);
    return;
  }
  const state = loadCardState(o, card);
  writeJson(cardFile(o, card.ticket), state);
  const spent = costOver(o, state);
  if (spent) {
    await block(o, ctx, card, `budget exceeded — ${spent}`, false);
    return;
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
  const run = { started: null, lastProgress: null, lastLine: null, usage: null, result: null, endedAt: null,
    endStopped: false, over: null, sessionId: randomUUID(), keys: null, startHead: null, verdictLine: null };
  state.sessions = [...(state.sessions ?? []), run.sessionId];
  writeJson(cardFile(o, card.ticket), state);
  // Ended once, as soon as the session is reaped or, after a crash or a stop, in the finally; `run.keys` keeps
  // every key the session held.
  let keyEnded = null;
  const endKey = () => {
    keyEnded ??= o.keys.endSession(run.sessionId).then((records) => { run.keys = records; });
    return keyEnded;
  };
  setCurrent(o, m, { ticket: card.ticket, phase: 'starting' });
  try {
    const { file } = await o.keys.sessionKey({ ticket: card.ticket, sessionId: run.sessionId,
      projectId: ctx.projectId });
    const session = startCard(o, m, ctx, card, prompt, run, state, file);
    const job = { card, session, run, moves };
    const head = await headOf(ctx, card.ticket);
    run.startHead = head;
    const failed = await session.spawned;
    if (failed && ['ENOENT', 'EACCES'].includes(failed.code)) throw new ClaudeMissing(`${o.claude}: ${failed.code}`);
    let over = await supervise(o, ctx, job, head);
    await session.reap();
    await endKey();
    removeComposeProject(composeProjectFor(card.ticket, 'card'), { env: o.env });
    const kept = keepSessionTranscript(o, card, run);

    let last = null;
    if (!o.signal?.aborted) {
      // A move is often a session's last act, seconds before it exits and before any tick.
      await moves.read().catch(() => false);
      last = await ctx.board.getCard(card.id).catch(() => null);
    }
    over ??= run.over ?? moves.over;
    const ms = o.now() - run.started;
    account(o, card, state, ms, run.usage);
    // Logged before anything below can fail or return: a session that was stopped or Blocked took its time too.
    await logTime(o, m, ctx, card, run.started, run.started + ms, sessionEntry(run.usage));
    // A session may Block its own card: the user's move out of Blocked must still reset the budget.
    if (last?.column === COLUMN.blocked) {
      markBlocked(o, card);
      await handBack(o, ctx, card);
    }
    // Stopped by a shutdown: said on the card, with no upload holding up the stop.
    if (o.signal?.aborted && !over) {
      const transcript = kept?.file ? { note: `on the VM at ${kept.file}` } : kept;
      await postSessionComment(o, ctx, { card, run, moves, state, stopped: true, base, ms, transcript })
        .catch((err) => o.post(`${card.ticket} watch: note — could not post the session comment: ${firstLine(err)}`));
      return;
    }

    const why = await verdict(o, ctx, job, over);
    if (why) await block(o, ctx, card, why, run.lastLine);
    else {
      // Over the ceiling, a card that needs another session is Blocked now; one ready to land or Done is left to go
      // on, and is stopped before any later session.
      const cost = costOver(o, state);
      const needsNoSession = last && (last.labels.includes(LABEL.readyToLand) || last.column === COLUMN.done);
      if (cost && last && !needsNoSession && last.column !== COLUMN.blocked) {
        await block(o, ctx, card, `budget exceeded — ${cost}`, false);
      }
    }
    const transcript = await uploadTranscript(o, ctx, card, kept);
    await postSessionComment(o, ctx, { card, run, moves, state, last, why, over, exit: session.exit, base, ms, transcript });
  } finally {
    await endKey();
    setCurrent(o, m, null);
  }
}

// The wrap-up session writes the Initiative's wrap-up and labels it wrapped; its project PR follows at once. One run
// again (after a stall, say) is a resume, so it adds to the wrap-up and gap cards already there rather than
// making them twice.
async function wrapUp(o, m, ctx, initiative, base) {
  const resume = /^##\s+Wrap-up\s*$/im.test(initiative.description ?? '') || existsSync(cardFile(o, initiative.ticket));
  await runCard(o, m, ctx, initiative, { base, resume });
  if (o.signal?.aborted) return;
  const after = await ctx.board.getCard(initiative.id);
  if (after.labels.includes(LABEL.wrapped)) {
    await openProjectPrFor(o, m, ctx, after);
  } else if (after.column !== COLUMN.blocked) {
    await block(o, ctx, initiative, 'the wrap-up session ended without labelling the Initiative wrapped', null);
  }
}

// The one session this cycle runs, in order: a due wrap-up, an Initiative fixing its project PR, then the next card
// across the boards. Returns whether anything ran.
async function buildOne(o, m, ctxs) {
  const prs = prStore(o.paths.prs);
  const startable = (c) => c.column === COLUMN.inProgress && !c.labels.includes(LABEL.paused)
    && !c.labels.includes(LABEL.readyToLand);
  // Before the claim: a project branch that can't be made or pushed leaves the card where it was.
  const baseFor = (ctx, card) => {
    try { return baseOf(o, ctx, card); } catch (err) {
      o.post(`watch: note — ${card.ticket} can't start: its base branch on ${ctx.host.repo}: ${firstLine(err)}`);
      return null;
    }
  };
  // After every session not stopped by a shutdown, the Initiative's time and cost is brought up to date.
  const run = (ctx, card, fn) => onBoard(o, m, ctx, async () => {
    await fn();
    if (!o.signal?.aborted) await refreshTimeAndCost(o, m, ctx, card);
  });
  for (const ctx of ctxs) {
    const due = ctx.cards.find((c) => c.type === 'initiative' && startable(c) && !c.labels.includes(LABEL.wrapped)
      && wrapUpDue(ctx.cards, c));
    const base = due && baseFor(ctx, due);
    if (base) return run(ctx, due, () => wrapUp(o, m, ctx, due, base));
  }
  for (const ctx of ctxs) {
    const fixing = ctx.cards.find((c) => c.type === 'initiative' && startable(c) && prs.get(c.id)?.phase === 'fixing');
    const base = fixing && baseFor(ctx, fixing);
    if (base) return run(ctx, fixing, () => runCard(o, m, ctx, fixing, { base, resume: true }));
  }
  const picked = pickAcross(ctxs.map((c) => ({ projectId: c.projectId, cards: asPicked(o, c.cards) })), m.lastBoard);
  if (!picked) return false;
  m.lastBoard = picked.projectId;
  const ctx = ctxs.find((c) => c.projectId === picked.projectId);
  const base = baseFor(ctx, picked.card);
  if (!base) return false;
  return run(ctx, picked.card, async () => {
    await rollUpStart(ctx, picked.card);
    await runCard(o, m, ctx, picked.card, { base });
  });
}

function sayIdle(o, m, ctxs) {
  if (m.idle) return;
  m.idle = true;
  const blocked = ctxs.flatMap((c) => c.cards).filter((c) => c.column === COLUMN.blocked).length;
  o.post(`watch: idle — ${blocked ? `${blocked} Blocked, ` : ''}nothing Ready`);
}

async function cycle(o, m) {
  o.noteOnce = (line) => {
    if (!m.noted.has(line)) o.post(line);
    m.noted.add(line);
  };
  const ctxs = await openBoards(o, m);
  m.ctxs = ctxs;
  const dropRefused = () => { for (const ctx of ctxs.filter((c) => c.refused)) ctxs.splice(ctxs.indexOf(ctx), 1); };
  const eachBoard = async (fn) => {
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
  if (o.signal?.aborted || !safetyNetReady(o, m)) return 'idle';
  const ran = await buildOne(o, m, ctxs);
  dropRefused();
  await eachBoard(async (ctx) => {
    await refresh(ctx);
    await handBackLeftovers(o, ctx);
  });
  writeStatus(o, m);
  if (ran) return 'ran';
  sayIdle(o, m, ctxs);
  return 'idle';
}

export async function runCycle(opts) {
  const m = memoOf(opts);
  const o = resolveOptions(opts, m);
  o.claude = resolveClaude(opts.claude, o.env);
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

export const UNSANDBOXED_WARNING = 'watch: warning — cards run unsandboxed: run the watcher only on a dedicated VM';
export class MacosRefused extends Error {
  constructor() { super(PLATFORM_REFUSAL); this.name = 'MacosRefused'; }
}

// Waits before stopping, so systemd's restarts don't hammer Kaneo's sign-in.
async function refuse(o, err) {
  o.post(`watch: refused — ${err.message}`);
  await o.sleep(o.limits.refusalWaitMs);
  throw err;
}

// A 401 means Kaneo no longer takes the watcher's key (it was deleted, or expired while the VM slept): one new key
// is tried before the watcher stops.
async function renewWatcherKey(o, m) {
  o.post("watch: note — Kaneo rejected the watcher's key (401); signing in again for a new one");
  try {
    await m.keys.renewWatcherKey();
  } catch (err) {
    throw new Error(`Kaneo rejected the watcher's key, and a new one could not be made: ${err.message}`);
  }
}

// Retries for ever with backoff so an outage can't end an overnight run; only an unusable bot login, a watcher key
// Kaneo keeps rejecting or a missing claude stops it.
export async function runWatcher(given) {
  if ((given.platform ?? process.platform) === 'darwin') throw new MacosRefused();
  const opts = { ...given };
  const m = memoOf(opts);
  const o = resolveOptions(opts, m);
  opts.claude = resolveClaude(given.claude, o.env);
  const holder = takeLock(o.paths.pid);
  if (holder) throw new Error(`a watcher is already running (pid ${holder})`);
  try {
    // Signed in before anything else, so the log starts with who the watcher acts as. Any other failure here is
    // tried again by the first cycle.
    await startKeys(o, m).catch((err) => (err instanceof WatchRefused ? refuse(o, err) : null));
    o.post(UNSANDBOXED_WARNING);
    await reapLeftovers(o);
    safetyNetReady(o, m);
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
        if (err instanceof WatchRefused) await refuse(o, err);
        if (err.status === 401) {
          if (renewed) throw new Error("Kaneo rejected the watcher's key, and the new one made for it too");
          renewed = true;
          await renewWatcherKey(o, m);
          continue;
        }
        if (err instanceof ClaudeMissing) throw err;
        const reason = err.message.split('\n')[0];
        const what = isForbidden(err) ? `Kaneo refused a request (${reason})`
          : err instanceof KaneoError ? `Kaneo unreachable (${reason})` : `cycle failed (${reason})`;
        if (!backoff) o.post(`watch: waiting — ${what}`);
        backoff = backoff ? Math.min(backoff * 2, o.limits.backoffMaxMs) : o.limits.backoffMs;
        await o.sleep(backoff);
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
