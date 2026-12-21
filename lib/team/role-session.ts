import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Card } from '../board.ts';
import { CONTAINER_RUN_MS, prepare, removeLeftovers } from '../card-container.ts';
import { cardHookEnv, writeCardHooks } from '../card-hooks.ts';
import type { KeyManager, KeyRecord } from '../keys.ts';
import { botFilePath, keyFilePath } from '../keyfile.ts';
import { hooksDir, mirrorsDir, trashDir, wrapperDir } from '../paths.ts';
import type { Usage, Versions } from '../relay.ts';
import { globalGitConfig, safeGit, withoutSecrets } from '../safe-git.ts';
import { ensureSafetyNet, writeSafetyNetConfig } from '../safety-net.ts';
import { writeSessionSettings } from '../settings.ts';
import { nodeCommand } from '../shell-words.ts';
import { clearScratch } from '../scratch.ts';
import { composeProjectFor } from '../docker-cleanup.ts';
import { runProgram } from '../sandbox.ts';
import { reapLeftover } from '../session.ts';
import { findTranscript, transcriptUsage } from '../transcripts.ts';
import { type Options, type CycleOptions, type Ctx, type Memo, firstLine } from '../watch/options.ts';
import { containersOn } from '../watch/refusals.ts';
import type { AgentRunner, Run, RunEvent, RunSpec } from './runner.ts';
import type { Role, RunEnd, TaskRef, Tier } from './types.ts';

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

