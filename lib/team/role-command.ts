import { globSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { GATE_TIMEOUT_MS } from '../temper-md.ts';
import { sessionSpawn, type Spawn } from '../watch/session-environment.ts';
import type { CycleOptions, Options } from '../watch/types.ts';
import type { RoleOrder } from './card-types.ts';
import { LONGEST_QA_COMMAND_MS } from './core/rules-for-qa.ts';
import { startMessage } from './core/start-message.ts';
import type { Invocation } from './core/types.ts';

export type TeamContext = { options: CycleOptions; safetyNetDir: string; clone: string; projectId: string };

// A git status in the worktree of a role at work would take its index.lock, and the role's own commit would fail.
const WITHOUT_GIT_LOCKS = { GIT_OPTIONAL_LOCKS: '0' };

const BRIEFS = new URL('./briefs/', import.meta.url);

const brief = (name: string) => readFileSync(new URL(`${name}.md`, BRIEFS), 'utf8');

export const roleStartMessage = (invocation: Invocation): string =>
  startMessage({ shared: brief('shared'), role: brief(invocation.role) }, invocation);

export function roleSessionFiles(options: Pick<Options, 'paths'>, sessionId: string) {
  const file = (ending: string) => path.join(options.paths.cards, `${sessionId}.${ending}`);
  return {
    settings: file('settings.json'),
    pid: file('pid'),
    stderr: file('stderr.log'),
    snapshots: file('snapshots.jsonl'),
    startMessage: file('start-message.md'),
  };
}

export function deleteSettingsFiles({ paths }: Pick<Options, 'paths'>, sessionId: string): void {
  for (const name of globSync(`${sessionId}.settings.*`, { cwd: paths.cards })) rmSync(path.join(paths.cards, name));
}

export function roleCommand(
  { options, safetyNetDir, clone, projectId }: TeamContext,
  { invocation, model, worktree, looksAt }: RoleOrder,
  { prompt, keyFile, temporaryFolder }: { prompt: string; keyFile: string; temporaryFolder: string },
): Spawn {
  const files = roleSessionFiles(options, invocation.sessionId);
  const spawn = sessionSpawn(options, {
    prompt,
    ticket: invocation.ticket,
    sessionId: invocation.sessionId,
    projectId,
    clone,
    cwd: worktree,
    settingsFile: files.settings,
    safetyNetDir,
    sessionKeyFile: keyFile,
    snapshots: { worktree, file: files.snapshots },
    readOnlyDir: looksAt,
    testsRunAlone: invocation.role === 'engineer',
  });
  return {
    ...spawn,
    args: [...spawn.args, '--model', model.toLowerCase()],
    env: {
      ...spawn.env,
      TMPDIR: temporaryFolder,
      BASH_MAX_TIMEOUT_MS: String(longestCommandMs(invocation)),
      ...(looksAt === undefined ? {} : WITHOUT_GIT_LOCKS),
    },
  };
}

// One Bash call may run every gate.
function longestCommandMs({ role, gates }: Pick<Invocation, 'role' | 'gates'>): number {
  return role === 'qa' ? LONGEST_QA_COMMAND_MS : GATE_TIMEOUT_MS * Math.max(gates.length, 1);
}
