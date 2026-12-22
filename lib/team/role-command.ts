import { readFileSync } from 'node:fs';
import path from 'node:path';
import { sessionSpawn, type Spawn } from '../watch/session-environment.ts';
import type { CycleOptions, Options } from '../watch/types.ts';
import { scratchDir } from './core/card-files.ts';
import { handoffName } from './core/handoff-name.ts';
import { startMessage } from './core/start-message.ts';
import type { Invocation, Model } from './core/types.ts';

export type RoleOrder = {
  invocation: Invocation;
  model: Model;
  cardId: string;
  worktree: string;
  startCommit: string;
};
export type RoleContext = { options: CycleOptions; safetyNetDir: string; clone: string; projectId: string };

const BRIEFS = new URL('./briefs/', import.meta.url);

const brief = (name: string) => readFileSync(new URL(`${name}.md`, BRIEFS), 'utf8');

export const roleStartMessage = (invocation: Invocation): string =>
  startMessage({ shared: brief('shared'), role: brief(invocation.role) }, invocation);

export function sessionFiles(options: Pick<Options, 'paths'>, sessionId: string) {
  const file = (ending: string) => path.join(options.paths.cards, `${sessionId}.${ending}`);
  return {
    settings: file('settings.json'),
    pid: file('pid'),
    stderr: file('stderr.log'),
    snapshots: file('snapshots.jsonl'),
  };
}

export function notePathFor(invocation: Pick<Invocation, 'slug' | 'task' | 'role' | 'round' | 'sessionId'>): string {
  return `${scratchDir(invocation.slug)}notes/${handoffName(invocation)}`;
}

export function roleCommand(
  { options, safetyNetDir, clone, projectId }: RoleContext,
  { invocation, model, worktree }: RoleOrder,
  { keyFile, temporaryFolder }: { keyFile: string; temporaryFolder: string },
): Spawn {
  const files = sessionFiles(options, invocation.sessionId);
  const spawn = sessionSpawn(options, {
    prompt: roleStartMessage(invocation),
    ticket: invocation.ticket,
    sessionId: invocation.sessionId,
    projectId,
    clone,
    cwd: worktree,
    settingsFile: files.settings,
    boardAccess: 'read',
    snapshots: { worktree, file: files.snapshots },
    safetyNetDir,
    keyFile,
  });
  return {
    ...spawn,
    args: [...spawn.args, '--model', model.toLowerCase()],
    env: { ...spawn.env, TMPDIR: temporaryFolder },
  };
}