// Safety Net's package and rules must be in place before any card session: without its rules the session would
// run with no push ban. Tried again each cycle while it fails, and said once.
export function safetyNetReady(o: Options, m: Memo) {
  if (m.safetyNet) return true;
  try {
    const pkgDir = ensureSafetyNet({ stateDir: o.paths.state, ...(o.npm ? { npm: o.npm } : {}) });
    writeSafetyNetConfig({
      dir: o.paths.safetyNet,
      keyFile: keyFilePath(o.home),
      botFile: botFilePath(o.home),
      stateDir: o.paths.state,
      mirrorsDir: mirrorsDir(o.home),
      trashDir: trashDir(o.home),
      home: o.home,
    });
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
export const cardPidFile = (o: Options, ticket: string) => path.join(o.paths.cards, `${ticket}.pid`);

function writeCardSettings(o: Options, m: Memo, ctx: Ctx, card: Card) {
  return writeSessionSettings({
    out: cardSettingsPath(o, card.ticket),
    clone: ctx.clone,
    projectId: ctx.projectId,
    kaneoUrl: o.kaneo.url,
    composeProject: composeProjectFor(card.ticket, 'card'),
    stateDir: o.paths.state,
    mirrorsDir: mirrorsDir(o.home),
    trashDir: trashDir(o.home),
    protectedDirs: [wrapperDir(o.home), hooksDir(o.home)],
    safetyNet: { dir: o.paths.safetyNet, pkgDir: m.safetyNet as string },
    keyFile: keyFilePath(o.home),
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
const writeHooks = (o: Options) =>
  writeCardHooks(hooksDir(o.home), { commitMsg: nodeCommand(path.join(o.pluginDir, 'bin', 'temper-commit-msg')) });

// A resume touches neither the card's worktree nor .git/worktrees, which cards can write: the resumed
// session discards its own uncommitted work, and prunes a stale entry itself (skills/card).
export function sayResume(o: Options, ctx: Ctx, card: Card, branch: string | undefined) {
  const at = () => safeGit(ctx.clone, ['rev-parse', '--short', `refs/heads/${branch}`]);
  o.post(`${card.ticket} watch: resume — ${branch ? `resuming from branch ${branch} at ${at()}` : 'no branch yet'}`);
}

export async function reapLeftovers(o: Options) {
  const dir = o.paths.cards;
  const pidFiles = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.pid'))
        .sort()
        .map((f) => path.join(dir, f))
    : [];
  for (const file of pidFiles) {
    const found = await reapLeftover(file, o.limits.killGraceMs);
    if (found?.stopped) o.post('watch: stopped a leftover card session');
    else if (found) {
      o.post(
        `watch: note — ${path.relative(o.paths.state, file)} names process ${found.pgid}, ` +
          "which can't be shown to be a card session; left it running",
      );
    }
  }
}

export const runIncus = (o: Options) => runProgram(withoutSecrets(o.env), CONTAINER_RUN_MS);

export async function deleteContainers(o: Options) {
  try {
    const { deleted, failed } = await removeLeftovers(runIncus(o));
    if (deleted.length) {
      o.post(
        `watch: deleted ${deleted.length} card container${deleted.length === 1 ? '' : 's'} that a killed watcher left`,
      );
    }
    for (const { name, why } of failed) o.post(`watch: note — could not delete the card container ${name}: ${why}`);
  } catch (err) {
    o.post(`watch: note — could not look for card containers that a killed watcher left: ${firstLine(err)}`);
  }
}

// What can't be deleted must not keep the watcher from starting.
export async function deleteLeftovers(o: Options) {
  let problems: Awaited<ReturnType<typeof clearScratch>>['problems'] = [];
  try {
    const found = await clearScratch(o.home);
    problems = found.problems;
    if (found.deleted) {
      o.post(
        `watch: deleted ${found.deleted} scratch clone${found.deleted === 1 ? '' : 's'} that a killed watcher left`,
      );
    }
  } catch (err) {
    o.post(`watch: note — could not look for scratch clones that a killed watcher left: ${firstLine(err)}`);
  }
  for (const { dir, err } of problems) {
    o.post(`watch: note — could not delete ~/${path.relative(o.home, dir)}: ${firstLine(err)}`);
  }
}

// The card session's only global git config: the user's identity, and no credential helper that would hand it the
// watcher's GitHub token.
function writeCardGitConfig(o: Options) {
  const get = (key: string) => globalGitConfig(key, o.env);
  const quote = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  const lines = ['name', 'email']
    .map((k) => [k, get(`user.${k}`)])
    .filter(([, v]) => v)
    .map(([k, v]) => `\t${k} = ${quote(v)}\n`);
  const file = path.join(o.paths.state, 'card.gitconfig');
  mkdirSync(o.paths.state, { recursive: true });
  writeFileSync(file, lines.length ? `[user]\n${lines.join('')}` : '');
  return file;
}

export type Spawn = { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv };

// Only the user's settings and the generated ones: a project's .claude/settings.json or .mcp.json, which a landed card
// could have changed, would run its hooks and servers.
const claudeArgs = (prompt: string, run: CardRun, settings: string[]) => [
  '-p',
  prompt,
  '--session-id',
  run.sessionId,
  ...settings,
  '--setting-sources',
  'user',
  '--strict-mcp-config',
  '--permission-mode',
  'bypassPermissions',
  '--output-format',
  'stream-json',
  '--verbose',
];

export function onVm(
  o: CycleOptions,
  m: Memo,
  ctx: Ctx,
  card: Card,
  prompt: string,
  run: CardRun,
  keyFile: string,
): Spawn {
  const { settingsPath, envFile } = writeCardSettings(o, m, ctx, card);
  const wrappers = writeWrappers(o);
  // No Kaneo key in the session's environment, where /proc/<pid>/environ would show it: temper-board reads the
  // session's own key file.
  return {
    command: o.claude,
    args: [...claudeArgs(prompt, run, ['--settings', settingsPath]), '--plugin-dir', o.pluginDir],
    cwd: ctx.clone,
    env: {
      ...withoutSecrets(o.env),
      PATH: `${wrappers}:${o.env.PATH ?? ''}`,
      TEMPER_KANEO_PROJECT: ctx.projectId,
      TEMPER_CARD: card.ticket,
      CLAUDE_ENV_FILE: envFile,
      GIT_CONFIG_GLOBAL: writeCardGitConfig(o),
      GIT_CONFIG_NOSYSTEM: '1',
      ...cardHookEnv(writeHooks(o)),
      TEMPER_KANEO_KEY_FILE: keyFile,
      TEMPER_SESSION_ID: run.sessionId,
    },
  };
}

// The session runs on the VM through `incus exec`.
export async function inContainer(
  o: Options,
  ctx: Ctx,
  card: Card,
  prompt: string,
  run: CardRun,
  { name, base, branch }: { name: string; base: string; branch?: string },
): Promise<Spawn> {
  const tmpDir = path.join(o.paths.cards, `${card.ticket}.container`);
  mkdirSync(tmpDir, { recursive: true });
  const { command, args } = await prepare(runIncus(o), {
    name,
    ticket: card.ticket,
    limits: o.sandboxLimits,
    pause: o.sleep,
    pluginDir: o.pluginDir,
    clone: ctx.clone,
    main: ctx.main,
    base,
    branch,
    remote: ctx.host.remote,
    tmpDir,
    sessionId: run.sessionId,
    claudeArgs: claudeArgs(prompt, run, []),
  });
  return { command, args, cwd: o.paths.cards, env: withoutSecrets(o.env) };
}

// One step of the team: which role, on what, at which tier. note: the text the role is given to read first.
export type RoleStep = {
  role: Role;
  task: TaskRef;
  round: number;
  tier: Tier;
  sessionId: string;
  base: string;
  note?: string;
};

export type RolePoll =
  { state: 'running'; lastActivityAt: number } | { state: 'ended'; end: RunEnd; usage: Usage | null };

// poll never waits: a session is `running` until it, its leftovers and its key are gone.
export type RoleSession = {
  sessionId: string;
  role: Role;
  tier: Tier;
  // The model the tier ran as, and every Kaneo key the session held, filled in as it ends.
  model: string;
  keys: KeyRecord[];
  startedAt: number;
  poll(now: number): RolePoll;
  stop(): Promise<void>;
};

// Named by ticket and session, so an Investigator can run beside the card's own session.
const roleFile = (o: Options, ticket: string, sessionId: string, name: string) =>
  path.join(o.paths.cards, `${ticket}.${sessionId}.${name}`);

// The note goes to the role as a file it reads, never as text on its command line; only the owner can read it, and
// it is deleted as the session ends.
const noteFile = (o: Options, card: Card, step: RoleStep) => roleFile(o, card.ticket, step.sessionId, 'note.md');
function writeNote(o: Options, card: Card, step: RoleStep) {
  if (step.note === undefined) return undefined;
  const file = noteFile(o, card, step);
  mkdirSync(o.paths.cards, { recursive: true });
  writeFileSync(file, `${step.note}\n`, { mode: 0o600 });
  return file;
}

// As onVm's: no Kaneo key in the environment, only the session's own key file.
function roleEnv(o: Options, ctx: Ctx, card: Card, ids: { sessionId: string; keyFile: string; envFile: string }) {
  return {
    ...withoutSecrets(o.env),
    PATH: `${writeWrappers(o)}:${o.env.PATH ?? ''}`,
    TEMPER_KANEO_PROJECT: ctx.projectId,
    TEMPER_CARD: card.ticket,
    CLAUDE_ENV_FILE: ids.envFile,
    GIT_CONFIG_GLOBAL: writeCardGitConfig(o),
    GIT_CONFIG_NOSYSTEM: '1',
    ...cardHookEnv(writeHooks(o)),
    TEMPER_KANEO_KEY_FILE: ids.keyFile,
    TEMPER_SESSION_ID: ids.sessionId,
  };
}

function roleSpec(
  o: Options,
  m: Memo,
  ctx: Ctx,
  card: Card,
  step: RoleStep,
  worktree: string,
  keyFile: string,
): RunSpec {
  const { settingsPath, envFile } = writeCardSettings(o, m, ctx, card);
  const note = writeNote(o, card, step);
  const { role, task, round, tier, sessionId, base } = step;
  return {
    role,
    task,
    round,
    tier,
    sessionId,
    base,
    ticket: card.ticket,
    cwd: worktree,
    env: roleEnv(o, ctx, card, { sessionId: step.sessionId, keyFile, envFile }),
    pidFile: roleFile(o, card.ticket, step.sessionId, 'pid'),
    stderrLog: roleFile(o, card.ticket, step.sessionId, 'stderr.log'),
    settings: settingsPath,
    secrets: o.secrets,
    killGraceMs: o.limits.killGraceMs,
    ...(note ? { note } : {}),
  };
}

// A session killed before its result still left its tokens in the transcript.
function usageAfter(o: Options, card: Card, sessionId: string, usage: Usage | null) {
  if (usage) return usage;
  try {
    const file = findTranscript(o.env.HOME ?? o.home, sessionId, o.env);
    return file ? transcriptUsage(file) : null;
  } catch (err) {
    o.post(`${card.ticket} watch: note — tokens not read: ${firstLine(err)}`);
    return null;
  }
}

type Live = { lastActivityAt: number; usage: Usage | null };
type KeyEnd = Pick<KeyManager, 'endSession'>;

// The session as the Flow lead sees it. Its end is said once the run, its leftovers and its key are gone.
function roleSession(
  o: Options,
  card: Card,
  step: RoleStep,
  startedAt: number,
  live: Live,
  run: Run,
  runner: AgentRunner,
  keys: KeyEnd,
): RoleSession {
  let ended: { end: RunEnd; usage: Usage | null } | null = null;
  let ending: Promise<void> | null = null;
  const end = () =>
    (ending ??= (async () => {
      const exit = run.ended();
      rmSync(noteFile(o, card, step), { force: true });
      session.keys = await keys.endSession(step.sessionId).catch((err) => {
        o.post(`${card.ticket} watch: note — key not ended: ${firstLine(err)}`);
        return [];
      });
      ended = {
        end: exit ? runner.classifyEnd(exit) : { kind: 'died' },
        usage: usageAfter(o, card, step.sessionId, live.usage),
      };
    })());
  const session: RoleSession = {
    sessionId: step.sessionId,
    role: step.role,
    tier: step.tier,
    model: runner.model(step.tier),
    keys: [],
    startedAt,
    poll() {
      if (ended) return { state: 'ended', ...ended };
      if (run.ended()) void end();
      return { state: 'running', lastActivityAt: live.lastActivityAt };
    },
    async stop() {
      await run.stop();
      await end();
    },
  };
  return session;
}

// Starts a role session in the card's worktree and returns once it runs, never waiting for its end. The session
// holds its own Kaneo key, deleted as it ends. Role sessions run on the VM only, until the sandbox is built.
export async function startRole(
  o: Options,
  m: Memo,
  ctx: Ctx,
  card: Card,
  step: RoleStep,
  worktree: string,
  runner: AgentRunner,
): Promise<RoleSession> {
  if (containersOn(o)) throw new Error('role sessions do not run in a container yet');
  const keys = o.keys;
  if (!keys) throw new Error('no role session can start before the watcher has signed in');
  const { sessionId } = step;
  const { file: keyFile } = await keys.sessionKey({ ticket: card.ticket, sessionId, projectId: ctx.projectId });
  const startedAt = o.now();
  const live: Live = { lastActivityAt: startedAt, usage: null };
  const onEvent = (e: RunEvent) => {
    if (e.kind === 'activity') live.lastActivityAt = e.at;
    else if (e.kind === 'line') o.post(e.text);
    else live.usage = e.usage;
  };
  try {
    const run = runner.start(roleSpec(o, m, ctx, card, step, worktree, keyFile), onEvent);
    return roleSession(o, card, step, startedAt, live, run, runner, keys);
  } catch (err) {
    await keys
      .endSession(sessionId)
      .catch((e) => o.post(`${card.ticket} watch: note — key not ended: ${firstLine(e)}`));
    throw err;
  }
}
