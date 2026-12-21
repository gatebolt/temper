// One card session at a time, across every linked board.
import { checkResult, sessionComment } from './session-comment.ts';
import type { Transcript, TreeText } from './session-comment.ts';
import { chmodSync, existsSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isTemperComment, movedTo } from './board.ts';
import type { Card } from './board.ts';
import { appendEvent, redact } from './events.ts';
import { githubHost } from './githost/github.ts';
import { type AgentNode, type NowCall, clearTreeCache, drawTree, readTree, sessionBytes } from './agent-tree.ts';
import { KaneoError } from './kaneo.ts';
import { CONTAINER_RUN_MS, containerName, prepare, remove, removeLeftovers } from './card-container.ts';
import { cardHookEnv, writeCardHooks } from './card-hooks.ts';
import type { KeyRecord } from './keys.ts';
import { botFilePath, keyFilePath } from './keyfile.ts';
import { landCard } from './land.ts';
import { releaseLock, takeLock } from './loop-lock.ts';
import { mirrorDir, hooksDir, mirrorsDir, statePaths, trashDir, wrapperDir } from './paths.ts';
import { prStore } from './prs.ts';
import { appendSession } from './session-log.ts';
import { parseStreamLine } from './relay.ts';
import type { Usage, Versions } from './relay.ts';
import { globalGitConfig, runGitAsync, safeGit, ticketBranches, withoutSecrets } from './safe-git.ts';
import { ensureSafetyNet, writeSafetyNetConfig } from './safety-net.ts';
import { writeSessionSettings } from './settings.ts';
import { nodeCommand } from './shell-words.ts';
import { clearScratch } from './scratch.ts';
import { composeProjectFor, removeComposeProject } from './docker-cleanup.ts';
import { runProgram } from './sandbox.ts';
import { reapLeftover, startSession } from './session.ts';
import type { Session } from './session.ts';
import { sessionEntry } from './time-cost.ts';
import { upkeepPr } from './upkeep.ts';
import { buildRecord, recordParts, redactRecord } from './session-record.ts';
import type { SessionRecord, Summary } from './session-record.ts';
import { findTranscript, keepTranscript, transcriptUsage, uploadParts, withJsonForms } from './transcripts.ts';
import { readVersion, versionText } from './version.ts';
import { COLUMN, LABEL, epicRollUp, firstStarted, hasEnded, pickAcross, wrapUpDue } from './workflow.ts';
import { type Limits, STOP_MS, DEFAULT_LIMITS, readWatchSettings } from './watch/settings.ts';
import {
  type WatchOptions, type Options, type CycleOptions, type Ctx, type Memo, firstLine, abortableSleep, untilStopped,
  writeJson,
} from './watch/options.ts';
import { asPicked, writeStatus, setCurrent } from './watch/status.ts';
import {
  WatchRefused, ClaudeMissing, VersionChanged, sessionGone, newVersion, stopIfUpdated, pausedNow, backOff,
  UNSANDBOXED_WARNING, SANDBOX_UNFINISHED_WARNING, containersOn, claudeFor, MacosRefused, incusNotReady,
  sandboxRefusal, refuse, stopFor,
} from './watch/refusals.ts';
import { githubStampOf, readGithubTokens, startKeys, stopKeys, renewWatcherKey } from './watch/keys.ts';
import {
  type CardState, cardFile, loadBoardState, saveBoardState, logTime, refreshTimeAndCost, loadCardState, block,
  handBack, handBackLeftovers, assignBot, markBlocked, resetAnswered, addFixRound, isForbidden,
} from './watch/card-state.ts';
import {
  noteUntyped, INVITE_CHECK_MS, onBoard, openBoards, refresh, resumeInitiatives, projectBlocks,
} from './watch/boards.ts';
import { baseOf, upkeepAll, landAll, openProjectPrFor, projectPrs, sortByCreated, quoted } from './watch/landing.ts';
export { readWatchSettings } from './watch/settings.ts';
export { UNSANDBOXED_WARNING, SANDBOX_NOT_BUILT, SANDBOX_UNFINISHED_WARNING } from './watch/refusals.ts';

type CardRun = {
  started: number | null; lastProgress: number | null; lastLine: string | null; usage: Usage | null;
  lastLineAt: number | null; quietPostedAt: number | null; versions: Versions | null;
  result: { exitOk: boolean } | null; endedAt: number | null; endStopped: boolean; over: string | null;
  sessionId: string; keys: KeyRecord[] | null; startHead: string | null; verdictLine: string | null;
};
type Moves = { over: string | null; checkResult(): Promise<string | null>; read(): Promise<boolean> };
type Job = { card: Card; session: Session; run: CardRun; moves: Moves };

const ROOT = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..');
const READABLE_TYPE = 'text/markdown';
// The shapes skills/card's progress and fix lines use, relayed with the ticket.
const PROGRESS_LINE = /^[A-Z][A-Z0-9-]*-\d+ [a-z][\w-]*: .+ — /;
export const FIX_LINE = /^[A-Z][A-Z0-9-]*-\d+ [a-z][\w-]*: fixes — round\b/;

const memos = new WeakMap<WatchOptions, Memo>();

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
      githubStamp: null,
      kaneoUntil: untilStopped(opts.signal, opts.limits?.stopMs ?? STOP_MS, opts.fetch),
    });
  }
  return memos.get(opts) as Memo;
}

function formatLimit(ms: number) {
  if (ms % 3_600_000 === 0) return `${ms / 3_600_000} h`;
  if (ms % 60_000 === 0) return `${ms / 60_000} min`;
  if (ms % 1000 === 0) return `${ms / 1000} s`;
  return `${ms} ms`;
}

const dollars = (n: number) => `$${n.toFixed(2)}`;

