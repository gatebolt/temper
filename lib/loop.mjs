import {
  accessSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync,
  statSync, writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isTemperComment, movedTo } from './board.mjs';
import { appendEvent, redact } from './events.mjs';
import { KaneoError } from './kaneo.mjs';
import { PLATFORM_REFUSAL } from './preflight.cjs';
import { plainHost } from './githost/plain.mjs';
import { parseStreamLine } from './relay.mjs';
import {
  distrustedConfig, loopFolderProblem, runGit, runGitAsync, ticketBranches, worktreesDirProblem,
} from './safe-git.mjs';
import { writeSessionSettings } from './settings.mjs';
import { nodeCommand } from './shell-words.mjs';
import { composeProjectFor, removeComposeProject } from './docker-cleanup.mjs';
import { reapLeftover, startSession } from './session.mjs';
import { KILL_GRACE_MS } from './reap.mjs';
import {
  COLUMN, COLUMNS, LABEL, epicRollUp, firstStarted, hasEnded,
} from './workflow.mjs';

// Kept here until the watcher replaces this loop: workflow.mjs no longer has them.
const FIX_FROM = new Set([COLUMN.inReview, COLUMN.testing]);
const isFixRound = (from, to) => FIX_FROM.has(from) && to === COLUMN.inProgress;
const activeInitiative = (cards) =>
  cards.filter((c) => c.type === 'initiative' && c.column !== COLUMN.done).at(-1);

const doneIds = (cards) => new Set(cards.filter((c) => c.column === COLUMN.done).map((c) => c.id));

// The old wrap-up check, over every card on the board.
function wrapUpDue(cards, initiative) {
  if (initiative?.column !== COLUMN.inProgress) return false;
  const epicsDone = cards.filter((c) => c.type === 'epic').every((c) => c.column === COLUMN.done);
  const busy = cards.some((c) => c.type !== null && c.type !== 'initiative' && COLUMNS.includes(c.column)
    && ![COLUMN.backlog, COLUMN.done].includes(c.column));
  return epicsDone && !busy;
}

// The old pick, whole-board: a Paused active Initiative stops it, and In Review is resumed.
function legacyNextCard(cards) {
  if (activeInitiative(cards)?.labels.includes(LABEL.paused)) return null;
  const done = doneIds(cards);
  const byId = new Map(cards.map((c) => [c.id, c]));
  const childrenDone = (c) => cards.filter((x) => x.parentId === c.id).every((x) => x.column === COLUMN.done);
  const buildable = (c) => c.type !== 'initiative'
    && !(c.type === 'epic' && (c.column === COLUMN.ready || (c.column === COLUMN.inProgress && !childrenDone(c))));
  const unblocked = (c) => c.blockedBy.every((id) => done.has(id));
  const epicFree = (c) => { const parent = byId.get(c.parentId); return parent?.type !== 'epic' || unblocked(parent); };
  const ours = (c) => c.type !== null && COLUMNS.includes(c.column);
  const eligible = cards.filter((c) => ours(c) && buildable(c) && !c.labels.includes(LABEL.readyToLand)
    && unblocked(c) && epicFree(c));
  const tiers = [
    (c) => c.column === COLUMN.inProgress || (FIX_FROM.has(c.column) && c.type !== 'epic'),
    (c) => c.column === COLUMN.ready,
    (c) => c.column === COLUMN.testing && c.type === 'epic',
  ];
  for (const tier of tiers) {
    const hit = eligible.find(tier);
    if (hit) return hit;
  }
  return null;
}

const ROOT = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..');
const DEFAULT_LIMITS = {
  stallMs: 1_200_000, hardMs: 3_600_000, fixRounds: 3, killGraceMs: KILL_GRACE_MS, endGraceMs: 60_000,
  backoffMs: 65_000, backoffMaxMs: 600_000,
};
const HEARTBEAT_MS = 300_000;
// A card's fix line, as skills/card words it, relayed with its card number.
export const FIX_LINE = /^#\d+ [a-z][\w-]*: fixes — /;

// Without claude no card can run, so the loop stops instead of Blocking every card in turn.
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
const git = (args) => runGit(args).trim();
const memos = new WeakMap();

