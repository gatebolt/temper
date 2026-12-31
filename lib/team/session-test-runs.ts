import { existsSync } from 'node:fs';
import { findTranscript } from '../transcripts.ts';
import { itemsOf, readLines } from './core/handoff-lines.ts';
import type { Plan, PlanTask } from './core/plan.ts';
import { readProofItem } from './core/proof.ts';
import { commandsRunFor } from './core/qa-lines.ts';
import { ROLE_SPECS } from './core/role-table.ts';
import { testRunsIn, type KnownTests } from './core/test-runs.ts';
import { withWorktreeAsDot, type SessionTestRuns } from './core/ticket/test-runs.ts';
import type { TaskRef } from './core/types.ts';
import { roleSessionFiles } from './role-command.ts';
import { readSessionLog } from './session-log.ts';
import { reasonOf, redactedAll, type ResultOptions } from './session-result.ts';

type EndedSession = {
  sessionId: string;
  worktree: string;
  from: string;
  at: number;
  gates: readonly string[];
  tasks: readonly PlanTask[];
  report: string | null;
};
type Outcome = Pick<SessionTestRuns, 'runs' | 'problem'>;

const SOME_UNREAD = "Some commands can't be read, so a test run may be missing.";
// The keys that a role gets depend on its card and note, and its examples have all of them. A key that also takes
// locations holds evidence, which is no test.
const PROOF_KEYS = new Set(
  Object.values(ROLE_SPECS)
    .flatMap(({ keys, examples }) => examples.flatMap(({ facts }) => keys(facts)))
    .filter(({ proof, allowsLocations = false }) => proof !== undefined && !allowsLocations)
    .map(({ key }) => key),
);

// It never throws, whatever a role wrote: the card goes on without the list.
export function sessionTestRuns(options: ResultOptions, session: EndedSession): SessionTestRuns {
  const { at, from, sessionId, worktree } = session;
  const redacted = redactedAll({ at, from, sessionId, ...outcomeOf(options, session) }, options);
  const runs = redacted.runs.map((run) => ({ ...run, command: withWorktreeAsDot(run.command, worktree) }));
  return { ...redacted, runs };
}

export function tasksOfRole(plan: Plan | null, task: TaskRef): readonly PlanTask[] {
  const tasks = plan?.tasks ?? [];
  return task === 'card' ? tasks : tasks.filter(({ n }) => n === task);
}

function outcomeOf(options: ResultOptions, session: EndedSession): Outcome {
  try {
    if (ranNoCommand(options, session.sessionId)) return { runs: [], problem: null };
    const { commands } = readSessionLog(homeOf(options), session.sessionId, options.env);
    const { runs, isComplete } = testRunsIn(commands, knownOf(session));
    return { runs, problem: isComplete ? null : SOME_UNREAD };
  } catch (err) {
    return { runs: [], problem: `The log of this session can't be read: ${reasonOf(err, options)}.` };
  }
}

const homeOf = ({ home, env }: ResultOptions): string => env.HOME ?? home;

// The hook writes the snapshots file before each command.
function ranNoCommand(options: ResultOptions, sessionId: string): boolean {
  const hasLog = findTranscript(homeOf(options), sessionId, options.env) !== null;
  return !hasLog && !existsSync(roleSessionFiles(options, sessionId).snapshots);
}

function knownOf({ worktree, gates, tasks, report }: EndedSession): KnownTests {
  return {
    testFiles: tasks.flatMap(({ tests }) => tests),
    proofCommands: tasks.map(({ proof }) => proof).filter((proof) => proof !== null),
    gates,
    reportCommands: report === null ? [] : commandsInReport(report),
    worktree,
  };
}

// Of a refused report too, so nothing in it is taken to be right.
function commandsInReport(report: string): string[] {
  const lines = readLines(report);
  if ('refused' in lines) return [];
  const proof = Object.entries(lines.fields).filter(([key]) => PROOF_KEYS.has(key));
  const ranByQa = itemsOf(lines.fields.criteria).flatMap(commandsRunFor);
  return [...proof.flatMap(([, value]) => itemsOf(value)).map(commandOf), ...ranByQa];
}

function commandOf(item: string): string {
  const read = readProofItem(item);
  return 'refused' in read ? read.item : read.command;
}
