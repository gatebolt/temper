import { execFile, execFileSync, spawn } from 'node:child_process';
import { accessSync, appendFileSync, chmodSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { COLUMNS, MARKER } from './board.mjs';
import { appendEvent, redact } from './events.mjs';
import { defaultBranch, unshareObjects } from './githost/plain.mjs';
import { parseStreamLine } from './relay.mjs';
import { SAFE_GIT, distrustedConfig, requireRepoArgs, safeGitEnv, temperMdOnMain, worktreesDirProblem } from './safe-git.mjs';
import { removeOldRunHomes, removeTree } from './run-home.mjs';
import { nodeCommand, shellWord, withoutAgentSockets } from './settings.mjs';
import { networkHosts } from './temper-md.mjs';
import { composeProjectFor, removeComposeProject } from './docker-cleanup.mjs';
import { detectDockerSocket } from './sandbox-run.mjs';
import { RUN_ID_VAR, newRunId, reapRun } from './reap.mjs';

const ROOT = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..');
const SETTINGS_BIN = path.join(ROOT, 'bin', 'temper-settings');
const DEFAULT_LIMITS = { stallMs: 1_200_000, hardMs: 3_600_000, fixRounds: 3, killGraceMs: 10_000, backoffMs: 65_000, backoffMaxMs: 600_000 };
const HEARTBEAT_MS = 300_000;
const FIX_FROM = new Set(['In Review', 'Testing']);
// The columns a child card is in once its work has begun: its epic is In Progress from then on.
const STARTED = new Set(['In Progress', 'In Review', 'Testing', 'Blocked', 'Done']);
const FIX_LINE = /^#\d+ [a-z][\w-]*: fixes — /;

const gitAsync = promisify(execFile);
const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Without claude no card can run, so the loop stops instead of Blocking every card in turn.
export class ClaudeMissing extends Error {
  constructor(detail) {
    super('claude not found');
    this.name = 'ClaudeMissing';
    this.detail = detail;
  }
}

const executable = (file) => { try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; } };

// The claude binary a loop runs, resolved once at its start: `given` (an absolute path, as /temper:auto
// passes from `command -v claude`), else the first executable `claude` on PATH. A shell alias is not one.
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

const readJson = (file, fallback) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : fallback);
function writeJson(file, value) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}
const cardFile = (o, ticket) => path.join(o.dir, 'cards', `${ticket}.json`);
const loadState = (o) => readJson(path.join(o.dir, 'state.json'), {});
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

// Every local branch named for the ticket: `<kind>/<ticket>-…`, without regard to case.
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
  // A card picked from Ready starts a new budget: it is new, or the user has answered its Blocked note.
  if (card.column === 'Ready') return fresh;
  return readJson(cardFile(o, card.ticket), fresh);
}

async function block(o, card, reason, gotTo) {
  const note = gotTo === false ? `Needs you: ${reason}` : `Needs you: ${reason}. Got to: ${gotTo ?? 'no progress line yet'}`;
  await o.board.moveCard(card.id, 'Blocked', note);
  markBlocked(o, card);
  o.post(`#${card.number} auto: blocked — ${reason}`);
}

// A card's budget (fix rounds, time, tokens) starts again once the user has answered its Blocked note,
// which they do by moving it out of Blocked, to any column: an epic moved back never passes through the
// Ready pick that starts a new card's budget, as the loop rolls it straight on to Testing. So the card's
// state records that it was Blocked, and the first cycle that finds it elsewhere starts it afresh.
function markBlocked(o, card) {
  const file = cardFile(o, card.ticket);
  if (!existsSync(file)) return;
  const state = readJson(file, null);
  if (state && !state.blocked) writeJson(file, { ...state, blocked: true });
}