function abortableSleep(signal) {
  return (ms) => new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); }
    signal?.addEventListener('abort', done, { once: true });
  });
}

function resolveOptions(opts) {
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  limits.tickMs ??= Math.min(30_000, limits.stallMs / 4, limits.hardMs / 4);
  const env = opts.env ?? process.env;
  const home = opts.home ?? os.homedir();
  const o = {
    claude: 'claude', pluginDir: ROOT, env, home,
    pollMs: () => 30_000 + Math.floor(Math.random() * 30_000),
    now: Date.now, sleep: abortableSleep(opts.signal),
    ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)),
    limits,
  };
  o.host ??= plainHost(o.originPath);
  o.dir = path.join(home, '.claude', 'temper-auto', o.projectId);
  o.secrets = [env.TEMPER_KANEO_TOKEN].filter(Boolean);
  o.post = (line) => appendEvent(o.projectId, line, { home, secrets: o.secrets });
  return o;
}

function memoOf(opts) {
  if (!memos.has(opts)) {
    memos.set(opts, { paused: false, waiting: null, idle: false, lastHeartbeat: -Infinity, untyped: new Set() });
  }
  return memos.get(opts);
}

// A file a crash cut short is set aside as <file>.corrupt and said once; the loop carries on from `fallback`.
function readJson(o, file, fallback) {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    renameSync(file, `${file}.corrupt`);
    o.post(`auto: note — ${path.relative(o.dir, file)} was unreadable (${err.message.split('\n')[0]}); `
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
const cardFile = (o, ticket) => path.join(o.dir, 'cards', `${ticket}.json`);
const loadState = (o) => readJson(o, path.join(o.dir, 'state.json'), {});
const saveState = (o, state) => writeJson(path.join(o.dir, 'state.json'), state);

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

function checkoutProblem(o) {
  const why = loopFolderProblem(o.loopFolder, o.host.defaultBranch());
  return why && `main checkout ${why}`;
}

async function heartbeat(o, m, what) {
  if (!m.initiativeId || o.now() - m.lastHeartbeat < HEARTBEAT_MS) return;
  m.lastHeartbeat = o.now();
  const initiative = await o.board.getCard(m.initiativeId);
  const line = `Heartbeat: ${new Date(o.now()).toISOString()} — ${what}`;
  const lines = initiative.description ? initiative.description.split('\n') : [];
  const at = lines.findIndex((l) => l.startsWith('Heartbeat:'));
  if (at >= 0) lines[at] = line;
  else lines.push(line);
  await o.board.updateCard(m.initiativeId, { description: lines.join('\n') });
}

function loadCardState(o, card) {
  const fresh = {
    fixRounds: 0, startedAt: new Date(o.now()).toISOString(), elapsedMs: 0, tokens: { input: 0, output: 0 }, costUsd: 0,
  };
  if (card.column === COLUMN.ready) return fresh;
  return readJson(o, cardFile(o, card.ticket), fresh);
}

async function block(o, card, reason, gotTo) {
  const note = gotTo === false
    ? `Needs you: ${reason}`
    : `Needs you: ${reason}. Got to: ${gotTo ?? 'no progress line yet'}`;
  await o.board.moveCard(card.id, COLUMN.blocked, note);
  markBlocked(o, card);
  o.post(`#${card.number} auto: blocked — ${reason}`);
}

// Moving a card out of Blocked answers it, so its budget restarts; an epic moved back skips the Ready pick, so
// state records that it was Blocked.
function markBlocked(o, card) {
  const file = cardFile(o, card.ticket);
  if (!existsSync(file)) return;
  const state = readJson(o, file, null);
  if (state && !state.blocked) writeJson(file, { ...state, blocked: true });
}

function resetAnswered(o, cards) {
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
      o.post(`#${card.number} auto: budget reset — moved out of Blocked to ${card.column}`);
    }
  }
}

function addFixRound(o, card, state) {
  state.fixRounds += 1;
  writeJson(cardFile(o, card.ticket), state);
  return state.fixRounds > o.limits.fixRounds ? `${ordinal(state.fixRounds)} fix round` : null;
}

