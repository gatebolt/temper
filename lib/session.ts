import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { redact } from './events.ts';
import { KILL_GRACE_MS, RUN_ID_VAR, carriesRunId, newRunId, reapRun, runLeft } from './reap.ts';

const realSleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// The kill grace runs on its own timer: the loop's stop signal, which cuts every other wait short, must not cut it.
const settlesWithin = (promise: Promise<unknown>, ms: number) => new Promise<boolean>((resolve) => {
  const timer = setTimeout(() => resolve(false), ms);
  promise.then(() => { clearTimeout(timer); resolve(true); });
});
const groupAlive = (pgid: number) => {
  try { process.kill(-pgid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === 'EPERM'; }
};

function appendIfPossible(file: string, text: string) {
  // A full disk loses the line: thrown from an output handler, it would stop the watcher and every other session.
  try { appendFileSync(file, text); } catch { /* the log is short of this line */ }
}

// How a session's process ended, or why it could not be started.
export type SessionExit = { code: number | string | null; signal: NodeJS.Signals | null };

export type Session = {
  readonly exit: SessionExit | null;
  exited: Promise<SessionExit>;
  spawned: Promise<SessionExit | null>;
  stop(): Promise<void>;
  reap(): Promise<void>;
  // Whether the session, or anything it started, is still there.
  running(): boolean;
  lastStderrLine(): string | null;
};

// The pid file's `<pgid> <runId>` line is what reapLeftover reads.
export function startSession({
  command, args, cwd, env, pidFile, stderrLog, secrets = () => [], killGraceMs = KILL_GRACE_MS, onLine,
}: {
  command: string; args: string[]; cwd: string; env: NodeJS.ProcessEnv; pidFile: string; stderrLog: string;
  secrets?: () => string[]; killGraceMs?: number; onLine: (line: string) => void;
}): Session {
  const runId = newRunId();
  mkdirSync(path.dirname(stderrLog), { recursive: true });
  const child = spawn(command, args, {
    cwd, env: { ...env, [RUN_ID_VAR]: runId }, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let lastStderrLine: string | null = null;
  createInterface({ input: child.stderr }).on('line', (text) => {
    const line = redact(text, secrets());
    lastStderrLine = line.trim() || lastStderrLine;
    appendIfPossible(stderrLog, `${line}\n`);
  });
  // A loop that dies uncleanly leaves this for the next to stop.
  try {
    if (child.pid) writeFileSync(pidFile, `${child.pid} ${runId}\n`);
  } catch (err) {
    // The caller gets no session to stop, and no later watcher would find this one.
    try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* already gone */ }
    reapRun({ rootPid: child.pid, runId });
    try { rmSync(pidFile, { recursive: true, force: true }); } catch { /* the write's error says more */ }
    throw err;
  }
  let exit: SessionExit | null = null;
  const exited = new Promise<SessionExit>((resolve) => {
    child.on('exit', (code, signal) => resolve((exit = { code, signal })));
    child.on('error', (err: NodeJS.ErrnoException) => resolve((exit = { code: err.code ?? 'spawn error', signal: null })));
  });
  const closed = new Promise((resolve) => child.on('close', resolve));
  // Null once the process runs; the error's exit when it could not be started.
  const spawned = new Promise<SessionExit | null>((resolve) => {
    child.once('spawn', () => resolve(null));
    child.once('error', (err: NodeJS.ErrnoException) => { if (!child.pid) resolve({ code: err.code ?? 'spawn error', signal: null }); });
  });
  createInterface({ input: child.stdout }).on('line', onLine);
  const group = (sig: NodeJS.Signals) => { try { process.kill(-child.pid!, sig); } catch { /* already gone */ } };

  return {
    get exit() { return exit; },
    exited,
    spawned,
    async stop() {
      group('SIGTERM');
      if (!(await settlesWithin(exited, killGraceMs)) && !exit) group('SIGKILL');
      await exited;
    },
    // Whatever the session left running in its process group goes with it, which also lets stdout close.
    async reap() {
      group('SIGTERM');
      if (!(await settlesWithin(closed, killGraceMs))) group('SIGKILL');
      reapRun({ rootPid: child.pid, runId });
      rmSync(pidFile, { force: true });
    },
    running: () => !exit || groupAlive(child.pid!) || runLeft(runId),
    lastStderrLine: () => lastStderrLine,
  };
}

// A session a SIGKILLed loop left running in its own process group. After a reboot the pid can be anyone's, so
// only a group still carrying the session's run id is stopped.
export async function reapLeftover(pidFile: string, killGraceMs = KILL_GRACE_MS) {
  if (!existsSync(pidFile)) return null;
  const [pidText, runId = ''] = readFileSync(pidFile, 'utf8').trim().split(/\s+/);
  const pgid = Number(pidText);
  const marked = /^[0-9a-f]+$/.test(runId);
  let found: { pgid: number; stopped: boolean } | null = null;
  if (Number.isInteger(pgid) && pgid > 1 && groupAlive(pgid)) {
    found = { pgid, stopped: false };
    if (marked && carriesRunId(pgid, runId)) {
      try { process.kill(-pgid, 'SIGTERM'); } catch { /* gone */ }
      for (let waited = 0; waited < killGraceMs && groupAlive(pgid); waited += 50) await realSleep(50);
      if (groupAlive(pgid)) { try { process.kill(-pgid, 'SIGKILL'); } catch { /* gone */ } }
      found.stopped = true;
    }
  }
  // A group whose leader has exited can't be shown to be the session's, but what it left still carries the run id.
  if (marked && reapRun({ runId }).length) found = { pgid, stopped: true };
  rmSync(pidFile, { force: true });
  return found;
}
