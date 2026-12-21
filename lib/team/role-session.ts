import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Card } from '../board.ts';
import { CONTAINER_RUN_MS, prepare, removeLeftovers } from '../card-container.ts';
import { cardHookEnv, writeCardHooks } from '../card-hooks.ts';
import type { KeyRecord } from '../keys.ts';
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
import { type Options, type CycleOptions, type Ctx, type Memo, firstLine } from '../watch/options.ts';

export type CardRun = {
  started: number | null; lastProgress: number | null; lastLine: string | null; usage: Usage | null;
  lastLineAt: number | null; quietPostedAt: number | null; versions: Versions | null;
  result: { exitOk: boolean } | null; endedAt: number | null; endStopped: boolean; over: string | null;
  sessionId: string; keys: KeyRecord[] | null; startHead: string | null; verdictLine: string | null;
};

// Safety Net's package and rules must be in place before any card session: without its rules the session would
// run with no push ban. Tried again each cycle while it fails, and said once.
export function safetyNetReady(o: Options, m: Memo) {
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
export const cardPidFile = (o: Options, ticket: string) => path.join(o.paths.cards, `${ticket}.pid`);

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
export function sayResume(o: Options, ctx: Ctx, card: Card, branch: string | undefined) {
  const at = () => safeGit(ctx.clone, ['rev-parse', '--short', `refs/heads/${branch}`]);
  o.post(`${card.ticket} watch: resume — ${branch ? `resuming from branch ${branch} at ${at()}` : 'no branch yet'}`);
}

export async function reapLeftovers(o: Options) {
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

export const runIncus = (o: Options) => runProgram(withoutSecrets(o.env), CONTAINER_RUN_MS);

export async function deleteContainers(o: Options) {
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
export async function deleteLeftovers(o: Options) {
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

export type Spawn = { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv };

// Only the user's settings and the generated ones: a project's .claude/settings.json or .mcp.json, which a landed card
// could have changed, would run its hooks and servers.
const claudeArgs = (prompt: string, run: CardRun, settings: string[]) => ['-p', prompt,
  '--session-id', run.sessionId, ...settings, '--setting-sources', 'user', '--strict-mcp-config', '--permission-mode',
  'bypassPermissions', '--output-format', 'stream-json', '--verbose'];

export function onVm(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, prompt: string, run: CardRun, keyFile: string): Spawn {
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
export async function inContainer(o: Options, ctx: Ctx, card: Card, prompt: string, run: CardRun,
  { name, base, branch }: { name: string; base: string; branch?: string }): Promise<Spawn> {
  const tmpDir = path.join(o.paths.cards, `${card.ticket}.container`);
  mkdirSync(tmpDir, { recursive: true });
  const { command, args } = await prepare(runIncus(o), { name, ticket: card.ticket, limits: o.sandboxLimits,
    pause: o.sleep, pluginDir: o.pluginDir, clone: ctx.clone, main: ctx.main, base, branch, remote: ctx.host.remote,
    tmpDir, sessionId: run.sessionId, claudeArgs: claudeArgs(prompt, run, []) });
  return { command, args, cwd: o.paths.cards, env: withoutSecrets(o.env) };
}