async function landReady(o, card) {
  const result = await o.land(card, { killGraceMs: o.limits.killGraceMs });
  if (o.signal?.aborted) return;
  const after = await o.board.getCard(card.id);
  // A land that went to Blocked (a Claude config change, say) spends no fix round; leaving Blocked resets it.
  if (after.column === COLUMN.blocked) markBlocked(o, card);
  const failed = result ? !result.ok && !result.aborted && !result.skip : FIX_FROM.has(card.column);
  if (!(failed && after.column === COLUMN.inProgress)) return;
  const state = readJson(o, cardFile(o, card.ticket), loadCardState(o, { ...card, column: COLUMN.inProgress }));
  const over = addFixRound(o, card, state);
  if (!over) return;
  await block(o, card, `budget exceeded — ${over}`, result?.reason ? `land failed: ${result.reason}` : 'land failed');
}

const sortByCreated = (comments) =>
  [...comments].sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));

// Done-card comments after "Moved to Done" are follow-ups; one Done card is re-read per cycle to spare the rate
// limit.

const quoted = (text) => text.split('\n').map((l) => `> ${l}`).join('\n');

async function followUps(o, cards) {
  const state = loadState(o);
  const handled = new Set(state.handledComments ?? []);
  const known = new Set(state.doneCards ?? []);
  const done = cards.filter((c) => c.column === COLUMN.done && c.type !== null && c.type !== 'initiative');
  const fresh = done.filter((c) => !known.has(c.id));
  const old = done.filter((c) => known.has(c.id));
  const cursor = state.scanCursor ?? 0;
  const toRead = [...fresh, ...(old.length ? [old[cursor % old.length]] : [])];
  const save = () => saveState(o, {
    ...state, handledComments: [...handled], doneCards: [...known],
    scanCursor: old.length ? (cursor + 1) % old.length : 0,
  });

  for (const card of toRead) {
    const comments = sortByCreated(await o.board.comments(card));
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
      const made = await o.board.createCard({
        type: 'improvement',
        title: `Follow-up to ${card.ticket}: ${gist}`,
        description: `From a comment on ${card.ticket} (${card.title}):\n\n${quoted(text)}`,
        column: COLUMN.backlog,
      });
      await o.board.link(card.id, made.id, 'blocks');
      handled.add(c.id);
      save();
    }
  }
  save();
}

// A card session's settings, env, context and pid files are named by its ticket; the wrappers and event log are shared.
const cardSettingsPath = (o, ticket) => path.join(o.dir, 'cards', `${ticket}.settings.json`);
const cardPidFile = (o, ticket) => path.join(o.dir, 'cards', `${ticket}.pid`);

// The card's settings file, with its .env.sh and .context.json beside it.
function writeCardSettings(o, card) {
  // Task 9 replaces this loop; until then its card sessions take the watcher's settings shape.
  const safetyNetDir = path.join(o.dir, 'safety-net');
  return writeSessionSettings({
    out: cardSettingsPath(o, card.ticket), clone: o.loopFolder, projectId: o.projectId,
    kaneoUrl: o.env.TEMPER_KANEO_URL, composeProject: composeProjectFor(card.ticket, 'card'), stateDir: o.dir,
    safetyNet: { dir: safetyNetDir, pkgDir: path.join(safetyNetDir, 'pkg') },
    keyFile: path.join(o.home ?? os.homedir(), '.config', 'temper', 'kaneo'),
  });
}

// Wrappers call this loop's Node by absolute path: a version manager's per-shell dir can disappear.
function writeWrappers(o) {
  const dir = path.join(o.dir, 'bin');
  mkdirSync(dir, { recursive: true });
  const scripts = {
    gh: path.join(o.pluginDir, 'shims', 'gh'),
    'temper-board': path.join(o.pluginDir, 'bin', 'temper-board'),
    'temper-gates': path.join(o.pluginDir, 'bin', 'temper-gates'),
    'temper-review-plan': path.join(o.pluginDir, 'bin', 'temper-review-plan'),
  };
  for (const [name, script] of Object.entries(scripts)) {
    const file = path.join(dir, name);
    writeFileSync(file, `#!/bin/sh\nexec ${nodeCommand(script)} "$@"\n`);
    chmodSync(file, 0o755);
  }
  return dir;
}

