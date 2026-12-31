// Never holds the Kaneo token.
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { botTempOf } from './keyfile.ts';
import { safetyNetHook } from './safety-net.ts';
import { nodeCommand, shellWord } from './shell-words.ts';

type SafetyNetPaths = { dir: string; pkgDir: string };
export type SnapshotPaths = { worktree: string; file: string };

const BIN = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..', 'bin');
const GUARD_BIN = path.join(BIN, 'temper-guard');
const SNAPSHOT_BIN = path.join(BIN, 'temper-worktree-snapshot');

const BASH_DENIES = [
  'Bash(git push *)', 'Bash(git -C * push *)', 'Bash(gh pr *)', 'Bash(gh api *)', 'Bash(gh repo create *)',
  'Bash(gh repo delete *)', 'Bash(temper *)',
];

// Monitor and PowerShell run shell commands too.
const SHELL_TOOLS = 'Bash|Monitor|PowerShell';
const EDIT_TOOLS = 'Write|Edit|MultiEdit|NotebookEdit';
export const HOOK_MATCHER = `${SHELL_TOOLS}|Read|${EDIT_TOOLS}`;

// Run by Claude Code before each Bash command of a card session.
export function envFileText({ composeProject }: { composeProject?: string } = {}) {
  const compose = composeProject ? [`export COMPOSE_PROJECT_NAME=${shellWord(composeProject)}`] : [];
  return [...compose, ''].join('\n');
}

const snapshotHook = ({ worktree, file }: SnapshotPaths, nodePath: string) => ({
  matcher: `${SHELL_TOOLS}|${EDIT_TOOLS}`,
  hooks: [{
    type: 'command',
    command: `${nodeCommand(SNAPSHOT_BIN, nodePath)} --worktree ${shellWord(worktree)} --file ${shellWord(file)}`,
  }],
});

// Safety Net runs first, on every tool; temper's guard then adds the rules Safety Net can't express. A leading
// `/` makes a permission path absolute.
export function buildSettings({
  guardScript, contextFile, safetyNet, keyFile, botFile, contextTokens, snapshots, nodePath = process.execPath,
}: {
  guardScript: string; contextFile: string; safetyNet: SafetyNetPaths; keyFile: string; botFile?: string;
  contextTokens: number; snapshots: SnapshotPaths; nodePath?: string;
}) {
  return {
    // NODE_USE_ENV_PROXY so temper-board reaches Kaneo through a proxy.
    env: { NODE_USE_ENV_PROXY: '1', CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(contextTokens) },
    permissions: {
      deny: [...BASH_DENIES, `Read(/${keyFile})`, ...(botFile ? [botFile, botTempOf(botFile)].map((file) => `Read(/${file})`) : []), `Edit(/${safetyNet.dir}/**)`, `Write(/${safetyNet.dir}/**)`],
    },
    hooks: {
      PreToolUse: [{
        matcher: '*',
        hooks: [safetyNetHook({ dir: safetyNet.dir, nodePath, pkgDir: safetyNet.pkgDir })],
      }, {
        matcher: HOOK_MATCHER,
        hooks: [{
          type: 'command',
          command: `${nodeCommand(guardScript, nodePath)} --context ${shellWord(contextFile)}`,
          onFailure: 'block',
        }],
      }, snapshotHook(snapshots, nodePath)],
    },
  };
}

// A session's settings file at `out`, with its .context.json and .env.sh beside it. Also makes the cards'
// worktrees folder in the clone.
export function writeSessionSettings({
  out, clone: givenClone, projectId, kaneoUrl, composeProject, stateDir, mirrorsDir, trashDir,
  protectedDirs, readOnlyDir, testsRunAlone, safetyNet, keyFile, botFile, contextTokens, snapshots,
}: {
  out: string; clone: string; projectId: string; kaneoUrl: string; composeProject?: string;
  stateDir: string; mirrorsDir: string; trashDir?: string; protectedDirs?: string[]; readOnlyDir?: string;
  testsRunAlone?: boolean; safetyNet: SafetyNetPaths;
  keyFile: string; botFile?: string; contextTokens: number; snapshots: SnapshotPaths;
}) {
  if (!URL.canParse(kaneoUrl)) throw new Error('the Kaneo URL is not a URL');
  const clone = realpathSync(givenClone);
  // The cards' worktrees folder, made only when missing: once there, it is the cards' own to write.
  const worktrees = path.join(clone, '.claude', 'worktrees');
  try { lstatSync(worktrees); } catch { mkdirSync(worktrees, { recursive: true }); }
  const settingsPath = path.resolve(out);
  const dir = path.dirname(settingsPath);
  const stem = path.basename(settingsPath, '.json');
  mkdirSync(dir, { recursive: true });
  const contextFile = path.join(dir, `${stem}.context.json`);
  const context = { clone, projectId, kaneoUrl, stateDir, safetyNetDir: safetyNet.dir, mirrorsDir,
    ...(trashDir ? { trashDir } : {}), ...(protectedDirs?.length ? { protectedDirs } : {}),
    ...(readOnlyDir ? { readOnlyDir } : {}), ...(testsRunAlone ? { testsRunAlone } : {}) };
  writeFileSync(contextFile, `${JSON.stringify(context, null, 2)}\n`);
  const settings = buildSettings({
    guardScript: GUARD_BIN, contextFile, safetyNet, keyFile, botFile, contextTokens, snapshots,
  });
  writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);
  const envFile = path.join(dir, `${stem}.env.sh`);
  writeFileSync(envFile, envFileText({ composeProject }));
  return { settingsPath, envFile, contextFile };
}
