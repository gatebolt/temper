import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { realpathSync } from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { redact } from '../events.ts';
import type { PermissionCheck } from '../githost/github.ts';
import { checkPlatform } from '../preflight.cjs';
import { Cancelled, createTerminal, plain } from './terminal.ts';
import type { Terminal } from './terminal.ts';

export type RunResult = { status: number; stdout: string; stderr: string };

export interface RunOptions {
  input?: string;
  timeoutMs?: number;
  // The whole environment of this call, in place of the command's own. Its PATH is where the program is looked for.
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  // For what must be put right after Ctrl-C: the program starts all the same, and no Ctrl-C but a second one stops it.
  evenCancelled?: boolean;
  // Told the program's pid as soon as it runs.
  onStart?: (pid: number) => void;
  // Given what the program prints on stdout, as it comes. The result's stdout is then empty.
  onStdout?: (chunk: Buffer) => void;
}

export interface Vm {
  home: string;
  env: NodeJS.ProcessEnv;
  cwd: string;
  platform: NodeJS.Platform;
  uid: number;
  user: string;
  pluginDir: string;
  out: (line: string) => void;
  err: (line: string) => void;
  term: Terminal;
  // stdout, for a view that redraws itself: `out` strips the control characters that clear it.
  screen: { isTTY: boolean; clear(): void };
  // What no output may hold: a command adds each secret as soon as it has it. `out` and `err` print *** for it.
  secrets: string[];
  // Ends with the program, not with what it leaves running. Never throws. Status 127 is a missing program, 126 one that
  // can't be started, 124 one that took longer than timeoutMs, and 130 one that Ctrl-C stopped or kept from starting.
  run: (cmd: string, args: string[], opts?: RunOptions) => Promise<RunResult>;
  // `run` for a program that goes on until `signal` aborts: `onLine` gets each line it prints, as it comes.
  spawn: (cmd: string, args: string[], onLine: (line: string) => void) => Promise<RunResult>;
  fetch: typeof fetch;
  now: () => number;
  // Throws Cancelled as soon as `signal` aborts, or with `evenCancelled` sleeps on.
  sleep: (ms: number, opts?: { evenCancelled?: boolean }) => Promise<void>;
  // Aborts on the first Ctrl-C, hang-up or request to end; a second one that isn't a hang-up ends the process at once.
  signal: AbortSignal;
  // What the GitHub token may not do on `repo`, found by a test push and a PR probe; by default through the
  // watcher's own mirror and login. Status asks it only while the watcher is stopped.
  checkPermissions?: (repo: string) => Promise<PermissionCheck>;
}

// The reader of stdout is gone, as `head` is once it has its lines. The signal's reason, so that nobody is told.
export class OutputClosed extends Error {}

// Longest first: a secret that starts another would leave the other's end in sight. Also as it reads once its control
// characters are stripped.
export const hide = (secrets: string[], text: string) =>
  redact(
    text,
    secrets.flatMap((secret) => [secret, plain(secret)]).toSorted((a, b) => b.length - a.length),
  );

// Every line a command prints goes through this: much of their text comes from Kaneo, GitHub and other programs.
export const hiding = (secrets: string[], write: (line: string) => void) => (line: string) =>
  write(hide(secrets, plain(line)));

const GRACE_MS = 2000;
// A process that a program leaves behind can hold its output open for ever, so once the program itself has ended, its
// output is over when nothing has arrived for DRAIN_MS, or after DRAIN_MAX_MS if what it left keeps printing.
const DRAIN_MS = 200;
const DRAIN_MAX_MS = 2000;

// Each has its own process group, so the terminal's Ctrl-C doesn't reach it and its own children end with it.
const running = new Set<ChildProcessWithoutNullStreams>();
function signalGroup(child: ChildProcessWithoutNullStreams, sig: NodeJS.Signals) {
  try {
    process.kill(-child.pid!, sig);
  } catch {
    /* already gone */
  }
}
process.on('exit', () => running.forEach((child) => signalGroup(child, 'SIGKILL')));

