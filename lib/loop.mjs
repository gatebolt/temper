import { execFile, execFileSync, spawn } from 'node:child_process';
import { accessSync, appendFileSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { COLUMNS, MARKER, activeInitiative } from './board.mjs';
import { appendEvent, redact } from './events.mjs';
import { defaultBranch, unshareObjects } from './githost/plain.mjs';
import { parseStreamLine } from './relay.mjs';
import { SAFE_GIT, distrustedConfig, requireRepoArgs, safeGitEnv, worktreesDirProblem } from './safe-git.mjs';
import { nodeCommand } from './settings.mjs';
import { composeProjectFor, removeComposeProject } from './docker-cleanup.mjs';
import { RUN_ID_VAR, carriesRunId, newRunId, reapRun } from './reap.mjs';

const ROOT = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..');
const SETTINGS_BIN = path.join(ROOT, 'bin', 'temper-settings');
const DEFAULT_LIMITS = { stallMs: 1_200_000, hardMs: 3_600_000, fixRounds: 3, killGraceMs: 10_000, backoffMs: 65_000, backoffMaxMs: 600_000 };
const HEARTBEAT_MS = 300_000;
const FIX_FROM = new Set(['In Review', 'Testing']);
// An epic is In Progress from then on.
const STARTED = new Set(['In Progress', 'In Review', 'Testing', 'Blocked', 'Done']);
const FIX_LINE = /^#\d+ [a-z][\w-]*: fixes — /;

const gitAsync = promisify(execFile);
const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The kill grace runs on its own timer: the loop's stop signal, which cuts every other wait short, must not cut it.
const settlesWithin = (promise, ms) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(false), ms);
  promise.then(() => { clearTimeout(timer); resolve(true); });
});

// Without claude no card can run, so the loop stops instead of Blocking every card in turn.
export class ClaudeMissing extends Error {
  constructor(detail) {
    super('claude not found');
    this.name = 'ClaudeMissing';
    this.detail = detail;
  }
}

const executable = (file) => { try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; } };

// Resolved once: `given`, else the first executable claude on PATH (not a shell alias).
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
const git = (args) => execFileSync('git', [...SAFE_GIT, ...requireRepoArgs(args)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: safeGitEnv() }).trim();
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
  o.dir = path.join(home, '.claude', 'temper-auto', o.projectId);
  o.secrets = [env.TEMPER_KANEO_TOKEN].filter(Boolean);
  o.post = (line) => appendEvent(o.projectId, line, { home, secrets: o.secrets });
  return o;
}

function memoOf(opts) {
  if (!memos.has(opts)) memos.set(opts, { paused: false, waiting: null, idle: false, lastHeartbeat: -Infinity, untyped: new Set() });
  return memos.get(opts);
}

