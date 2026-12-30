import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Card } from './board.ts';
import { composeProjectFor } from './docker-cleanup.ts';
import { firstErrorLine } from './error-line.ts';
import { redact } from './events.ts';
import type { GitHost } from './githost/github.ts';
import { isolatedGitEnv, requireRepoPath, runGit, withoutSecrets } from './safe-git.ts';
import { GATE_FAILED, GATE_TIMED_OUT, NAMES_NO_COMMAND, gateCommands, gatesValue } from './temper-md.ts';
import { withJsonForms } from './transcripts.ts';

const GATES_BIN = path.join(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..', 'bin', 'temper-gates');
export const GATES_COMMAND = [process.execPath, GATES_BIN];
const STDERR_KEPT = 1024 * 1024;

export type GateRunner = {
  card: Pick<Card, 'ticket'>; host: GitHost; landDir: string; env: NodeJS.ProcessEnv; signal?: AbortSignal;
  gatesCommand: string[]; gateTimeoutMs?: number; killGraceMs: number; secrets: () => string[];
  say: (line: string) => void;
};
// `command` is as the Gates: line has it. `error` has no secrets in it.
export type RedGate = { command: string; hasTimedOut: boolean; error: string | null };
export type GatesResult = { kind: 'green' } | { kind: 'red'; gate: RedGate } | { kind: 'not-run'; reason: string };

export class Aborted extends Error {
  constructor() { super('temper stopped the gates'); this.name = 'Aborted'; }
}

// The scratch clone sees no global config, so the identity is read once per land and passed in.
export const scratchGit = (dir: string, args: string[], identity: string[] = []) =>
  runGit([...identity, '-C', requireRepoPath(dir), ...args], { env: isolatedGitEnv() }).trim();

export function newScratchFolder({ card, landDir }: Pick<GateRunner, 'card' | 'landDir'>) {
  mkdirSync(landDir, { recursive: true });
  return mkdtempSync(path.join(landDir, `${card.ticket.replace(/[^\w-]/g, '-')}-`));
}

// A clone with a git dir of its own, so nothing a card left in the clone's .git reaches the git run there. Its origin/*
// is what GitHub has, fetched by the host into its mirror and from there into the scratch clone.
export function fillFromGithub(scratch: string, host: GitHost) {
  scratchGit(scratch, ['init', '-q']);
  scratchGit(scratch, ['remote', 'add', 'origin', host.remote]);
  host.fetch();
  host.fetchInto(scratch);
}

type FoundGates = { gates: string } | { problem: string };

// The Gates: value from the default branch on the host, never the card branch's own: a card can't weaken its gates.
export const gatesOnMain = (scratch: string, main: string | null): FoundGates =>
  gatesAt(scratch, `refs/remotes/origin/${main}`, `${main}`);

// `where`: the commit in words, for the problem.
export function gatesAt(scratch: string, commit: string, where: string): FoundGates {
  let text;
  try {
    text = scratchGit(scratch, ['cat-file', 'blob', `${commit}:.claude/temper.md`]);
  } catch {
    return { problem: `no .claude/temper.md on ${where}` };
  }
  const gates = gatesValue(text);
  if (gates === null) return { problem: `no Gates: line on ${where}` };
  if (gateCommands(gates) === null) return { problem: `the Gates: line on ${where} ${NAMES_NO_COMMAND}` };
  return { gates };
}

function spawnGates(cmd: string, args: string[], { env, signal, say, killGraceMs }: {
  env: NodeJS.ProcessEnv; signal?: AbortSignal; say: (line: string) => void; killGraceMs: number;
}) {
  return new Promise<{ status: number | null; stderr: string; error?: Error }>((resolve) => {
    const child: ChildProcess = spawn(cmd, args, { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let pending = '';
    let grace: NodeJS.Timeout | undefined;
    const kill = (sig: NodeJS.Signals) => { try { process.kill(-(child.pid as number), sig); } catch { /* gone */ } };
    const onAbort = () => { kill('SIGTERM'); grace = setTimeout(() => kill('SIGKILL'), killGraceMs); };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    const end = (status: number | null, error?: Error) => {
      clearTimeout(grace);
      signal?.removeEventListener('abort', onAbort);
      if (pending) say(pending);
      resolve({ status, stderr, error });
    };
    child.on('error', (err) => end(null, err));
    child.on('close', (code) => end(code));
    // With no file descriptor left there are no pipes, and the error comes next.
    if (!child.stdout || !child.stderr) return;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      pending += d;
      const lines = pending.split('\n');
      pending = lines.pop() as string;
      for (const line of lines) if (line) say(line);
    });
    // Only the start of a failed gate's output is read for its error line.
    child.stderr.on('data', (d) => { if (stderr.length < STDERR_KEPT) stderr += d; });
  });
}

// The exit code says how the gates went; the result file only names the gate, since a gate can write it too.
export async function runGates(runner: GateRunner, scratch: string, gates: string): Promise<GatesResult> {
  const { card, gatesCommand, say, env: given, signal, gateTimeoutMs, killGraceMs, secrets } = runner;
  const [cmd, ...args] = gatesCommand;
  const env = withoutSecrets(given);
  const composeProject = composeProjectFor(card.ticket, 'land');
  const timeout = gateTimeoutMs === undefined ? [] : ['--timeout-ms', String(gateTimeoutMs)];
  const resultFile = `${scratch}.gates.json`;
  let r;
  let command: unknown;
  try {
    const flags = ['--cwd', scratch, '--gates', gates, '--compose-project', composeProject, '--result-file', resultFile,
      ...timeout];
    r = await spawnGates(cmd, [...args, ...flags], { env, signal, say, killGraceMs });
    try { command = JSON.parse(readFileSync(resultFile, 'utf8')).command; } catch { /* none written */ }
  } finally {
    rmSync(resultFile, { force: true });
  }
  if (signal?.aborted) throw new Aborted();
  if (r.status === 0) return { kind: 'green' };
  if (typeof command === 'string' && r.status === GATE_TIMED_OUT) {
    return { kind: 'red', gate: { command, hasTimedOut: true, error: null } };
  }
  // Redacted before it is cut: half a secret would not be recognised.
  const said = redact(r.stderr, withJsonForms(secrets()));
  if (typeof command === 'string' && r.status === GATE_FAILED) {
    return { kind: 'red', gate: { command, hasTimedOut: false, error: firstErrorLine(said) } };
  }
  return { kind: 'not-run', reason: said.trim().split('\n')[0] || (r.error?.message ?? `exit ${r.status}`) };
}
