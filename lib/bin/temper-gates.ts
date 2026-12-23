// --fresh runs the gates in a fresh clone of the cwd's committed HEAD, as a lander does, so a gate passes only on
// what is committed.
// --result-file writes {"result":"pass"|"fail"|"timeout","command":<the gate that failed, or null>} as JSON once
// the gates have run; the human lines on stdout are not for parsing.
// Exit 0 every gate passed, 1 a gate failed, 124 a gate timed out, 2 the gates could not run (bad arguments,
// uncommitted changes with --fresh, no fresh clone, no Gates: line or one that names no command), 129/130/143 stopped by SIGHUP/SIGINT/SIGTERM.
import { spawn } from 'node:child_process';
import type { ChildProcessByStdio } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { constants, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable } from 'node:stream';
import { GATE_FAILED, GATE_TIMED_OUT, GATE_TIMEOUT_MS, NAMES_NO_COMMAND, gatesValue, gateCommands } from '../temper-md.ts';
import { removeComposeProject, PROJECT_NAME } from '../docker-cleanup.ts';
import { KILL_GRACE_MS, RUN_ID_VAR, newRunId, reapRun } from '../reap.ts';
import { isolatedGitEnv, runGit } from '../safe-git.ts';
import { parseFlags } from '../cli.ts';

function removeFresh() {
  if (fresh) rmSync(fresh, { recursive: true, force: true });
}

function fail(message: string): never {
  process.stderr.write(`temper-gates: ${message}\n`);
  process.exit(2);
}

let flags: Record<string, string | undefined>;
try {
  flags = parseFlags(process.argv.slice(2), { booleans: ['fresh'], required: ['cwd'] }) as typeof flags;
} catch (err) {
  fail((err as Error).message);
}
const timeoutMs = flags['timeout-ms'] === undefined ? GATE_TIMEOUT_MS : Number(flags['timeout-ms']);
if (!(timeoutMs > 0)) fail('--timeout-ms must be a positive number');
const composeProject = flags['compose-project'];
if (composeProject !== undefined && !PROJECT_NAME.test(composeProject)) {
  fail('--compose-project must be lowercase letters, digits, - and _');
}

// The fresh clone: no hooks, and none of the user's global config, as in a lander's scratch clone.
let fresh: string | undefined;
let cwd = flags.cwd as string;
if (flags.fresh) {
  const git = (args: string[]) => runGit(args, { env: isolatedGitEnv() }).trim();
  try {
    if (git(['-C', flags.cwd as string, 'status', '--porcelain', '--untracked-files=no']) !== '') {
      fail('the cwd has uncommitted changes: commit them first');
    }
    const head = git(['-C', flags.cwd as string, 'rev-parse', 'HEAD']);
    fresh = mkdtempSync(join(tmpdir(), 'temper-gates-'));
    git(['clone', '-q', '--no-hardlinks', '--no-checkout', flags.cwd as string, fresh]);
    git(['-C', fresh as string, 'checkout', '-q', '--detach', head]);
  } catch (err) {
    if (fresh) rmSync(fresh, { recursive: true, force: true });
    fail(`no fresh clone: ${((err as { stderr?: Buffer }).stderr || (err as Error).message).toString().trim()}`);
  }
  cwd = fresh as string;
}

let value: string | null | undefined = flags.gates?.trim();
if (value === undefined) {
  let text;
  try {
    text = readFileSync(join(cwd, '.claude', 'temper.md'), 'utf8');
  } catch (err) {
    removeFresh();
    fail((err as Error).message);
  }
  value = gatesValue(text);
  if (value === null) { removeFresh(); fail('no Gates: line in .claude/temper.md'); }
}
const commands = gateCommands(value);
if (commands === null) {
  removeFresh();
  fail(`${flags.gates === undefined ? 'the Gates: line in .claude/temper.md' : 'the --gates value'} ${NAMES_NO_COMMAND}`);
}

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('TEMPER_KANEO_')));
if (composeProject) env.COMPOSE_PROJECT_NAME = composeProject;

// Each gate runs in its own process group, so a timeout or a stop takes whatever it started along with it.
type Gate = ChildProcessByStdio<null, Readable, Readable> & { runId?: string };
const running = new Set<Gate>();
const killGroup = (child: Gate, sig: NodeJS.Signals) => { try { process.kill(-(child.pid as number), sig); } catch { /* already gone */ } };

type Outcome = { command: string; code: number; output: string; ms: number; timedOut?: boolean };

function runOne(command: string) {
  return new Promise<Outcome>((resolve) => {
    const started = Date.now();
    const runId = newRunId();
    const child: Gate = spawn('/bin/sh', ['-c', command], {
      cwd, env: { ...env, [RUN_ID_VAR]: runId }, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
    });
    child.runId = runId;
    running.add(child);
    let output = '';
    let timedOut = false;
    let grace: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child, 'SIGTERM');
      grace = setTimeout(() => killGroup(child, 'SIGKILL'), KILL_GRACE_MS);
    }, timeoutMs);
    const end = (result: { code: number; output: string }) => {
      clearTimeout(timer);
      clearTimeout(grace);
      running.delete(child);
      killGroup(child, 'SIGKILL');
      reapRun({ rootPid: child.pid, runId });
      resolve({ command, ...result, ms: Date.now() - started, ...(timedOut ? { timedOut } : {}) });
    };
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    child.on('error', (err) => end({ code: 127, output: output + err.message }));
    child.on('close', (code, signal) => end({ code: timedOut ? 124 : code ?? (signal ? 128 : 1), output }));
  });
}

let cleaned = false;
const cleanup = () => {
  if (cleaned) return;
  cleaned = true;
  if (composeProject) removeComposeProject(composeProject, { env: process.env });
  removeFresh();
};
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
  process.on(sig, () => {
    for (const child of running) {
      killGroup(child, 'SIGKILL');
      reapRun({ rootPid: child.pid, runId: child.runId });
    }
    cleanup();
    process.exit(128 + constants.signals[sig]);
  });
}

const phase = fresh ? 'card' : 'land';
const seconds = (ms: number) => `${Math.round(ms / 100) / 10}s`;
const writeResult = (result: string, command: string | null = null) => {
  if (flags['result-file']) writeFileSync(flags['result-file'] as string, `${JSON.stringify({ result, command })}\n`);
};
for (const command of commands) {
  const r = await runOne(command);
  const result = r.timedOut ? 'timeout' : r.code === 0 ? 'pass' : 'fail';
  const said = result === 'timeout' ? 'timed out' : result;
  process.stdout.write(`${phase}: gates — ${r.command}: ${said} (${seconds(r.ms)})\n`);
  if (result !== 'pass') {
    cleanup();
    process.stderr.write(r.output);
    writeResult(result, command);
    process.exit(result === 'timeout' ? GATE_TIMED_OUT : GATE_FAILED);
  }
}
cleanup();
writeResult('pass');