const costOver = (o: Options, state: CardState) => (o.limits.cardCostLimitUsd !== null
  && (state.costUsd ?? 0) >= o.limits.cardCostLimitUsd
  ? `cost ${dollars(state.costUsd ?? 0)} of ${dollars(o.limits.cardCostLimitUsd)}` : null);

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

// Uploaded redacted to the card, in parts if need be, then the readable record beside it. A failure is only noted:
// the transcript never holds up a card, and the readable record never holds up the raw one.
async function uploadTranscript(o: Options, ctx: Ctx, card: Card, kept: Kept, readable: Readable): Promise<Transcript | null> {
  if (!kept?.file) return kept as Transcript | null;
  const links: { name: string; url: string }[] = [];
  try {
    const parts = uploadParts({ file: kept.file, secrets: o.secrets(), limit: o.limits.uploadLimitBytes });
    for (const part of parts) links.push({ name: part.name, url: (await ctx.board.upload(card.id, part)).url });
  } catch (err) {
    const reason = redact(firstLine(err), o.secrets());
    o.post(`${card.ticket} watch: note — transcript not uploaded: ${reason}`);
    return { note: `not uploaded — ${reason}; kept on the VM at ${kept.file}` };
  }
  const why = await uploadReadable(o, ctx, card, readable, links);
  if (!why) return { links };
  o.post(`${card.ticket} watch: note — readable record not attached: ${why}`);
  return { links, readable: why };
}

// Adds the readable parts' links to `links`; returns why they are not all there, or null.
async function uploadReadable(o: Options, ctx: Ctx, card: Card, readable: Readable,
  links: { name: string; url: string }[]): Promise<string | null> {
  if (!readable) return null;
  if ('note' in readable) return readable.note;
  try {
    const parts = recordParts(readable.record, { secrets: o.secrets(), limit: o.limits.uploadLimitBytes });
    for (const part of parts) {
      links.push({ name: part.name, url: (await ctx.board.upload(card.id, { ...part, contentType: READABLE_TYPE })).url });
    }
    return null;
  } catch (err) {
    return redact(firstLine(err), o.secrets());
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

// Why a session is too large to `what`, or null.
function tooLarge(o: Options, file: string, what: 'draw' | 'read'): string | null {
  const bytes = sessionBytes(file);
  return bytes > o.limits.treeLimitBytes ? `session too large to ${what} (${Math.round(bytes / 1024 / 1024)} MB)` : null;
}

// The session's final agent tree, or null with no session file (the sandbox). Never throws: a tree that can't be
// read is a note, and so is one that can't be drawn, when sessionComment draws it. The tree cache is cleared, as in
// the long-running watcher it would otherwise hold every log's parsed lines.
function sessionTree(o: Options, run: CardRun): TreeText | null {
  try {
    const file = findTranscript(o.env.HOME ?? o.home, run.sessionId, o.env);
    if (!file) return null;
    const large = tooLarge(o, file, 'draw');
    if (large) return { note: large };
    const tree = readTree(file);
    if (tree.agents === 0) return null; // the root's own `now:` line alone is no tree
    const now = o.now();
    return { draw: (maxLines) => drawTree(tree, { now, finished: true, maxLines }) };
  } catch (err) {
    return { note: redact(firstLine(err), o.secrets()) };
  } finally {
    clearTreeCache();
  }
}

type Readable = { record: SessionRecord } | { note: string } | null;

// The readable record of the kept copy, redacted before its summary is cut for the comment, or null with none kept.
// Never throws: a record that can't be built is a note.
function sessionRecord(o: Options, kept: Kept): Readable {
  if (!kept?.file) return null;
  try {
    const large = tooLarge(o, kept.file, 'read');
    if (large) return { note: large };
    const forms = withJsonForms(o.secrets());
    return { record: redactRecord(buildRecord(kept.file, { now: o.now() }), (text) => redact(text, forms, '[redacted]')) };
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
    if (!file || sessionBytes(file) > o.limits.treeLimitBytes) return working;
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
  transcript, summary, versions, temper, warning }: Outcome & {
  card: Card; run: CardRun; checked: Promise<string | null>; state: CardState; base?: string; ms: number; transcript: Transcript | null;
  summary?: Summary | null; versions: string; temper: string | null; warning: string | null;
}) {
  const { commits, files } = sessionChanges(o, ctx, card.ticket, run.startHead, base);
  const commented = await checked;
  const outcome = sessionOutcome({ last, why, over, exit, stopped });
  logSession(o, ctx, card, run, { temper, ms, outcome });
  const text = sessionComment({
    sessionId: run.sessionId, outcome, ms, usage: run.usage,
    fixRound: state.fixRounds, fixRounds: o.limits.fixRounds, versions, warning, commits, files,
    verdictLine: commented ? redact(commented, o.secrets()) : run.verdictLine,
    keys: run.keys ?? [], transcript, tree: sessionTree(o, run), summary,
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
    const readable = sessionRecord(o, kept);
    const transcript = await uploadTranscript(o, ctx, card, kept, readable);
    const summary = readable && 'record' in readable ? readable.record.summary : null;
    await postSessionComment(o, ctx, { card, run, checked, state, last, why, over, exit: session.exit, base, ms, transcript, summary,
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

function updatedWarning(o: Options, m: Memo) {
  const to = newVersion(o, m);
  return to && `⚠ temper was updated from ${versionText(m.version)} to ${to} while this session was running, so it may `
    + 'have used files from both.';
}

const versionsLine = (m: Memo, v: Versions | null) => `temper ${versionText(m.version)}, `
  + `Claude Code ${versionText(v?.claude)}, Superpowers ${versionText(v?.superpowers)}, `
  + `Matt's skills ${versionText(v?.skills)}`;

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