// A resume touches neither the card's worktree nor .git/worktrees, which cards can write: the resumed
// session discards its own uncommitted work, and prunes a stale entry itself (skills/card).
function prepareResume(o, card, branch) {
  const at = () => git(['-C', o.loopFolder, 'rev-parse', '--short', `refs/heads/${branch}`]);
  const from = branch ? `resuming from branch ${branch} at ${at()}` : 'no branch, starting over';
  o.post(`#${card.number} auto: resume — ${from}`);
}

async function reapLeftovers(o) {
  const cards = path.join(o.dir, 'cards');
  const pidFiles = existsSync(cards)
    ? readdirSync(cards).filter((f) => f.endsWith('.pid')).sort().map((f) => path.join(cards, f))
    : [];
  for (const file of pidFiles) {
    const found = await reapLeftover(file, o.limits.killGraceMs);
    if (found?.stopped) o.post('auto: stopped a leftover card session');
    else if (found) {
      o.post(`auto: note — ${path.relative(o.dir, file)} names process ${found.pgid}, `
        + "which can't be shown to be a card session; left it running");
    }
  }
}

// The card's branch head, read in the loop folder: never git inside the card's worktree.
async function headOf(o, ticket) {
  try {
    const [branch, other] = ticketBranches(o.loopFolder, ticket);
    if (!branch || other) return null;
    return (await runGitAsync(['-C', o.loopFolder, 'rev-parse', `refs/heads/${branch}`])).trim();
  } catch { return null; }
}

async function prepareCard(o, given) {
  let card = given;
  const branches = card.type === 'initiative' ? [] : ticketBranches(o.loopFolder, card.ticket);
  if (branches.length > 1) {
    await block(o, card, `several branches for ${card.ticket}: ${branches.join(', ')}`, false);
    return null;
  }
  // A session stopped In Review or Testing before it labelled its card ready-to-land: build it again from
  // In Progress. The loop made this move, so it isn't a fix round.
  if (FIX_FROM.has(card.column) && card.type !== 'epic' && card.type !== 'initiative') {
    const note = `Resuming: the last session on this card stopped at ${card.column} before it was ready to land`;
    await o.board.moveCard(card.id, COLUMN.inProgress, note);
    card = { ...card, column: COLUMN.inProgress };
  }
  const state = loadCardState(o, card);
  writeJson(cardFile(o, card.ticket), state);
  let prompt = `/temper:card ${card.ticket}`;
  if (card.type !== 'initiative' && (card.column === COLUMN.inProgress || branches.length === 1)) {
    prepareResume(o, card, branches[0]);
    prompt += ' resume';
  }
  return { card, state, prompt };
}

// Every move posts a `Moved to` comment: counting those, not polling the column, catches a bounce between ticks.
// `over` is the first fix round past the budget; read() says whether the card moved.
async function watchMoves(o, card, state) {
  const seen = new Set((await o.board.comments(card)).map((c) => c.id));
  let column = card.column;
  const watch = {
    over: null,
    async read() {
      let moved = false;
      let over = null;
      for (const c of sortByCreated(await o.board.comments(card))) {
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        const to = movedTo(c.content);
        if (!to) continue;
        moved = true;
        if (isFixRound(column, to)) over = addFixRound(o, card, state) ?? over;
        column = to;
      }
      watch.over ??= over;
      return moved;
    },
  };
  return watch;
}