function resetAnswered(o, cards) {
  for (const card of cards) {
    if (!card.ticket) continue;
    const file = cardFile(o, card.ticket);
    if (!existsSync(file)) continue;
    const state = readJson(file, null);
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
  // A land that went to Blocked (the environment, say) spends no fix round; leaving Blocked resets it.
  if (after.column === 'Blocked') markBlocked(o, card);
  // A land that failed sends its card back In Progress: a fix round, from whichever column it was landed.
  const failed = result ? !result.ok && !result.aborted && !result.skip : FIX_FROM.has(card.column);
  if (!(failed && after.column === 'In Progress')) return;
  const state = readJson(cardFile(o, card.ticket), loadCardState(o, { ...card, column: 'In Progress' }));
  const over = addFixRound(o, card, state);
  // The note names what failed (a gate's command and its first error line), so the user needn't dig.
  if (over) await block(o, card, `budget exceeded — ${over}`, result?.reason ? `land failed: ${result.reason}` : 'land failed');
}

// Follow-ups come from comments left on a card after it reached Done. The first time a card is
// seen in Done, comments from before its last "Moved to Done" are recorded as handled: answers to a Blocked
// note are not follow-ups. After that one Done card is re-read per cycle, in turn, to stay cheap on the
// rate limit. Only temper's cards, those with a type label, are read: a linked project's own cards aren't.
// Oldest first by createdAt where Kaneo gives one; the sort is stable, so list order breaks ties.
const sortByCreated = (comments) => [...comments].sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));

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

