import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { composeProjectFor } from '../docker-cleanup.ts';
import { firstErrorLine } from '../error-line.ts';
import { withoutSecrets } from '../safe-git.ts';
import { startSession, type SessionExit } from '../session.ts';
import { GATE_TIMED_OUT } from '../temper-md.ts';
import { withJsonForms } from '../transcripts.ts';
import { firstLine } from '../watch/text.ts';
import type { Options } from '../watch/types.ts';

export type InstallPoll = 'running' | { failed: string | null };
export type Install = { poll(): InstallPoll; stop(): Promise<void>; running(): boolean };
export type InstallOrder = { ticket: string; command: string; worktree: string; timeoutMs?: number };

export function startInstall(options: Options, order: InstallOrder): Install {
  const file = (ending: string) => path.join(options.paths.cards, `${order.ticket}.install.${ending}`);
  const errorLog = file('stderr.log');
  rmSync(errorLog, { force: true });
  const session = startSession({
    command: process.execPath,
    args: installArguments(options, order),
    cwd: order.worktree,
    env: withoutSecrets(options.env),
    pidFile: file('pid'),
    stderrLog: errorLog,
    secrets: () => withJsonForms(options.secrets()),
    killGraceMs: options.limits.killGraceMs,
    onLine: () => {},
  });

  let state: InstallPoll = 'running';
  const finished = session.exited
    .then(async (exit) => {
      await session.reap();
      state = { failed: failureOf(exit, errorLog) };
    })
    .catch((err: unknown) => {
      state = { failed: firstLine(err) };
    });

  return {
    poll: () => state,
    async stop() {
      if (session.exit === null) await session.stop();
      await finished;
    },
    running: () => state === 'running' || session.running(),
  };
}

function installArguments({ pluginDir }: Options, { ticket, command, worktree, timeoutMs }: InstallOrder): string[] {
  const timeout = timeoutMs === undefined ? [] : ['--timeout-ms', String(timeoutMs)];
  return [
    path.join(pluginDir, 'bin', 'temper-gates'),
    ...['--cwd', worktree, '--gates', command, '--compose-project', composeProjectFor(ticket)],
    ...timeout,
  ];
}

function failureOf({ code, signal }: SessionExit, errorLog: string): string | null {
  if (code === 0) return null;
  if (code === GATE_TIMED_OUT) return 'it ran out of time';
  const output = existsSync(errorLog) ? readFileSync(errorLog, 'utf8') : '';
  return firstErrorLine(output) ?? `it said nothing and ended with ${code ?? signal}`;
}