// Fills `run` as output arrives: the last line, the usage, the result and when it last made progress.
async function startCard(o, card, prompt, run) {
  const remote = card.type === 'initiative' && o.remoteMode ? await o.remoteMode() : false;
  const { settingsPath, envFile } = writeCardSettings(o, card);
  const wrappers = writeWrappers(o);
  // Only the user's settings and the generated ones: a project's .claude/settings.json or .mcp.json, which a
  // landed card could have changed, would run its hooks and servers.
  const args = ['-p', prompt, '--settings', settingsPath, '--setting-sources', 'user', '--strict-mcp-config',
    '--permission-mode', 'bypassPermissions', '--output-format', 'stream-json', '--verbose',
    '--plugin-dir', o.pluginDir];
  const env = {
    ...o.env,
    PATH: `${wrappers}:${o.env.PATH ?? ''}`,
    TEMPER_ORIGIN: o.originPath,
    TEMPER_KANEO_PROJECT: o.projectId,
    TEMPER_CARD: card.ticket,
    CLAUDE_ENV_FILE: envFile,
    ...(remote ? { TEMPER_REMOTE_MODE: '1' } : {}),
  };
  const session = startSession({
    command: o.claude, args, cwd: o.loopFolder, env, pidFile: cardPidFile(o, card.ticket),
    stderrLog: path.join(o.dir, 'cards', `${card.ticket}.stderr.log`), secrets: o.secrets,
    killGraceMs: o.limits.killGraceMs,
    onLine: (text) => {
      const parsed = parseStreamLine(text, card.number);
      for (const line of parsed.lines) {
        o.post(line);
        run.lastLine = redact(line, o.secrets);
        if (FIX_LINE.test(line)) run.lastProgress = o.now();
      }
      if (parsed.usage) run.usage = parsed.usage;
      if (parsed.done) run.result = parsed.done;
    },
  });
  run.started = o.now();
  run.lastProgress = run.started;
  return session;
}

