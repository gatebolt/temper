// One card session: a process leading its own group, its stderr kept in a log, and on the way out everything it
// started stopped with it.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { redact } from './events.mjs';
import { RUN_ID_VAR, carriesRunId, newRunId, reapRun } from './reap.mjs';

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The kill grace runs on its own timer: the loop's stop signal, which cuts every other wait short, must not cut it.
const settlesWithin = (promise, ms) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve(false), ms);
  promise.then(() => { clearTimeout(timer); resolve(true); });
});
const groupAlive = (pgid) => { try { process.kill(-pgid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };

function lastLineOf(file, from) {
  try {
    const text = readFileSync(file, 'utf8').slice(from);
    return text.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? null;
  } catch { return null; }
}

// `onLine` gets each stdout line. The pid file names the group and the run id, for reapLeftover.
export function startSession({ command, args, cwd, env, pidFile, stderrLog, secrets = [], killGraceMs, onLine }) {
  const runId = newRunId();
  mkdirSync(path.dirname(stderrLog), { recursive: true });
  const stderrFrom = existsSync(stderrLog) ? statSync(stderrLog).size : 0;
  // The run id marks every process the session starts, so reap finds setsid descendants.
  const child = spawn(command, args, { cwd, env: { ...env, [RUN_ID_VAR]: runId }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  createInterface({ input: child.stderr }).on('line', (text) => appendFileSync(stderrLog, `${redact(text, secrets)}\n`));
  // A loop that dies uncleanly leaves this for the next to stop.
  if (child.pid) writeFileSync(pidFile, `${child.pid} ${runId}\n`);
  let exit = null;
  const exited = new Promise((resolve) => {
    child.on('exit', (code, signal) => resolve((exit = { code, signal })));
    child.on('error', (err) => resolve((exit = { code: err.code ?? 'spawn error', signal: null, spawnError: !child.pid })));
  });
  const closed = new Promise((resolve) => child.on('close', resolve));
  createInterface({ input: child.stdout }).on('line', onLine);
  const group = (sig) => { try { process.kill(-child.pid, sig); } catch { /* already gone */ } };

  return {
    get exit() { return exit; },
    exited,
    // The exit of a session that never started (no such file, say), or null.
    async spawnError() {
      await Promise.race([exited, realSleep(0)]);
      if (!exit?.spawnError) return null;
      rmSync(pidFile, { force: true });
      return exit;
    },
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
// only a group still carrying the session's run id is stopped. Null when the pid file names no live group, else
// the group and whether it was stopped.
export async function reapLeftover(pidFile, killGraceMs) {
  if (!existsSync(pidFile)) return null;
  const [pidText, runId = ''] = readFileSync(pidFile, 'utf8').trim().split(/\s+/);
  const pgid = Number(pidText);
  let found = null;
  if (Number.isInteger(pgid) && pgid > 1 && groupAlive(pgid)) {
    found = { pgid, stopped: false };
    if (/^[0-9a-f]+$/.test(runId) && carriesRunId(pgid, runId)) {
      try { process.kill(-pgid, 'SIGTERM'); } catch { /* gone */ }
      for (let waited = 0; waited < killGraceMs && groupAlive(pgid); waited += 50) await realSleep(50);
      if (groupAlive(pgid)) { try { process.kill(-pgid, 'SIGKILL'); } catch { /* gone */ } }
      reapRun({ runId });
      found.stopped = true;
    }
  }
  rmSync(pidFile, { force: true });
  return found;
}
