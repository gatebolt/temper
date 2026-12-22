import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import { cardHookEnv, writeCardHooks } from '../card-hooks.ts';
import { botFilePath, keyFilePath } from '../keyfile.ts';
import { hooksDir, mirrorsDir, trashDir, wrapperDir } from '../paths.ts';
import { parseStreamLine } from '../relay.ts';
import { globalGitConfig, withoutSecrets } from '../safe-git.ts';
import { writeSessionSettings } from '../settings.ts';
import { nodeCommand } from '../shell-words.ts';
import { composeProjectFor } from '../docker-cleanup.ts';
import { startSession } from '../session.ts';
import type { CardRun, CardState, Ctx, CycleOptions, Memo, Options } from './types.ts';
import { setCurrent } from './status.ts';
import { addFixRound } from './card-state.ts';

// The shapes skills/card's progress and fix lines use, relayed with the ticket.
const PROGRESS_LINE = /^[A-Z][A-Z0-9-]*-\d+ [a-z][\w-]*: .+ — /;
export const FIX_LINE = /^[A-Z][A-Z0-9-]*-\d+ [a-z][\w-]*: fixes — round\b/;

// A card session's settings, env, context and pid files are named by its ticket; the wrappers are shared.
const cardSettingsPath = (o: Options, ticket: string) => path.join(o.paths.cards, `${ticket}.settings.json`);
const cardPidFile = (o: Options, ticket: string) => path.join(o.paths.cards, `${ticket}.pid`);

function writeCardSettings(o: Options, m: Memo, ctx: Ctx, card: Card) {
  return writeSessionSettings({
    out: cardSettingsPath(o, card.ticket),
    clone: ctx.clone,
    projectId: ctx.projectId,
    boardAccess: 'write',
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

type Spawn = { command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv };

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

export function startCard(o: CycleOptions, m: Memo, card: Card, run: CardRun, state: CardState, how: Spawn) {
  const session = startSession({
    ...how,
    pidFile: cardPidFile(o, card.ticket),
    stderrLog: path.join(o.paths.cards, `${card.ticket}.stderr.log`),
    secrets: o.secrets,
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

const CHECK_VERDICT_LINE = /\bcheck: verdict — (.*)$/;
