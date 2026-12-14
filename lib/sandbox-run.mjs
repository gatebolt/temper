import { spawn, spawnSync } from 'node:child_process';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REGISTRY_HOSTS, dockerSocketRules } from './settings.mjs';
import { RUN_ID_VAR, newRunId, reapRun } from './reap.mjs';
import { makePrivateDir, pinnedPath, removeTree } from './run-home.mjs';

export class SandboxUnavailable extends Error {
  constructor() {
    super('no sandbox for gates: install srt (@anthropic-ai/sandbox-runtime) or run on macOS');
    this.name = 'SandboxUnavailable';
  }
}

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
// A gate that runs longer than this fails: a hung test server must not hold up the board for ever.
export const GATE_TIMEOUT_MS = 20 * 60_000;
const KILL_GRACE_MS = 5_000;
let detected;

export function detectBackend() {
  if (detected !== undefined) return detected;
  const srt = spawnSync('srt', ['--version'], { stdio: 'ignore' });
  if (!srt.error && srt.status === 0) detected = 'srt';
  else if (process.platform === 'darwin' && existsSync(SANDBOX_EXEC)) detected = 'sandbox-exec';
  else detected = null;
  return detected;
}

function realish(p) {
  let head = path.resolve(p);
  const tail = [];
  for (;;) {
    try { return path.join(realpathSync(head), ...tail.reverse()); } catch {}
    const parent = path.dirname(head);
    if (parent === head) return path.join(head, ...tail.reverse());
    tail.push(path.basename(head));
    head = parent;
  }
}