// The card session's settings and env file, with the default branch's Network: hosts (never the card's
// own) and its compose project, and a fresh run home. Returns the env file, for CLAUDE_ENV_FILE, and the
// run home, which goes once the session has ended.
function regenerateSettings(o, card, hosts) {
  const { TEMPER_KANEO_TOKEN, ...env } = o.env;
  const out = execFileSync(process.execPath, [SETTINGS_BIN, '--loop-folder', o.loopFolder, '--origin', o.originPath, '--project', o.projectId,
    '--kaneo-url', o.env.TEMPER_KANEO_URL, '--out', o.settingsPath, '--network', hosts.join(' ') || 'none',
    '--compose-project', composeProjectFor(card.ticket, 'card')], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const runHome = out.split('\n')[1]?.trim() || null;
  return { envFile: path.join(path.dirname(o.settingsPath), `${path.basename(o.settingsPath, '.json')}.env.sh`), runHome };
}

// The Network: line on the default branch, as hosts; throws when it holds something that isn't a host.
function networkOnMain(o) {
  const text = temperMdOnMain(o.originPath, defaultBranch(o.originPath));
  return text === null ? [] : networkHosts(text);
}

// The commands a card session runs by name, as wrappers that start this loop's own Node by absolute path:
// with Node from fnm or nvm, a `#!/usr/bin/env node` script depends on PATH, and a version manager's
// per-shell dir can go away. Regenerated per card, outside every path a card session may write.
function writeWrappers(o) {
  const dir = path.join(o.dir, 'bin');
  mkdirSync(dir, { recursive: true });
  const scripts = { gh: path.join(o.pluginDir, 'shims', 'gh'), 'temper-board': path.join(o.pluginDir, 'bin', 'temper-board') };
  for (const [name, script] of Object.entries(scripts)) {
    const file = path.join(dir, name);
    // A card session's commands run with the run home as HOME (CLAUDE_ENV_FILE); temper's own scripts
    // get the real one back, where the event log lives.
    writeFileSync(file, `#!/bin/sh\nexport HOME=${shellWord(o.home)}\nexec ${nodeCommand(script)} "$@"\n`);
    chmodSync(file, 0o755);
  }
  return dir;
}

// The runner never touches the loop folder's worktrees or its .git/worktrees, which cards can write: the
// resumed session discards its own uncommitted work, and prunes a stale entry itself (skills/card).
function prepareResume(o, card, branch) {
  const from = branch ? `resuming from branch ${branch} at ${git(['-C', o.loopFolder, 'rev-parse', '--short', `refs/heads/${branch}`])}` : 'no branch, starting over';
  o.post(`#${card.number} auto: resume — ${from}`);
}

const cardPidFile = (o) => path.join(o.dir, 'card.pid');
const groupAlive = (pgid) => { try { process.kill(-pgid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };

// A loop that was SIGKILLed left its card session running in its own process group: stop it first.
async function reapLeftover(o) {
  const file = cardPidFile(o);
  if (!existsSync(file)) return;
  const pgid = Number(readFileSync(file, 'utf8').trim());
  if (Number.isInteger(pgid) && pgid > 1 && groupAlive(pgid)) {
    try { process.kill(-pgid, 'SIGTERM'); } catch { /* gone */ }
    for (let waited = 0; waited < o.limits.killGraceMs && groupAlive(pgid); waited += 50) await realSleep(50);
    if (groupAlive(pgid)) { try { process.kill(-pgid, 'SIGKILL'); } catch { /* gone */ } }
    o.post('auto: stopped a leftover card session');
  }
  rmSync(file, { force: true });
}

// The last non-empty line a card session wrote to stderr this run, from its per-card log.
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
  // A card whose ticket already has a branch carries on from it, wherever it was picked from.
  if (card.type !== 'initiative' && (card.column === 'In Progress' || branches.length === 1)) {
    prepareResume(o, card, branches[0]);
    prompt += ' resume';
  }
  let hosts;
  try { hosts = networkOnMain(o); } catch (err) {
    await block(o, card, `the Network: line on the default branch: ${err.message}`, false);
    return;
  }
  const { envFile, runHome } = regenerateSettings(o, card, hosts);
  const wrappers = writeWrappers(o);

  // Only the user's settings and the generated ones: a project's .claude/settings.json or .mcp.json, which a
  // landed card could have changed, would run its hooks and servers outside the sandbox.
  const args = ['-p', prompt, '--settings', o.settingsPath, '--setting-sources', 'user', '--strict-mcp-config',
    '--permission-mode', 'bypassPermissions', '--output-format', 'stream-json', '--verbose', '--plugin-dir', o.pluginDir];
  const remote = card.type === 'initiative' && o.remoteMode ? await o.remoteMode() : false;
  const runId = newRunId();
  const env = {
    // Less the agent and bus sockets, which would let the session act outside its sandbox.
    ...withoutAgentSockets(o.env),
    PATH: `${wrappers}:${o.env.PATH ?? ''}`,
    TEMPER_ORIGIN: o.originPath,
    TEMPER_KANEO_PROJECT: o.projectId,
    TEMPER_CARD: card.ticket,
    // The run home's environment, for the session's commands only: Claude Code itself keeps the real HOME.
    CLAUDE_ENV_FILE: envFile,
    // Marks every process the session starts, so those that leave its process group are still found (reap.mjs).
    [RUN_ID_VAR]: runId,
    // The wrap-up says how to fetch the results into a user's folder that kept its own origin.
    ...(remote ? { TEMPER_REMOTE_MODE: '1' } : {}),
  };
  const stderrLog = path.join(o.dir, 'cards', `${card.ticket}.stderr.log`);
  mkdirSync(path.dirname(stderrLog), { recursive: true });
  const stderrFrom = existsSync(stderrLog) ? statSync(stderrLog).size : 0;
  const child = spawn(o.claude, args, { cwd: o.loopFolder, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  // Through the token's redaction, a line at a time: the session's stderr may print anything.
  createInterface({ input: child.stderr }).on('line', (text) => appendFileSync(stderrLog, `${redact(text, o.secrets)}\n`));
  // The session leads its own process group; a loop that dies uncleanly leaves this for the next to stop.
  if (child.pid) writeFileSync(cardPidFile(o), `${child.pid}\n`);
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
    const timedOut = await Promise.race([exited.then(() => false), o.sleep(o.limits.killGraceMs).then(() => true)]);
    if (timedOut && !exit) group('SIGKILL');
    await exited;
  };
  const aborted = new Promise((resolve) => {
    if (o.signal?.aborted) resolve();
    o.signal?.addEventListener('abort', resolve, { once: true });
  });

  let column = card.column;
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
    const fresh = await o.board.getCard(card.id).catch(() => null);
    if (fresh && fresh.column !== column) {
      lastProgress = o.now();
      const over = FIX_FROM.has(column) && fresh.column === 'In Progress' ? addFixRound(o, card, state) : null;
      column = fresh.column;
      if (over) reason = over;
    }
    await heartbeat(o, m, card.ticket).catch(() => {});
    const t = o.now();
    if (!reason && state.elapsedMs + (t - started) > o.limits.hardMs) reason = `hard limit ${formatLimit(o.limits.hardMs)}`;
    if (!reason && t - lastProgress > o.limits.stallMs) reason = `stall ${formatLimit(o.limits.stallMs)}`;
    if (reason) { await stop(); break; }
  }
  // Whatever the session left running in its process group goes with it, which also lets stdout close.
  group('SIGTERM');
  if (await Promise.race([closed.then(() => false), o.sleep(o.limits.killGraceMs).then(() => true)])) group('SIGKILL');
  // And whatever left the group: a setsid child, say. Then the session's run home goes.
  reapRun({ rootPid: child.pid, runId });
  if (runHome) removeTree(runHome);
  rmSync(cardPidFile(o), { force: true });
  removeComposeProject(composeProjectFor(card.ticket, 'card'), { dockerSocket: detectDockerSocket(o.env), env: o.env });

  // A move back to In Progress is often a session's last act, seconds before it exits and before any tick.
  let last = null;
  if (!o.signal?.aborted) {
    last = await o.board.getCard(card.id).catch(() => null);
    if (last && FIX_FROM.has(column) && last.column === 'In Progress') {
      const over = addFixRound(o, card, state);
      if (over && !reason) reason = over;
    }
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

// Where a card session may leave its card: ready to land, Done or Blocked, or waiting on a blocker that
// isn't Done yet, as an epic waits on the Bug cards its whole-flow run raised.
async function endState(o, card) {
  const cards = await o.board.listCards();
  const after = cards.find((c) => c.id === card.id);
  const done = new Set(cards.filter((c) => c.column === 'Done').map((c) => c.id));
  const ended = after.labels.includes('ready-to-land') || ['Done', 'Blocked'].includes(after.column)
    || after.blockedBy.some((id) => !done.has(id));
  return { ended, column: after.column };
}

// Each idle spell is said once: how many cards wait on the user, if any.
function sayIdle(o, m, cards) {
  if (m.idle) return;
  m.idle = true;
  const blocked = cards.filter((c) => c.column === 'Blocked').length;
  o.post(`auto: idle — ${blocked ? `${blocked} Blocked, ` : ''}nothing Ready`);
}

// An epic is In Progress from the moment one of its child cards starts, and moves to Testing, where its
// whole flow is built, once they are all Done. Land does the second as it merges the last story, and the
// loop does the first as it starts a child; this catches the rest: children that were Spikes, or that the
// user moved by hand. An epic back In Progress after a failed whole-flow run goes to Testing again once
// its Bug cards are Done, which is where its resume picks up.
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

// Before a child card's session starts, its epic leaves Backlog or Ready.
async function rollUpStart(o, card) {
  if (!card.parentId || card.type === 'epic' || card.type === 'initiative') return;
  const parent = await o.board.getCard(card.parentId);
  if (parent?.type !== 'epic' || !['Backlog', 'Ready'].includes(parent.column)) return;
  await o.board.moveCard(parent.id, 'In Progress', `Rolled up: #${card.number} has started`);
}

async function wrapUpOrIdle(o, m, cards, initiative) {
  if (initiative?.column !== 'In Progress') return 'idle';
  const epicsDone = cards.filter((c) => c.type === 'epic').every((c) => c.column === 'Done');
  // The user's own cards in a linked project (no type label, or in a column temper doesn't know) never
  // hold up the wrap-up.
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

// A card in Ready with no type: label is the user's own: it is never built, and the loop says so once a card.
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
  const initiative = cards.filter((c) => c.type === 'initiative' && c.column !== 'Done').at(-1);
  // A Blocked Initiative the user moved back to Ready is active again: it goes back to In Progress.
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

// A failed cycle is retried for ever, backing off from 65 s up to 10 min, since a Kaneo outage or a
// rate-limit episode must not end an overnight run. Only a rejected token or a missing claude stops the
// loop; a finished Initiative doesn't, as follow-ups and new Ready cards can still come.
// On macOS nothing ends a process a run started in the background (there is no PID namespace, reap.mjs), so
// an unattended loop starts there only when asked to, with `macos: true` (`--macos yes`).
export const MACOS_REFUSAL = 'On macOS a process a card session or gate starts in the background can outlive it and act after the run ends: there is no PID namespace to end it. Unattended runs are meant for Linux. Pass --macos yes to run anyway.';
export const MACOS_WARNING = 'auto: warning — macOS: a process a card session or gate starts in the background can outlive it and act after the run ends';
export class MacosRefused extends Error {
  constructor() { super(MACOS_REFUSAL); this.name = 'MacosRefused'; }
}

export async function runLoop(given) {
  const o = resolveOptions(given);
  if ((given.platform ?? process.platform) === 'darwin') {
    if (!given.macos) throw new MacosRefused();
    o.post(MACOS_WARNING);
  }
  // claude is resolved once, before anything runs: without it the loop refuses to start.
  const opts = { ...given, claude: resolveClaude(given.claude, o.env) };
  await reapLeftover(o);
  removeOldRunHomes({ home: o.home, env: o.env, projectId: o.projectId });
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
