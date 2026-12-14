import { execFileSync } from 'node:child_process';

// Whether a process still runs. A killed process whose parent never reaps it (an init that doesn't, as in a
// bare container) stays as a zombie, which signal 0 still finds: that counts as gone.
export function alive(pid) {
  try { process.kill(pid, 0); } catch { return false; }
  try {
    return !execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().startsWith('Z');
  } catch { return false; }
}