// The Docker socket card sessions and gates may use. ~/.docker/config.json is read-denied, so the
// docker CLI can't find its context: callers pass DOCKER_HOST alongside the socket exception.
export function detectDockerSocket(env = process.env) {
  const fromUrl = (u) => (u && u.startsWith('unix://') ? u.slice('unix://'.length) : null);
  const configured = fromUrl(env.DOCKER_HOST);
  if (configured) return configured;
  const ctx = spawnSync('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], { encoding: 'utf8', env });
  const fromContext = !ctx.error && ctx.status === 0 ? fromUrl(ctx.stdout.trim()) : null;
  if (fromContext && existsSync(fromContext)) return fromContext;
  return [path.join(os.homedir(), '.docker', 'run', 'docker.sock'), '/var/run/docker.sock'].find((p) => existsSync(p)) ?? null;
}

const sbplString = (p) => `"${p.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

// Later rules win in SBPL, so the explicit denies come after the writable carve-outs, and the read
// denies after the tool dirs' read allowances (reads are allowed by default anyway; writes there are not).
// `pinned`: the writable paths a sandbox may have swapped for a link (the run home, the cache), named through
// pinnedPath, never resolved.
const writablePath = (pinned) => (p) => (pinned.includes(p) ? pinnedPath(p) : realish(p));

export function sbplProfile({ writable, denyWrite, denyRead, readable = [], pinned = [] }) {
  const lines = ['(version 1)', '(allow default)', '(deny file-write*)'];
  lines.push('(allow file-write* (subpath "/dev"))');
  for (const p of writable) lines.push(`(allow file-write* (subpath ${sbplString(writablePath(pinned)(p))}))`);
  for (const p of denyWrite) lines.push(`(deny file-write* (subpath ${sbplString(realish(p))}))`);
  for (const p of readable) lines.push(`(allow file-read* (subpath ${sbplString(realish(p))}))`);
  for (const p of denyRead) lines.push(`(deny file-read* (subpath ${sbplString(realish(p))}))`);
  return `${lines.join('\n')}\n`;
}

// The gate's own processes reach the hosts its policy allows (sandboxPolicy: the package registries and
// the Network: line's hosts), and nothing else: not Kaneo, not any other host. allowLocalBinding lets a
// gate run and test a local server on macOS; on Linux srt ignores it, as each command has its own loopback.
// sandbox-exec, the fallback without srt, limits writes only: it has no proxy to filter hosts by name.
export function srtSettings({ writable, denyWrite, denyRead, readable = [], allowedDomains = REGISTRY_HOSTS, dockerSocket, platform = process.platform, pinned = [] }) {
  return {
    network: { allowedDomains: [...allowedDomains], deniedDomains: [], allowLocalBinding: true, ...dockerSocketRules(dockerSocket, platform) },
    filesystem: { allowWrite: writable.map(writablePath(pinned)), denyWrite: denyWrite.map(realish), denyRead: denyRead.map(realish), allowRead: readable.map(realish) },
  };
}

// Each gate runs in its own process group, so a timeout or a stop takes whatever it started along with it.
const running = new Set();
const killGroup = (child, sig) => { try { process.kill(-child.pid, sig); } catch { /* already gone */ } };

// Stops every gate still running, as a caller that is itself being stopped must.
export function stopAll(sig = 'SIGTERM') {
  for (const child of running) {
    killGroup(child, sig);
    if (sig === 'SIGKILL') reapRun({ rootPid: child.pid, runId: child.runId });
  }
}

function runOne(argv, { cwd, env, timeoutMs }) {
  return new Promise((resolve) => {
    const started = Date.now();
    // Marks every process the gate starts, so those that leave its process group are still found (reap.mjs).
    const runId = newRunId();
    const child = spawn(argv[0], argv.slice(1), { cwd, env: { ...env, [RUN_ID_VAR]: runId }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    child.runId = runId;
    running.add(child);
    let output = '';
    let timedOut = false;
    let grace;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child, 'SIGTERM');
      grace = setTimeout(() => killGroup(child, 'SIGKILL'), KILL_GRACE_MS);
    }, timeoutMs);
    const end = (result) => {
      clearTimeout(timer);
      clearTimeout(grace);
      running.delete(child);
      // Nothing the gate started outlives it: its process group, and whatever left the group.
      killGroup(child, 'SIGKILL');
      reapRun({ rootPid: child.pid, runId });
      resolve({ ...result, ms: Date.now() - started, ...(timedOut ? { timedOut } : {}) });
    };
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    child.on('error', (err) => end({ code: 127, output: output + err.message }));
    child.on('close', (code, signal) => end({ code: timedOut ? 124 : code ?? (signal ? 128 : 1), output }));
  });
}

export async function runSandboxed({ commands, cwd, writable = [], denyWrite = [], denyRead = [], readable = [], pinned = [], allowedDomains, env = process.env, dockerSocket, onResult, timeoutMs = GATE_TIMEOUT_MS }) {
  const backend = detectBackend();
  if (!backend) throw new SandboxUnavailable();
  // The profile lives where no sandbox can write, never in the temp dir: rewritten, it would free the next gate.
  const dir = makePrivateDir({ prefix: 'sandbox-' });
  try {
    const lists = { writable, denyWrite, denyRead, readable, allowedDomains, dockerSocket, pinned };
    let wrap;
    if (backend === 'srt') {
      const file = path.join(dir, 'srt-settings.json');
      writeFileSync(file, JSON.stringify(srtSettings(lists)));
      wrap = (command) => ['srt', '--settings', file, '-c', command];
    } else {
      const file = path.join(dir, 'profile.sb');
      writeFileSync(file, sbplProfile(lists));
      wrap = (command) => [SANDBOX_EXEC, '-f', file, '/bin/sh', '-c', command];
    }
    const results = [];
    for (const command of commands) {
      // An earlier gate may have swapped the run home or the cache for a link: refused before the next starts.
      for (const p of pinned) pinnedPath(p);
      const result = { command, ...(await runOne(wrap(command), { cwd, env, timeoutMs })) };
      results.push(result);
      onResult?.(result);
      if (result.code !== 0) return { ok: false, results };
    }
    return { ok: true, results };
  } finally {
    removeTree(dir);
  }
}
