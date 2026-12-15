import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { redact } from './events.mjs';
import { KILL_GRACE_MS, RUN_ID_VAR, carriesRunId, newRunId, reapRun } from './reap.mjs';

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The kill grace runs on its own timer: the loop's stop signal, which cuts every other wait short, must not cut it.
const settlesWithin = (promise, ms) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(false), ms);
  promise.then(() => { clearTimeout(timer); resolve(true); });
});
const groupAlive = (pgid) => {
  try { process.kill(-pgid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
};

function lastLineOf(file, from) {
  try {
    const text = readFileSync(file, 'utf8').slice(from);
    return text.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? null;
  } catch { return null; }
}

// The pid file's `<pgid> <runId>` line is what reapLeftover reads.
export function startSession({
  command, args, cwd, env, pidFile, stderrLog, secrets = [], killGraceMs = KILL_GRACE_MS, onLine,
}) {
  const runId = newRunId();
  mkdirSync(path.dirname(stderrLog), { recursive: true });
  const stderrFrom = existsSync(stderrLog) ? statSync(stderrLog).size : 0;
  const child = spawn(command, args, {
    cwd, env: { ...env, [RUN_ID_VAR]: runId }, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  createInterface({ input: child.stderr })
    .on('line', (text) => appendFileSync(stderrLog, `${redact(text, secrets)}\n`));
  // A loop that dies uncleanly leaves this for the next to stop.
  if (child.pid) writeFileSync(pidFile, `${child.pid} ${runId}\n`);
  let exit = null;
  const exited = new Promise((resolve) => {
    child.on('exit', (code, signal) => resolve((exit = { code, signal })));
    child.on('error', (err) => resolve((exit = { code: err.code ?? 'spawn error', signal: null })));
  });
  const closed = new Promise((resolve) => child.on('close', resolve));
  // Null once the process runs; the error's exit when it could not be started.
  const spawned = new Promise((resolve) => {
    child.once('spawn', () => resolve(null));
    child.once('error', (err) => { if (!child.pid) resolve({ code: err.code ?? 'spawn error', signal: null }); });
  });
  createInterface({ input: child.stdout }).on('line', onLine);
  const group = (sig) => { try { process.kill(-child.pid, sig); } catch { /* already gone */ } };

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
    lastStderrLine: () => lastLineOf(stderrLog, stderrFrom),
  };
}

// A session a SIGKILLed loop left running in its own process group. After a reboot the pid can be anyone's, so
// only a group still carrying the session's run id is stopped.
export async function reapLeftover(pidFile, killGraceMs = KILL_GRACE_MS) {
  if (!existsSync(pidFile)) return null;
  const [pidText, runId = ''] = readFileSync(pidFile, 'utf8').trim().split(/\s+/);
  const pgid = Number(pidText);
  const marked = /^[0-9a-f]+$/.test(runId);
  let found = null;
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
