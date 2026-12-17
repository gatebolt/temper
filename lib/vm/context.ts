import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { checkPlatform } from '../preflight.cjs';
import { Cancelled, createTerminal } from './terminal.ts';
import type { Terminal } from './terminal.ts';

export type RunResult = { status: number; stdout: string; stderr: string };

export interface Vm {
  home: string;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  uid: number;
  user: string;
  pluginDir: string;
  out: (line: string) => void;
  err: (line: string) => void;
  term: Terminal;
  // Never throws. A missing program is status 127, one that took longer than timeoutMs 124.
  run: (cmd: string, args: string[], opts?: { input?: string; timeoutMs?: number }) => RunResult;
  fetch: typeof fetch;
  now: () => number;
  // Throws Cancelled as soon as `signal` aborts.
  sleep: (ms: number) => Promise<void>;
  // Aborts on the first Ctrl-C or request to end; a second one ends the process at once.
  signal: AbortSignal;
}

export const runner =
  (env: NodeJS.ProcessEnv): Vm['run'] =>
  (cmd, args, { input, timeoutMs } = {}) => {
    const r = spawnSync(cmd, args, {
      env,
      input: input ?? '',
      timeout: timeoutMs,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    const result = { stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
    const code = (r.error as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT') return { ...result, status: 127, stderr: `${cmd}: not found` };
    if (code === 'ETIMEDOUT') {
      return { ...result, status: 124, stderr: `${cmd} gave no answer in ${timeoutMs! / 1000} s` };
    }
    // EPIPE only says that the program didn't read all its input: its own status still counts.
    if (r.error && code !== 'EPIPE') return { ...result, status: 126, stderr: r.error.message };
    return { ...result, status: r.status ?? 128 + os.constants.signals[r.signal!] };
  };

// Why this user on this machine can't use temper's commands, or null.
export function refusal({ platform, uid }: Pick<Vm, 'platform' | 'uid'>): string | null {
  const checked = checkPlatform(platform);
  if (!checked.ok) return checked.message!;
  if (platform !== 'linux') return `temper: the watcher runs as a systemd user service, and ${platform} has none`;
  if (uid === 0) return "temper: don't run this as root or with sudo: run it as the watcher's user";
  return null;
}

export const surroundings = () => ({ platform: process.platform, uid: process.getuid?.() ?? -1 });

function userName(env: NodeJS.ProcessEnv, uid: number) {
  try {
    return os.userInfo().username;
  } catch {
    return env.USER ?? String(uid);
  }
}

export function realVm(): Vm {
  const { platform, uid } = surroundings();
  const { env, stdin, stdout, stderr } = process;
  const controller = new AbortController();
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.once(sig, () => controller.abort());
  const { signal } = controller;
  return {
    home: os.homedir(),
    env,
    platform,
    uid,
    user: userName(env, uid),
    pluginDir: join(dirname(realpathSync(fileURLToPath(import.meta.url))), '..', '..'),
    out: (line) => stdout.write(`${line}\n`),
    err: (line) => stderr.write(`${line}\n`),
    // Questions stay on the terminal when stdout goes to a file or a pipe.
    term: createTerminal({ input: stdin, output: stdout.isTTY ? stdout : stderr, signal }),
    run: runner(env),
    fetch,
    now: Date.now,
    sleep: async (ms) => {
      try {
        await wait(ms, undefined, { signal });
      } catch {
        throw new Cancelled();
      }
    },
    signal,
  };
}