// A file a crash cut short is set aside as <file>.corrupt and said once; the loop carries on from `fallback`.
function readJson(o, file, fallback) {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    renameSync(file, `${file}.corrupt`);
    o.post(`auto: note — ${path.relative(o.dir, file)} was unreadable (${err.message.split('\n')[0]}); kept as ${path.basename(file)}.corrupt and started afresh`);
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

// Untracked paths under .claude/worktrees/ are the cards' own worktrees, so they don't count.
function checkoutProblem(o) {
  const status = git(['-C', o.loopFolder, 'status', '--porcelain', '--untracked-files=all']);
  const dirty = status.split('\n').filter(Boolean)
    .filter((l) => !(l.startsWith('?? ') && l.slice(3).replace(/^"/, '').startsWith('.claude/worktrees/')));
  if (dirty.length) return 'main checkout has uncommitted changes';
  const main = defaultBranch(o.originPath);
  if (git(['-C', o.loopFolder, 'branch', '--show-current']) !== main) return `main checkout is not on ${main}`;
  return null;
}

function findBranches(o, ticket) {
  const own = new RegExp(`(^|/)${ticket.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(-|$)`, 'i');
  return git(['-C', o.loopFolder, 'branch', '--list', '--format=%(refname:short)']).split('\n').filter((b) => own.test(b));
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
  const fresh = { fixRounds: 0, startedAt: new Date(o.now()).toISOString(), elapsedMs: 0, tokens: { input: 0, output: 0 }, costUsd: 0 };
  if (card.column === 'Ready') return fresh;
  return readJson(o, cardFile(o, card.ticket), fresh);
}

async function block(o, card, reason, gotTo) {
  const note = gotTo === false ? `Needs you: ${reason}` : `Needs you: ${reason}. Got to: ${gotTo ?? 'no progress line yet'}`;
  await o.board.moveCard(card.id, 'Blocked', note);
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
    if (card.column === 'Blocked') {
      if (!state.blocked) writeJson(file, { ...state, blocked: true });
    } else if (state.blocked) {
      writeJson(file, loadCardState(o, { ...card, column: 'Ready' }));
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
  const result = await o.land(card);
  if (o.signal?.aborted) return;
  const after = await o.board.getCard(card.id);
  // A land that went to Blocked (a Claude config change, say) spends no fix round; leaving Blocked resets it.
  if (after.column === 'Blocked') markBlocked(o, card);
  const failed = result ? !result.ok && !result.aborted && !result.skip : FIX_FROM.has(card.column);
  if (!(failed && after.column === 'In Progress')) return;
  const state = readJson(o, cardFile(o, card.ticket), loadCardState(o, { ...card, column: 'In Progress' }));
  const over = addFixRound(o, card, state);
  if (over) await block(o, card, `budget exceeded — ${over}`, result?.reason ? `land failed: ${result.reason}` : 'land failed');
}

// The column a board move's comment names, or null for any other comment.
const MOVED = `${MARKER} Moved to `;
const movedTo = (content) => {
  const text = String(content ?? '');
  if (!text.startsWith(MOVED)) return null;
  const name = text.slice(MOVED.length).split('\n')[0].trim();
  return COLUMNS.find((c) => c.toLowerCase() === name.toLowerCase()) ?? name;
};
const sortByCreated = (comments) => [...comments].sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));

// Done-card comments after "Moved to Done" are follow-ups; one Done card is re-read per cycle to spare the rate
// limit.

async function followUps(o, cards) {
  const state = loadState(o);
  const handled = new Set(state.handledComments ?? []);
  const known = new Set(state.doneCards ?? []);
  const done = cards.filter((c) => c.column === 'Done' && c.type !== null && c.type !== 'initiative');
  const fresh = done.filter((c) => !known.has(c.id));
  const old = done.filter((c) => known.has(c.id));
  const cursor = state.scanCursor ?? 0;
  const toRead = [...fresh, ...(old.length ? [old[cursor % old.length]] : [])];
  const save = () => saveState(o, { ...state, handledComments: [...handled], doneCards: [...known], scanCursor: old.length ? (cursor + 1) % old.length : 0 });

  for (const card of toRead) {
    const comments = sortByCreated(await o.board.comments(card));
    if (!known.has(card.id)) {
      const doneAt = comments.findLastIndex((c) => String(c.content ?? '').startsWith(`${MARKER} Moved to Done`));
      for (const c of doneAt >= 0 ? comments.slice(0, doneAt) : comments) handled.add(c.id);
      known.add(card.id);
      save();
    }
    for (const c of comments) {
      const text = String(c.content ?? '').trim();
      if (handled.has(c.id) || text.startsWith(MARKER) || !text) continue;
      const gist = text.split('\n')[0].slice(0, 60);
      const made = await o.board.createCard({
        type: 'improvement',
        title: `Follow-up to ${card.ticket}: ${gist}`,
        description: `From a comment on ${card.ticket} (${card.title}):\n\n${text.split('\n').map((l) => `> ${l}`).join('\n')}`,
        column: 'Backlog',
      });
      await o.board.link(card.id, made.id, 'blocks');
      handled.add(c.id);
      save();
    }
  }
  save();
}

function regenerateSettings(o, card) {
  const { TEMPER_KANEO_TOKEN, ...env } = o.env;
  execFileSync(process.execPath, [SETTINGS_BIN, '--loop-folder', o.loopFolder, '--origin', o.originPath, '--project', o.projectId,
    '--kaneo-url', o.env.TEMPER_KANEO_URL, '--out', o.settingsPath,
    '--compose-project', composeProjectFor(card.ticket, 'card')], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return path.join(path.dirname(o.settingsPath), `${path.basename(o.settingsPath, '.json')}.env.sh`);
}

// Wrappers call this loop's Node by absolute path: a version manager's per-shell dir can disappear.
function writeWrappers(o) {
  const dir = path.join(o.dir, 'bin');
  mkdirSync(dir, { recursive: true });
  const scripts = {
    gh: path.join(o.pluginDir, 'shims', 'gh'),
    'temper-board': path.join(o.pluginDir, 'bin', 'temper-board'),
    'temper-gates': path.join(o.pluginDir, 'bin', 'temper-gates'),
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
  const from = branch ? `resuming from branch ${branch} at ${git(['-C', o.loopFolder, 'rev-parse', '--short', `refs/heads/${branch}`])}` : 'no branch, starting over';
  o.post(`#${card.number} auto: resume — ${from}`);
}

const cardPidFile = (o) => path.join(o.dir, 'card.pid');
const groupAlive = (pgid) => { try { process.kill(-pgid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };

// A loop that was SIGKILLed left its card session running in its own process group: stop it first. After a
// reboot the pid can be anyone's, so only a process still carrying the session's run id is stopped.
async function reapLeftover(o) {
  const file = cardPidFile(o);
  if (!existsSync(file)) return;
  const [pidText, runId = ''] = readFileSync(file, 'utf8').trim().split(/\s+/);
  const pgid = Number(pidText);
  if (Number.isInteger(pgid) && pgid > 1 && groupAlive(pgid)) {
    if (/^[0-9a-f]+$/.test(runId) && carriesRunId(pgid, runId)) {
      try { process.kill(-pgid, 'SIGTERM'); } catch { /* gone */ }
      for (let waited = 0; waited < o.limits.killGraceMs && groupAlive(pgid); waited += 50) await realSleep(50);
      if (groupAlive(pgid)) { try { process.kill(-pgid, 'SIGKILL'); } catch { /* gone */ } }
      reapRun({ runId });
      o.post('auto: stopped a leftover card session');
    } else {
      o.post(`auto: note — card.pid names process ${pgid}, which can't be shown to be a card session; left it running`);
    }
  }
  rmSync(file, { force: true });
}

function lastStderrLine(file, from) {
  try {
    const text = readFileSync(file, 'utf8').slice(from);
    return text.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? null;
  } catch { return null; }
}

// The card's branch head, read in the loop folder: never git inside the card's worktree.
async function headOf(o, ticket) {
  try {
    const [branch, other] = findBranches(o, ticket);
    if (!branch || other) return null;
    return (await gitAsync('git', [...SAFE_GIT, '-C', o.loopFolder, 'rev-parse', `refs/heads/${branch}`], { env: safeGitEnv() })).stdout.trim();
  } catch { return null; }
}

async function runCard(o, m, given) {
  let card = given;
  const branches = card.type === 'initiative' ? [] : findBranches(o, card.ticket);
  if (branches.length > 1) {
    await block(o, card, `several branches for ${card.ticket}: ${branches.join(', ')}`, false);
    return;
  }
  // A session stopped In Review or Testing before it labelled its card ready-to-land: build it again from
  // In Progress. The loop made this move, so it isn't a fix round.
  if (FIX_FROM.has(card.column) && card.type !== 'epic' && card.type !== 'initiative') {
    await o.board.moveCard(card.id, 'In Progress', `Resuming: the last session on this card stopped at ${card.column} before it was ready to land`);
    card = { ...card, column: 'In Progress' };
  }
  const state = loadCardState(o, card);
  writeJson(cardFile(o, card.ticket), state);
  let prompt = `/temper:card ${card.ticket}`;
  if (card.type !== 'initiative' && (card.column === 'In Progress' || branches.length === 1)) {
    prepareResume(o, card, branches[0]);
    prompt += ' resume';
  }
  const envFile = regenerateSettings(o, card);
  const wrappers = writeWrappers(o);
  // Every move posts a `Moved to` comment: counting those, not polling the column, catches a bounce between ticks.
  const seen = new Set((await o.board.comments(card)).map((c) => c.id));
  let column = card.column;
  const readMoves = async () => {
    let moved = false;
    let over = null;
    for (const c of sortByCreated(await o.board.comments(card))) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      const to = movedTo(c.content);
      if (!to) continue;
      moved = true;
      if (FIX_FROM.has(column) && to === 'In Progress') over = addFixRound(o, card, state) ?? over;
      column = to;
    }
    return { moved, over };
  };

  // Only the user's settings and the generated ones: a project's .claude/settings.json or .mcp.json, which a
  // landed card could have changed, would run its hooks and servers.
  const args = ['-p', prompt, '--settings', o.settingsPath, '--setting-sources', 'user', '--strict-mcp-config',
    '--permission-mode', 'bypassPermissions', '--output-format', 'stream-json', '--verbose', '--plugin-dir', o.pluginDir];
  const remote = card.type === 'initiative' && o.remoteMode ? await o.remoteMode() : false;
  const runId = newRunId();
  const env = {
    ...o.env,
    PATH: `${wrappers}:${o.env.PATH ?? ''}`,
    TEMPER_ORIGIN: o.originPath,
    TEMPER_KANEO_PROJECT: o.projectId,
    TEMPER_CARD: card.ticket,
    CLAUDE_ENV_FILE: envFile,
    // Marker so reap finds setsid descendants.
    [RUN_ID_VAR]: runId,
    ...(remote ? { TEMPER_REMOTE_MODE: '1' } : {}),
  };
  const stderrLog = path.join(o.dir, 'cards', `${card.ticket}.stderr.log`);
  mkdirSync(path.dirname(stderrLog), { recursive: true });
  const stderrFrom = existsSync(stderrLog) ? statSync(stderrLog).size : 0;
  const child = spawn(o.claude, args, { cwd: o.loopFolder, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  createInterface({ input: child.stderr }).on('line', (text) => appendFileSync(stderrLog, `${redact(text, o.secrets)}\n`));
  // The session leads its own process group; a loop that dies uncleanly leaves this for the next to stop.
  if (child.pid) writeFileSync(cardPidFile(o), `${child.pid} ${runId}\n`);
  const started = o.now();
  let lastProgress = started;
  let lastLine = null;
  let usage = null;
  let result = null;
  let exit = null;
  const exited = new Promise((resolve) => {
    child.on('exit', (code, signal) => resolve((exit = { code, signal })));
    child.on('error', (err) => resolve((exit = { code: err.code ?? 'spawn error', signal: null, spawnError: !child.pid })));
  });
  const closed = new Promise((resolve) => child.on('close', resolve));
  createInterface({ input: child.stdout }).on('line', (text) => {
    const parsed = parseStreamLine(text, card.number);
    for (const line of parsed.lines) {
      o.post(line);
      lastLine = redact(line, o.secrets);
      if (FIX_LINE.test(line)) lastProgress = o.now();
    }
    if (parsed.usage) usage = parsed.usage;
    if (parsed.done) result = parsed.done;
  });
  const group = (sig) => { try { process.kill(-child.pid, sig); } catch { /* already gone */ } };
  const stop = async () => {
    group('SIGTERM');
    if (!(await settlesWithin(exited, o.limits.killGraceMs)) && !exit) group('SIGKILL');
    await exited;
  };
  const aborted = new Promise((resolve) => {
    if (o.signal?.aborted) resolve();
    o.signal?.addEventListener('abort', resolve, { once: true });
  });

  let head = await headOf(o, card.ticket);
  await Promise.race([exited, realSleep(0)]);
  if (exit?.spawnError) {
    rmSync(cardPidFile(o), { force: true });
    if (['ENOENT', 'EACCES'].includes(exit.code)) throw new ClaudeMissing(`${o.claude}: ${exit.code}`);
  }
  let reason = null;
  while (!exit) {
    await Promise.race([exited, aborted, o.sleep(o.limits.tickMs)]);
    if (exit) break;
    if (o.signal?.aborted) { await stop(); break; }
    const nowHead = await headOf(o, card.ticket);
    if (nowHead && nowHead !== head) { head = nowHead; lastProgress = o.now(); }
    const moves = await readMoves().catch(() => null);
    if (moves?.moved) lastProgress = o.now();
    if (moves?.over) reason = moves.over;
    // The wrap-up session writes the Initiative's description itself: a heartbeat then could write over it.
    if (card.type !== 'initiative') await heartbeat(o, m, card.ticket).catch(() => {});
    const t = o.now();
    if (!reason && state.elapsedMs + (t - started) > o.limits.hardMs) reason = `hard limit ${formatLimit(o.limits.hardMs)}`;
    if (!reason && t - lastProgress > o.limits.stallMs) reason = `stall ${formatLimit(o.limits.stallMs)}`;
    if (reason) { await stop(); break; }
  }
  // Whatever the session left running in its process group goes with it, which also lets stdout close.
  group('SIGTERM');
  if (!(await settlesWithin(closed, o.limits.killGraceMs))) group('SIGKILL');
  reapRun({ rootPid: child.pid, runId });
  rmSync(cardPidFile(o), { force: true });
  removeComposeProject(composeProjectFor(card.ticket, 'card'), { env: o.env });

  // A move back to In Progress is often a session's last act, seconds before it exits and before any tick.
  let last = null;
  if (!o.signal?.aborted) {
    const moves = await readMoves().catch(() => null);
    if (moves?.over && !reason) reason = moves.over;
    last = await o.board.getCard(card.id).catch(() => null);
  }
  const ms = o.now() - started;
  state.elapsedMs += ms;
  state.tokens.input += usage?.input_tokens ?? 0;
  state.tokens.output += usage?.output_tokens ?? 0;
  state.costUsd = (state.costUsd ?? 0) + (usage?.cost_usd ?? 0);
  writeJson(cardFile(o, card.ticket), state);
  // A session may Block its own card: the user's move out of Blocked must still reset the budget.
  if (last?.column === 'Blocked') markBlocked(o, card);
  if (o.signal?.aborted && !reason) return;

  const stderr = lastStderrLine(stderrLog, stderrFrom);
  const said = stderr ? ` — stderr: ${redact(stderr, o.secrets).slice(0, 200)}` : '';
  if (!reason && !result && exit.code !== 0) reason = `card session exited ${exit.code ?? exit.signal}${said}`;
  else if (!reason && result && !result.exitOk) reason = `card session exited ${exit.code ?? exit.signal} with an error result`;
  else if (reason) reason = `budget exceeded — ${reason}`;
  else if (card.type !== 'initiative') {
    // A session that ends normally must leave its card in an end state, or nothing would ever pick it up again.
    const after = await endState(o, card);
    if (!after.ended) {
      reason = state.elapsedMs > o.limits.hardMs
        ? `budget exceeded — hard limit ${formatLimit(o.limits.hardMs)}`
        : `card session ended at ${after.column}`;
    }
  }
  if (reason) await block(o, card, reason, lastLine);
  await o.board.comment(card.id, `Duration ${Math.round(ms / 60_000)} min, tokens in ${usage?.input_tokens ?? 0} / out ${usage?.output_tokens ?? 0}, cost $${(usage?.cost_usd ?? 0).toFixed(2)}`);
}

// Where a card session may leave its card: ready to land, Done or Blocked, or waiting on a blocker, as an epic
// waits on its Bug cards.
async function endState(o, card) {
  const cards = await o.board.listCards();
  const after = cards.find((c) => c.id === card.id);
  const done = new Set(cards.filter((c) => c.column === 'Done').map((c) => c.id));
  const ended = after.labels.includes('ready-to-land') || ['Done', 'Blocked'].includes(after.column)
    || after.blockedBy.some((id) => !done.has(id));
  return { ended, column: after.column };
}

function sayIdle(o, m, cards) {
  if (m.idle) return;
  m.idle = true;
  const blocked = cards.filter((c) => c.column === 'Blocked').length;
  o.post(`auto: idle — ${blocked ? `${blocked} Blocked, ` : ''}nothing Ready`);
}

// An epic goes to Testing once all its children are Done; land does it for the last story, this catches Spikes
// and hand moves.
async function rollUps(o, cards) {
  for (const epic of cards.filter((c) => c.type === 'epic' && ['Backlog', 'Ready', 'In Progress'].includes(c.column))) {
    const children = cards.filter((c) => c.parentId === epic.id);
    if (children.length && children.every((c) => c.column === 'Done')) {
      await o.board.moveCard(epic.id, 'Testing', 'Every child card is Done');
    } else if (epic.column !== 'In Progress' && children.some((c) => STARTED.has(c.column))) {
      await o.board.moveCard(epic.id, 'In Progress', `Rolled up: #${children.find((c) => STARTED.has(c.column)).number} has started`);
    }
  }
}

async function rollUpStart(o, card) {
  if (!card.parentId || card.type === 'epic' || card.type === 'initiative') return;
  const parent = await o.board.getCard(card.parentId);
  if (parent?.type !== 'epic' || !['Backlog', 'Ready'].includes(parent.column)) return;
  await o.board.moveCard(parent.id, 'In Progress', `Rolled up: #${card.number} has started`);
}

async function wrapUpOrIdle(o, m, cards, initiative) {
  if (initiative?.column !== 'In Progress') return 'idle';
  const epicsDone = cards.filter((c) => c.type === 'epic').every((c) => c.column === 'Done');
  // The user's own cards never hold up the wrap-up.
  const busy = cards.some((c) => c.type !== null && c.type !== 'initiative' && COLUMNS.includes(c.column) && !['Backlog', 'Done'].includes(c.column));
  if (!epicsDone || busy) return 'idle';
  if (!initiative.labels.includes('wrapped')) {
    await runCard(o, m, initiative);
    const after = await o.board.getCard(initiative.id);
    if (!after.labels.includes('wrapped')) {
      if (after.column !== 'Blocked') await block(o, initiative, 'the wrap-up session ended without labelling the Initiative wrapped', null);
      return 'idle';
    }
  }
  await o.board.moveCard(initiative.id, 'Done');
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
  for (const c of cards.filter((x) => x.type === null && x.column === 'Ready' && !m.untyped.has(x.id))) {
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
  if (initiative?.column === 'Ready') {
    await o.board.moveCard(initiative.id, 'In Progress', 'Back from Ready: the loop picks the Initiative up again');
    initiative.column = 'In Progress';
  }
  // One still in Grilling is a second ask being grilled: its description is the grill's, not the loop's.
  m.initiativeId = initiative?.column === 'In Progress' ? initiative.id : undefined;
  await heartbeat(o, m, 'idle');

  if (initiative?.labels.includes('Paused')) {
    if (!m.paused) o.post('auto: paused — Paused label on the Initiative');
    m.paused = true;
    return 'paused';
  }
  m.paused = false;

  // Checked before any git call: a card session may have put a command in the loop folder's config, or a
  // symlink in place of its worktrees folder.
  const risky = distrustedConfig(o.loopFolder, o.originPath) ?? worktreesDirProblem(o.loopFolder);
  const problem = risky ? `loop folder ${risky}; remove it` : checkoutProblem(o);
  if (problem) {
    if (m.waiting !== problem) o.post(`auto: waiting — ${problem}`);
    m.waiting = problem;
    return 'waiting';
  }
  m.waiting = null;

  const ready = cards.find((c) => c.labels.includes('ready-to-land'));
  if (ready) {
    await landReady(o, ready);
    return 'landed';
  }

  await followUps(o, cards);
  await rollUps(o, cards);

  const card = await o.board.nextCard();
  if (!card) {
    const status = await wrapUpOrIdle(o, m, cards, initiative);
    if (status === 'idle') sayIdle(o, m, await o.board.listCards());
    return status;
  }
  await rollUpStart(o, card);
  await runCard(o, m, card);
  return 'ran';
}

export const MACOS_REFUSAL = 'Unattended runs are Linux-only, on a dedicated VM: the loop refuses macOS.';
export const UNSANDBOXED_WARNING = 'auto: warning — cards run unsandboxed: run this loop only on a dedicated VM';
export class MacosRefused extends Error {
  constructor() { super(MACOS_REFUSAL); this.name = 'MacosRefused'; }
}

// Retries for ever with backoff (65 s to 10 min) so an outage can't end an overnight run; only a bad token or
// missing claude stops it.
export async function runLoop(given) {
  if ((given.platform ?? process.platform) === 'darwin') throw new MacosRefused();
  const o = resolveOptions(given);
  const opts = { ...given, claude: resolveClaude(given.claude, o.env) };
  o.post(UNSANDBOXED_WARNING);
  await reapLeftover(o);
  // A loop folder cloned before clones were --no-hardlinks shares object files with the bare repo, which a
  // card session could overwrite through it: the sharing goes before any session starts.
  const unshared = unshareObjects(o.originPath);
  if (unshared) o.post(`auto: unshared ${unshared} object files the bare repo shared with a hard-linked clone`);
  let backoff = 0;
  while (!o.signal?.aborted) {
    try {
      await runCycle(opts);
      if (backoff) o.post('auto: resumed');
      backoff = 0;
    } catch (err) {
      if (o.signal?.aborted) return;
      if (err.status === 401) throw new Error('Kaneo rejected the token');
      if (err instanceof ClaudeMissing) throw err;
      const reason = err.message.split('\n')[0];
      if (!backoff) o.post(`auto: waiting — ${err.name === 'KaneoError' ? `Kaneo unreachable (${reason})` : `cycle failed (${reason})`}`);
      backoff = backoff ? Math.min(backoff * 2, o.limits.backoffMaxMs) : o.limits.backoffMs;
      await o.sleep(backoff);
      continue;
    }
    await o.sleep(o.pollMs());
  }
}
