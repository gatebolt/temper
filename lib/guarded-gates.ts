// A gate that landing can run may still be refused to a role, whose commands go through two guards first.
import { execFileSync } from 'node:child_process';
import { decide } from './guard/index.ts';
import { guardedFolders, statePaths } from './paths.ts';
import { safetyNetHook } from './safety-net.ts';
import { firstLine } from './watch/text.ts';

export type RefusedGate = { gate: string; guard: 'CC Safety Net' | "temper's own guard"; reason: string };
// `worktree` must be there, and be a worktree of the clone: CC Safety Net answers otherwise for any other folder.
export type AskedFor = {
  home: string;
  env: NodeJS.ProcessEnv;
  clone: string;
  projectId: string;
  kaneoUrl: string;
  worktree: string;
  safetyNetPkg: string;
};

const TIMEOUT_MS = 30_000;

export function refusedGates(gates: readonly string[], askedFor: AskedFor): RefusedGate[] {
  return gates.flatMap((gate) => [...refusedBySafetyNet(gate, askedFor), ...refusedByOwnGuard(gate, askedFor)]);
}

export function refusedGateInWords({ gate, guard, reason }: RefusedGate): string {
  return `${gate}\nrefused by ${guard}: ${reason}`;
}

const callOf = (gate: string, { worktree }: AskedFor) => ({
  hook_event_name: 'PreToolUse',
  tool_name: 'Bash',
  tool_input: { command: gate },
  cwd: worktree,
});

function refusedBySafetyNet(gate: string, askedFor: AskedFor): RefusedGate[] {
  let reason: string | null;
  try {
    reason = reasonIn(answerOfSafetyNet(gate, askedFor));
  } catch (err) {
    throw new Error(`CC Safety Net could not check the gate ${gate}: ${firstLine(err)}`, { cause: err });
  }
  return reason === null ? [] : [{ gate, guard: 'CC Safety Net', reason }];
}

function answerOfSafetyNet(gate: string, askedFor: AskedFor): string {
  const { home, env, worktree, safetyNetPkg } = askedFor;
  const { command } = safetyNetHook({ dir: statePaths(home).safetyNet, pkgDir: safetyNetPkg });
  return execFileSync('/bin/sh', ['-c', command], {
    input: JSON.stringify(callOf(gate, askedFor)),
    cwd: worktree,
    env,
    encoding: 'utf8',
    timeout: TIMEOUT_MS,
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
}

// Null when it lets the command through, which it does without a word.
function reasonIn(answer: string): string | null {
  if (answer === '') return null;
  const { permissionDecision, permissionDecisionReason } = JSON.parse(answer).hookSpecificOutput;
  if (permissionDecision === 'allow') return null;
  const text = String(permissionDecisionReason);
  const reason = /^Reason: (.+)$/m.exec(text)?.[1] ?? firstLine(text);
  const rule = /^Rule: (.+)$/m.exec(text)?.[1];
  return rule === undefined ? reason : `${reason} (rule ${rule})`;
}

function refusedByOwnGuard(gate: string, askedFor: AskedFor): RefusedGate[] {
  const { home, clone, projectId, kaneoUrl } = askedFor;
  const { safetyNet: safetyNetDir } = statePaths(home);
  const answer = decide(callOf(gate, askedFor), { clone, projectId, kaneoUrl, safetyNetDir, ...guardedFolders(home) });
  return answer.decision === 'allow' ? [] : [{ gate, guard: "temper's own guard", reason: answer.reason }];
}
