// What the team needs of an agent CLI: start a role session, hear what it does, stop it, and say how it ended.
// Every agent-specific detail (its command line, its output, its error words) lives in a runner under runners/.
import type { Usage, Versions } from '../relay.ts';
import type { Role, RunEnd, TaskRef, Tier } from './types.ts';

// settings: the agent's settings file the shell wrote, if any. note: a file the role reads before it starts.
export type RunSpec = {
  role: Role;
  ticket: string;
  task: TaskRef;
  round: number;
  sessionId: string;
  base: string;
  tier: Tier;
  cwd: string;
  env: NodeJS.ProcessEnv;
  pidFile: string;
  stderrLog: string;
  settings?: string;
  note?: string;
  // Redacted from what the session writes to its stderr log and its lines.
  secrets?: () => string[];
  killGraceMs?: number;
};

// line: a progress line to relay, starting with the ticket. versions: what the agent and its plugins said they are.
export type RunEvent =
  | { kind: 'activity'; at: number }
  | { kind: 'line'; text: string }
  | { kind: 'usage'; usage: Usage }
  | { kind: 'versions'; versions: Versions };

// How the process ended. lastLines: its last words, for display; errorLines: those that were errors (stderr, an
// error result), the only ones an end is classified from; result: the agent's own final report, when it gave one.
export type RunExit = {
  code: number | string | null;
  signal: NodeJS.Signals | null;
  lastLines: string[];
  errorLines: string[];
  result?: unknown;
};

// ended() stays null until the process, and whatever it left running, is gone.
export interface Run {
  ended(): RunExit | null;
  stop(): Promise<void>;
}

export interface AgentRunner {
  command(spec: RunSpec): { command: string; args: string[] };
  // The model name a tier runs as.
  model(tier: Tier): string;
  start(spec: RunSpec, onEvent: (e: RunEvent) => void): Run;
  classifyEnd(end: RunExit): RunEnd;
}
