// watch.pid is the watcher's lock: a second watcher would stop the first one's card session as a leftover.
import { linkSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// A starter that died mid-takeover leaves its takeover file; past this it no longer counts.
const TAKEOVER_STALE_MS = 10_000;

const syncSleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const read = (file: string) => { try { return readFileSync(file, 'utf8'); } catch { return null; } };
// The file appears with its pid in it: another starter would take an empty one for stale and remove it.
function create(file: string, pid: number) {
  const temp = `${file}.${pid}.tmp`;
  // One left by a starter that died can be the lock itself under a second name, so it is never written to.
  rmSync(temp, { force: true });
  try {
    writeFileSync(temp, `${pid}\n`, { flag: 'wx' });
    linkSync(temp, file);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    return false;
  } finally {
    rmSync(temp, { force: true });
  }
}

// `node <flags> <...>/bin/temper run …`, or `temper-watch` from before the rename: the script's own name and its verb,
// since `temper logs` and any folder can hold the word.
function scriptAndVerb(commandLine: string) {
  const args = commandLine.split('\0').slice(1);
  const script = args.findIndex((a) => !a.startsWith('-'));
  return { script: path.basename(args[script] ?? ''), verb: args[script + 1] };
}

function isWatcher(commandLine: string) {
  const { script, verb } = scriptAndVerb(commandLine);
  return ['temper', 'temper-watch'].includes(script) && verb === 'run';
}

const commandLineOf = (pid: number) => readFileSync(`/proc/${pid}/cmdline`, 'utf8');

// `commandLine` is a test seam.
type Seam = { commandLine?: (pid: number) => string };

function alive(pid: number, isOurs: (commandLine: string) => boolean, { commandLine = commandLineOf }: Seam) {
  if (!Number.isInteger(pid) || pid < 2) return false;
  try { process.kill(pid, 0); } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EPERM') return false; }
  // After a reboot the pid can be another program's.
  try { return isOurs(commandLine(pid)); } catch { return true; }
}

export const loopAlive = (pid: number, seam: Seam = {}) => pid !== process.pid && alive(pid, isWatcher, seam);

// Whether the pid is still that of `temper <verb>`, for one of these verbs.
export function commandAlive(pid: number, verbs: string[], seam: Seam = {}) {
  const isCommand = (commandLine: string) => {
    const { script, verb } = scriptAndVerb(commandLine);
    return script === 'temper' && verbs.includes(verb);
  };
  return alive(pid, isCommand, seam);
}

// Debian's node can be called nodejs, and others' node-24 or node24.
const NODE = /^node(js)?-?\d*$/;

// The verb of the `temper <verb>` that this pid is, or null. Asked of any process, so the program counts too: the words can
// be the arguments of `tail` or an editor.
export function commandVerb(pid: number, { commandLine = commandLineOf }: Seam = {}): string | null {
  try {
    const line = commandLine(pid);
    const { script, verb } = scriptAndVerb(line);
    return script === 'temper' && NODE.test(path.basename(line.split('\0')[0])) ? (verb ?? null) : null;
  } catch {
    return null;
  }
}

// Null once `pidFile` holds `pid`, else the pid of the live loop that holds it. `onStale` is a test seam.
export function takeLock(pidFile: string, { pid = process.pid, isAlive = loopAlive, onStale = () => {} }: {
  pid?: number;
  isAlive?: (pid: number) => boolean;
  onStale?: (seen: string | null) => void;
} = {}) {
  mkdirSync(path.dirname(pidFile), { recursive: true });
  const takeover = `${pidFile}.takeover`;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (create(pidFile, pid)) return null;
    const seen = read(pidFile);
    const holder = Number(seen?.trim());
    if (seen !== null && isAlive(holder)) return holder;
    onStale(seen);
    // One starter at a time removes a stale lock, and only while it still holds what was judged stale.
    if (create(takeover, pid)) {
      try {
        if (seen !== null && read(pidFile) === seen) rmSync(pidFile, { force: true });
      } finally {
        rmSync(takeover, { force: true });
      }
      continue;
    }
    try {
      if (Date.now() - statSync(takeover).mtimeMs > TAKEOVER_STALE_MS) rmSync(takeover, { force: true });
    } catch { /* gone */ }
    syncSleep(20);
  }
  return 'unknown';
}

export function releaseLock(pidFile: string, pid = process.pid) {
  if (read(pidFile)?.trim() === String(pid)) rmSync(pidFile, { force: true });
}
