// Every process a card session or a gate run started dies when it ends. A process-group kill misses one that
// called setsid, and on macOS nothing else ends it: it would keep the run's sandbox rights to write the loop
// folder's .git or its run home after the run. On Linux srt already runs each command under bwrap with
// --new-session --die-with-parent --unshare-pid (srt 0.0.83, linux-sandbox-utils.js), so its PID namespace,
// and everything in it, dies with the command; this is defence in depth there.
//
// Each run gets a TEMPER_RUN_ID marker in its environment, which its descendants inherit even once they are
// reparented away from it. A reap kills the root's descendants, walked by ppid, and every process whose
// environment holds the marker, scanning again until none is left. Never the runner itself or its ancestors.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const RUN_ID_VAR = 'TEMPER_RUN_ID';
export const newRunId = () => randomBytes(12).toString('hex');

// `ps -axo pid=,ppid=,stat=` as rows; zombies are left out, as killing one does nothing.
export function parsePs(text) {
  return String(text).split('\n').map((l) => l.trim().split(/\s+/)).filter((f) => f.length >= 2 && /^\d+$/.test(f[0]) && /^\d+$/.test(f[1]))
    .filter((f) => !(f[2] ?? '').startsWith('Z'))
    .map((f) => ({ pid: Number(f[0]), ppid: Number(f[1]) }));
}

// The root and every process below it.
export function descendants(rows, root) {
  const found = new Set([root]);
  for (let grew = true; grew;) {
    grew = false;
    for (const { pid, ppid } of rows) if (found.has(ppid) && !found.has(pid)) { found.add(pid); grew = true; }
  }
  return found;
}

// A pid and its ancestors, which a reap never kills.
export function ancestors(rows, pid) {
  const parent = new Map(rows.map((r) => [r.pid, r.ppid]));
  const out = new Set([pid]);
  for (let p = parent.get(pid); p && !out.has(p); p = parent.get(p)) out.add(p);
  return out;
}

// The pids whose environment holds `<var>=<id>`: /proc on Linux, `ps -E` on macOS (which shows the
// environment of the user's own processes after the command).
function markedPids(runId, { platform, exec }) {
  const mark = `${RUN_ID_VAR}=${runId}`;
  if (platform === 'linux') {
    const out = [];
    let pids = [];
    try { pids = exec('ls', ['/proc']).split('\n').filter((p) => /^\d+$/.test(p)); } catch { return []; }
    for (const p of pids) {
      try { if (readFileSync(`/proc/${p}/environ`, 'latin1').split('\0').includes(mark)) out.push(Number(p)); } catch { /* gone, or not ours */ }
    }
    return out;
  }
  let text = '';
  try { text = exec('ps', ['-E', '-ww', '-axo', 'pid=,command=']); } catch { return []; }
  const re = new RegExp(`(^|\\s)${mark}(\\s|$)`);
  return text.split('\n').filter((l) => re.test(l)).map((l) => Number(l.trim().split(/\s+/)[0])).filter(Number.isInteger);
}

const defaultExec = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });

// SIGKILLs what the run left. Returns the pids it killed.
export function reapRun({ rootPid, runId, passes = 5, platform = process.platform, exec = defaultExec, kill = process.kill.bind(process), self = process.pid } = {}) {
  const killed = new Set();
  for (let pass = 0; pass < passes; pass++) {
    let rows = [];
    try { rows = parsePs(exec('ps', ['-axo', 'pid=,ppid=,stat='])); } catch { /* no ps */ }
    const keep = ancestors(rows, self);
    const targets = new Set([...(rootPid ? descendants(rows, rootPid) : []), ...(runId ? markedPids(runId, { platform, exec }) : [])]);
    const live = new Set(rows.map((r) => r.pid));
    const now = [...targets].filter((p) => p > 1 && !keep.has(p) && (live.has(p) || !rows.length) && !killed.has(p));
    if (!now.length) break;
    for (const p of now) {
      try { kill(p, 'SIGKILL'); killed.add(p); } catch { killed.add(p); }
    }
  }
  return [...killed];
}