async function supervise(o, m, { card, state, session, run, moves }, head) {
  const aborted = new Promise((resolve) => {
    if (o.signal?.aborted) resolve();
    o.signal?.addEventListener('abort', resolve, { once: true });
  });
  while (!session.exit) {
    await Promise.race([session.exited, aborted, o.sleep(o.limits.tickMs)]);
    if (session.exit) break;
    if (o.signal?.aborted) { await session.stop(); break; }
    const nowHead = await headOf(o, card.ticket);
    if (nowHead && nowHead !== head) { head = nowHead; run.lastProgress = o.now(); }
    if (await moves.read().catch(() => false)) run.lastProgress = o.now();
    // The wrap-up session writes the Initiative's description itself: a heartbeat then could write over it.
    if (card.type !== 'initiative') await heartbeat(o, m, card.ticket).catch(() => {});
    const t = o.now();
    const over = moves.over
      ?? (state.elapsedMs + (t - run.started) > o.limits.hardMs ? `hard limit ${formatLimit(o.limits.hardMs)}` : null)
      ?? (t - run.lastProgress > o.limits.stallMs ? `stall ${formatLimit(o.limits.stallMs)}` : null);
    if (over) { await session.stop(); return over; }
    if (card.type === 'initiative') continue;
    // A session kept open after its card's end state (a background agent it never stopped) is stopped.
    const ended = await endState(o, card).then((e) => e.ended, () => run.endedAt !== null);
    run.endedAt = ended ? (run.endedAt ?? t) : null;
    if (run.endedAt !== null && o.now() - run.endedAt >= o.limits.endGraceMs) {
      run.endStopped = true;
      const grace = formatLimit(o.limits.endGraceMs);
      o.post(`#${card.number} auto: ended — stopped the session ${grace} after the card's end state`);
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
async function verdict(o, { card, state, session, run }, over) {
  if (over) return `budget exceeded — ${over}`;
  // The loop stopped it, so its exit says nothing about the card.
  if (run.endStopped && (await endState(o, card)).ended) return null;
  const { exit } = session;
  if (!run.result && exit.code !== 0) {
    const stderr = session.lastStderrLine();
    const said = stderr ? ` — stderr: ${redact(stderr, o.secrets).slice(0, 200)}` : '';
    return `card session exited ${exit.code ?? exit.signal}${said}`;
  }
  if (run.result && !run.result.exitOk) return `card session exited ${exit.code ?? exit.signal} with an error result`;
  if (card.type === 'initiative') return null;
  // A session that ends normally must leave its card in an end state, or nothing would ever pick it up again.
  const after = await endState(o, card);
  if (after.ended) return null;
  return state.elapsedMs > o.limits.hardMs
    ? `budget exceeded — hard limit ${formatLimit(o.limits.hardMs)}`
    : `card session ended at ${after.column}`;
}

async function runCard(o, m, given) {
  const prepared = await prepareCard(o, given);
  if (!prepared) return;
  const { card, state, prompt } = prepared;
  const moves = await watchMoves(o, card, state);
  const run = { started: null, lastProgress: null, lastLine: null, usage: null, result: null, endedAt: null,
    endStopped: false };
  const session = await startCard(o, card, prompt, run);
  const job = { card, state, session, run, moves };
  const head = await headOf(o, card.ticket);
  const failed = await session.spawned;
  if (failed && ['ENOENT', 'EACCES'].includes(failed.code)) throw new ClaudeMissing(`${o.claude}: ${failed.code}`);
  let over = await supervise(o, m, job, head);
  await session.reap();
  removeComposeProject(composeProjectFor(card.ticket, 'card'), { env: o.env });

  let last = null;
  if (!o.signal?.aborted) {
    // A move back to In Progress is often a session's last act, seconds before it exits and before any tick.
    await moves.read().catch(() => false);
    last = await o.board.getCard(card.id).catch(() => null);
  }
  over ??= moves.over;
  const ms = o.now() - run.started;
  account(o, card, state, ms, run.usage);
  // A session may Block its own card: the user's move out of Blocked must still reset the budget.
  if (last?.column === COLUMN.blocked) markBlocked(o, card);
  if (o.signal?.aborted && !over) return;

  const why = await verdict(o, job, over);
  if (why) await block(o, card, why, run.lastLine);
  const usage = run.usage ?? {};
  const tokens = `tokens in ${usage.input_tokens ?? 0} / out ${usage.output_tokens ?? 0}`;
  const cost = `cost $${(usage.cost_usd ?? 0).toFixed(2)}`;
  await o.board.comment(card.id, `Duration ${Math.round(ms / 60_000)} min, ${tokens}, ${cost}`);
}

async function endState(o, card) {
  const cards = await o.board.listCards();
  const after = cards.find((c) => c.id === card.id);
  return { ended: hasEnded(after, cards), column: after.column };
}

function sayIdle(o, m, cards) {
  if (m.idle) return;
  m.idle = true;
  const blocked = cards.filter((c) => c.column === COLUMN.blocked).length;
  o.post(`auto: idle — ${blocked ? `${blocked} Blocked, ` : ''}nothing Ready`);
}

// Land rolls an epic up to Testing after its last story; this catches Spikes and hand moves.
async function rollUps(o, cards) {
  for (const epic of cards.filter((c) => c.type === 'epic')) {
    const children = cards.filter((c) => c.parentId === epic.id);
    const to = epicRollUp(epic, children);
    if (to === COLUMN.testing) await o.board.moveCard(epic.id, COLUMN.testing, 'Every child card is Done');
    else if (to === COLUMN.done) {
      await o.board.moveCard(epic.id, COLUMN.done, 'Every child card is Done; one child, so no whole-flow cycle');
    }
    else if (to) await o.board.moveCard(epic.id, to, `Rolled up: #${firstStarted(children).number} has started`);
  }
}

async function rollUpStart(o, card) {
  if (!card.parentId || card.type === 'epic' || card.type === 'initiative') return;
  const parent = await o.board.getCard(card.parentId);
  // The card about to start is enough to roll its epic up.
  const to = epicRollUp(parent, [{ ...card, column: COLUMN.inProgress }]);
  if (to) await o.board.moveCard(parent.id, to, `Rolled up: #${card.number} has started`);
}

async function wrapUpOrIdle(o, m, cards, initiative) {
  if (!wrapUpDue(cards, initiative)) return 'idle';
  if (!initiative.labels.includes(LABEL.wrapped)) {
    await runCard(o, m, initiative);
    const after = await o.board.getCard(initiative.id);
    if (!after.labels.includes(LABEL.wrapped)) {
      const why = 'the wrap-up session ended without labelling the Initiative wrapped';
      if (after.column !== COLUMN.blocked) await block(o, initiative, why, null);
      return 'idle';
    }
  }
  await o.board.moveCard(initiative.id, COLUMN.done);
  o.post('auto: finished — every epic is Done, wrap-up on the Initiative');
  return 'finished';
}

export async function runCycle(opts) {
  const o = resolveOptions(opts);
  const m = memoOf(opts);
  const status = await cycle(o, m);
  if (status !== 'idle') m.idle = false;
  return status;
}

function noteUntyped(o, m, cards) {
  for (const c of cards.filter((x) => x.type === null && x.column === COLUMN.ready && !m.untyped.has(x.id))) {
    m.untyped.add(c.id);
    o.post(`auto: note — card #${c.number} is in Ready without a type: label; it won't be built`);
  }
}

async function cycle(o, m) {
  const cards = await o.board.listCards();
  noteUntyped(o, m, cards);
  resetAnswered(o, cards);
  // The active Initiative is the newest one not yet Done. With none, the loop still builds Ready cards and
  // follow-ups until the user stops it.
  const initiative = activeInitiative(cards);
  if (initiative?.column === COLUMN.ready) {
    await o.board.moveCard(initiative.id, COLUMN.inProgress, 'Back from Ready: the loop picks the Initiative up again');
    initiative.column = COLUMN.inProgress;
  }
  // One still in Grilling is a second ask being grilled: its description is the grill's, not the loop's.
  m.initiativeId = initiative?.column === COLUMN.inProgress ? initiative.id : undefined;
  await heartbeat(o, m, 'idle');

  if (initiative?.labels.includes(LABEL.paused)) {
    if (!m.paused) o.post('auto: paused — Paused label on the Initiative');
    m.paused = true;
    return 'paused';
  }
  m.paused = false;

  // Checked before any git call: a card session may have put a command in the loop folder's config, or a
  // symlink in place of its worktrees folder.
  const risky = distrustedConfig(o.loopFolder, o.host.origin) ?? worktreesDirProblem(o.loopFolder);
  const problem = risky ? `loop folder ${risky}; remove it` : checkoutProblem(o);
  if (problem) {
    if (m.waiting !== problem) o.post(`auto: waiting — ${problem}`);
    m.waiting = problem;
    return 'waiting';
  }
  m.waiting = null;

  const ready = cards.find((c) => c.labels.includes(LABEL.readyToLand));
  if (ready) {
    await landReady(o, ready);
    return 'landed';
  }

  await followUps(o, cards);
  await rollUps(o, cards);

  const card = legacyNextCard(await o.board.listCards());
  if (!card) {
    const status = await wrapUpOrIdle(o, m, cards, initiative);
    if (status === 'idle') sayIdle(o, m, await o.board.listCards());
    return status;
  }
  await rollUpStart(o, card);
  await runCard(o, m, card);
  return 'ran';
}

export const UNSANDBOXED_WARNING = 'auto: warning — cards run unsandboxed: run this loop only on a dedicated VM';
export class MacosRefused extends Error {
  constructor() { super(PLATFORM_REFUSAL); this.name = 'MacosRefused'; }
}

// A cycle that ran or landed a card goes straight on to the next; only these statuses wait a poll interval.
const SLEEPS_AFTER = new Set(['idle', 'paused', 'waiting']);

// Retries for ever with backoff so an outage can't end an overnight run; only a bad token or missing claude stops it.
export async function runLoop(given) {
  if ((given.platform ?? process.platform) === 'darwin') throw new MacosRefused();
  const o = resolveOptions(given);
  const opts = { ...given, claude: resolveClaude(given.claude, o.env) };
  o.post(UNSANDBOXED_WARNING);
  await reapLeftovers(o);
  // Before any session starts: a card could overwrite an object file the bare repo shares (unshareObjects).
  const unshared = o.host.unshare();
  if (unshared) o.post(`auto: unshared ${unshared} object files the bare repo shared with a hard-linked clone`);
  let backoff = 0;
  while (!o.signal?.aborted) {
    let status;
    try {
      status = await runCycle(opts);
      if (backoff) o.post('auto: resumed');
      backoff = 0;
    } catch (err) {
      if (o.signal?.aborted) return;
      if (err.status === 401) throw new Error('Kaneo rejected the token');
      if (err instanceof ClaudeMissing) throw err;
      const reason = err.message.split('\n')[0];
      const what = err instanceof KaneoError ? `Kaneo unreachable (${reason})` : `cycle failed (${reason})`;
      if (!backoff) o.post(`auto: waiting — ${what}`);
      backoff = backoff ? Math.min(backoff * 2, o.limits.backoffMaxMs) : o.limits.backoffMs;
      await o.sleep(backoff);
      continue;
    }
    if (SLEEPS_AFTER.has(status)) await o.sleep(o.pollMs());
  }
}
