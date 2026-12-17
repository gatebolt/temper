// A process-group kill misses setsid children, so each run's env carries TEMPER_RUN_ID and the reap kills
// descendants plus every process holding it. Never the runner or its ancestors.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const RUN_ID_VAR = 'TEMPER_RUN_ID';
// How long a process stopped with SIGTERM gets before SIGKILL: a card session, the land's temper-gates, a gate.
export const KILL_GRACE_MS = 10_000;
type Exec = (cmd: string, args: string[]) => string;
export const newRunId = () => randomBytes(12).toString('hex');

export function parsePs(text: unknown) {
  return String(text).split('\n').map((l) => l.trim().split(/\s+/))
    .filter((f) => f.length >= 2 && /^\d+$/.test(f[0]) && /^\d+$/.test(f[1]))
    .filter((f) => !(f[2] ?? '').startsWith('Z'))
    .map((f) => ({ pid: Number(f[0]), ppid: Number(f[1]) }));
}

type PsRow = { pid: number; ppid: number };

export function descendants(rows: PsRow[], root: number) {
  const found = new Set([root]);
  for (let grew = true; grew;) {
    grew = false;
    for (const { pid, ppid } of rows) if (found.has(ppid) && !found.has(pid)) { found.add(pid); grew = true; }
  }
  return found;
}

export function ancestors(rows: PsRow[], pid: number) {
  const parent = new Map(rows.map((r) => [r.pid, r.ppid]));
  const out = new Set([pid]);
  for (let p = parent.get(pid); p && !out.has(p); p = parent.get(p)) out.add(p);
  return out;
}

// The pids whose environment holds `<var>=<id>`: /proc on Linux, `ps -E` on macOS (which shows the
// environment of the user's own processes after the command).
function markedPids(runId: string, { platform, exec }: { platform: string; exec: Exec }) {
  const mark = `${RUN_ID_VAR}=${runId}`;
  if (platform === 'linux') {
    const out = [];
    let pids = [];
    try { pids = exec('ls', ['/proc']).split('\n').filter((p) => /^\d+$/.test(p)); } catch { return []; }
    for (const p of pids) {
      try {
        if (readFileSync(`/proc/${p}/environ`, 'latin1').split('\0').includes(mark)) out.push(Number(p));
      } catch { /* gone, or not ours */ }
    }
    return out;
  }
  let text = '';
  try { text = exec('ps', ['-E', '-ww', '-axo', 'pid=,command=']); } catch { return []; }
  const re = new RegExp(`(^|\\s)${mark}(\\s|$)`);
  return text.split('\n').filter((l) => re.test(l))
    .map((l) => Number(l.trim().split(/\s+/)[0])).filter(Number.isInteger);
}

const defaultExec: Exec = (cmd, args) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });

export function carriesRunId(pid: number, runId: string, { platform = process.platform, exec = defaultExec }: { platform?: string; exec?: Exec } = {}) {
  const mark = `${RUN_ID_VAR}=${runId}`;
  if (platform === 'linux') {
    try { return readFileSync(`/proc/${pid}/environ`, 'latin1').split('\0').includes(mark); } catch { return false; }
  }
  try {
    return new RegExp(`(^|\\s)${mark}(\\s|$)`).test(exec('ps', ['-E', '-ww', '-o', 'command=', '-p', String(pid)]));
  } catch { return false; }
}

// Whether a process other than this one still carries the run id.
export const runLeft = (runId: string) =>
  markedPids(runId, { platform: process.platform, exec: defaultExec }).some((p) => p !== process.pid);

export function reapRun({
  rootPid, runId, passes = 5, platform = process.platform, exec = defaultExec, kill = process.kill.bind(process),
  self = process.pid,
}: {
  rootPid?: number; runId?: string; passes?: number; platform?: string; exec?: Exec;
  kill?: (pid: number, signal: string) => unknown; self?: number;
} = {}) {
  const killed = new Set();
  for (let pass = 0; pass < passes; pass++) {
    let rows: PsRow[] = [];
    try { rows = parsePs(exec('ps', ['-axo', 'pid=,ppid=,stat='])); } catch { /* no ps */ }
    const keep = ancestors(rows, self);
    const targets = new Set([
      ...(rootPid ? descendants(rows, rootPid) : []),
      ...(runId ? markedPids(runId, { platform, exec }) : []),
    ]);
    const live = new Set(rows.map((r) => r.pid));
    const now = [...targets].filter((p) => p > 1 && !keep.has(p) && (live.has(p) || !rows.length) && !killed.has(p));
    if (!now.length) break;
    for (const p of now) {
      try { kill(p, 'SIGKILL'); killed.add(p); } catch { killed.add(p); }
    }
  }
  return [...killed];
}