export const runner =
  (env: NodeJS.ProcessEnv, signal: AbortSignal): Vm['run'] =>
  (cmd, args, { input, timeoutMs, env: own, cwd, evenCancelled = false, onStart, onStdout } = {}) =>
    new Promise((resolve) => {
      const refuse = (status: number, stderr: string) => resolve({ status, stdout: '', stderr });
      if (signal.aborted && !evenCancelled) return refuse(130, `${cmd} was cancelled`);
      // Node's own error for this repeats the argument, which may be a secret.
      if (args.some((arg) => arg.includes('\0'))) return refuse(126, 'an argument holds a null byte');
      const couldNotStart = (err: unknown) => {
        const { code } = err as NodeJS.ErrnoException;
        if (code === 'ENOENT') refuse(127, `${cmd}: not found`);
        else refuse(126, `${cmd} could not be started (${code})`);
      };
      let child: ChildProcessWithoutNullStreams;
      try {
        child = spawn(cmd, args, { env: own ?? env, cwd, detached: true });
      } catch (err) {
        return couldNotStart(err);
      }
      if (child.pid !== undefined) {
        running.add(child);
        onStart?.(child.pid);
      }

      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let chunks = 0;
      const keep = (take: (chunk: Buffer) => void) => (chunk: Buffer) => {
        chunks += 1;
        take(chunk);
      };
      child.stdout.on('data', keep(onStdout ?? ((chunk) => stdout.push(chunk))));
      child.stderr.on(
        'data',
        keep((chunk) => stderr.push(chunk)),
      );
      // A program that doesn't read all its input is fine: its own status counts.
      child.stdin.on('error', () => {});
      child.stdin.end(input ?? '');

      let stopped: { status: number; why: string } | null = null;
      // Set once the program itself has ended: when its output is over at the latest.
      let outputEndsBy: number | null = null;
      let isFinished = false;
      const timers: NodeJS.Timeout[] = [];
      const stop = (status: number, why: string) => {
        if (stopped) return;
        // The program has ended, with a status of its own: only the wait for its output is cut short.
        if (outputEndsBy !== null) {
          outputEndsBy = Date.now();
          return;
        }
        stopped = { status, why };
        signalGroup(child, 'SIGTERM');
        timers.push(setTimeout(() => signalGroup(child, 'SIGKILL'), GRACE_MS));
      };
      const cancel = () => stop(130, `${cmd} was cancelled`);
      if (!evenCancelled) signal.addEventListener('abort', cancel);
      if (timeoutMs !== undefined) {
        timers.push(setTimeout(() => stop(124, `${cmd} gave no answer in ${timeoutMs / 1000} s`), timeoutMs));
      }
      const settle = () => {
        timers.forEach(clearTimeout);
        signal.removeEventListener('abort', cancel);
        running.delete(child);
      };
      const finish = () => {
        if (isFinished) return;
        isFinished = true;
        settle();
        child.stdout.destroy();
        child.stderr.destroy();
        const printed = Buffer.concat(stderr).toString();
        const ended = child.exitCode ?? 128 + (os.constants.signals[child.signalCode!] ?? 0);
        resolve({
          status: stopped?.status ?? ended,
          stdout: Buffer.concat(stdout).toString(),
          stderr: stopped ? `${stopped.why}\n${printed}` : printed,
        });
      };
      const drain = () => {
        const seen = chunks;
        // The check comes after a round of reading, or output that waited while this process was busy would be lost.
        const check = () => (chunks === seen || Date.now() >= outputEndsBy! ? finish() : drain());
        if (!isFinished) timers.push(setTimeout(() => setImmediate(check), DRAIN_MS));
      };
      child.on('error', (err) => {
        settle();
        couldNotStart(err);
      });
      child.on('exit', () => {
        if (stopped) signalGroup(child, 'SIGKILL');
        outputEndsBy = Date.now() + DRAIN_MAX_MS;
        drain();
      });
      child.on('close', finish);
    });

export const spawner =
  (run: Vm['run']): Vm['spawn'] =>
  (cmd, args, onLine) => {
    const decoder = new StringDecoder();
    // What the program never ended with a newline is not given: half a line can hold half a secret, which nothing hides.
    let rest = '';
    const onStdout = (chunk: Buffer) => {
      const lines = (rest + decoder.write(chunk)).split('\n');
      rest = lines.pop()!;
      lines.forEach(onLine);
    };
    return run(cmd, args, { onStdout });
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
  const { signal } = controller;
  const interrupt = () => {
    if (signal.aborted) process.exit(130);
    controller.abort();
  };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGQUIT'] as const) process.on(sig, interrupt);
  // A terminal that closes sends more than one of these at once, which nobody means as a second request.
  process.on('SIGHUP', () => controller.abort());
  // Without these, a reader that has gone away is an uncaught error with its stack.
  stdout.on('error', () => controller.abort(new OutputClosed()));
  stderr.on('error', () => {});
  // Questions stay on the terminal when stdout goes to a file or a pipe.
  const term = createTerminal({ input: stdin, output: stdout.isTTY ? stdout : stderr, signal, interrupt });
  process.on('exit', term.close);
  const secrets: string[] = [];
  const run = runner(env, signal);
  return {
    home: os.homedir(),
    env,
    cwd: process.cwd(),
    platform,
    uid,
    user: userName(env, uid),
    pluginDir: join(dirname(realpathSync(fileURLToPath(import.meta.url))), '..', '..'),
    out: hiding(secrets, (line) => stdout.write(`${line}\n`)),
    err: hiding(secrets, (line) => stderr.write(`${line}\n`)),
    screen: { isTTY: Boolean(stdout.isTTY), clear: () => stdout.write('\x1b[H\x1b[2J') },
    term,
    secrets,
    run,
    spawn: spawner(run),
    fetch,
    now: Date.now,
    sleep: async (ms, { evenCancelled = false } = {}) => {
      try {
        await wait(ms, undefined, evenCancelled ? {} : { signal });
      } catch {
        throw new Cancelled();
      }
    },
    signal,
  };
}
