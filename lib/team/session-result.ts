import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { redact } from '../events.ts';
import { withJsonForms } from '../transcripts.ts';
import { firstLine } from '../watch/text.ts';
import type { Options } from '../watch/types.ts';
import { committedFile } from './card-branch.ts';
import { handoffPathFor } from './core/card-files.ts';
import { isRunOf, proofProblem, type Changes, type ProofProblem, type Run } from './core/check-proof.ts';
import { readHandoff } from './core/handoff.ts';
import type { SessionLog } from './core/logged-commands.ts';
import type { DoneHandoff, Handoff, Invocation, Refusal, StuckHandoff } from './core/types.ts';
import { roleSessionFiles, type RoleOrder } from './role-command.ts';
import type { SessionEnded } from './role-session.ts';
import { readSessionLog } from './session-log.ts';
import { changesBetween, readSnapshots, type FileChange } from './worktree-snapshots.ts';

export type RoundFacts = {
  startCommit: string;
  earlierSessionIds: readonly string[]; // oldest first
  criteria: string[];
  designFiles: string[] | null;
  testFiles: readonly string[];
};
export type SessionResult =
  | { kind: 'accepted'; handoff: Handoff }
  | { kind: 'refused'; refused: string }
  | { kind: 'no-handoff' }
  | { kind: 'broken-tool'; reason: string }
  | { kind: 'died' };

type ResultOptions = Pick<Options, 'paths' | 'home' | 'env' | 'secrets'>;
type Session = { options: ResultOptions; invocation: Invocation; worktree: string; round: RoundFacts };
type SessionRecord = { log: SessionLog; snapshots: Map<string, string> };
type ProvenHandoff = DoneHandoff | StuckHandoff;

export function readSessionResult(
  options: ResultOptions,
  order: RoleOrder,
  ended: SessionEnded,
  round: RoundFacts,
): SessionResult {
  if (!endedWell(ended)) return { kind: 'died' };
  const redacted = (text: string) => redact(text, withJsonForms(options.secrets()));
  try {
    const worktree = realpathSync(order.worktree);
    const result = resultOf({ options, invocation: order.invocation, worktree, round });
    return result.kind === 'refused' ? { ...result, refused: redacted(result.refused) } : result;
  } catch (err) {
    return { kind: 'broken-tool', reason: redacted(firstLine(err)) };
  }
}

function endedWell({ stoppedByWatcher, exit, reportedError }: SessionEnded): boolean {
  return !stoppedByWatcher && exit.code === 0 && reportedError === false;
}

function resultOf(session: Session): SessionResult {
  const record = readRecord(session, session.invocation.sessionId);
  const handoff = readCommittedHandoff(session);
  if (handoff === null) return { kind: 'no-handoff' };
  if ('refused' in handoff) return { kind: 'refused', ...handoff };
  const problem = handoff.kind === 'question' ? null : problemWithProof(handoff, record, session);
  if (problem === null) return { kind: 'accepted', handoff };
  if ('brokenTool' in problem) throw new Error(problem.brokenTool);
  return { kind: 'refused', ...problem };
}

function readRecord({ options }: Session, sessionId: string): SessionRecord {
  const { home, env } = options;
  return {
    log: readSessionLog(env.HOME ?? home, sessionId, env),
    snapshots: readSnapshots(roleSessionFiles(options, sessionId).snapshots),
  };
}

function readCommittedHandoff(session: Session): Handoff | Refusal | null {
  const { invocation, worktree, round } = session;
  const file = handoffPathFor(invocation);
  const text = committedFile(worktree, 'HEAD', file);
  if (text !== null)
    return readHandoff(file, text, { ...invocation, ...round, changedFiles: filesToAnswerFor(session) });
  if (!existsSync(path.join(worktree, file))) return null;
  return { refused: `the handoff at ${file} is not committed: commit it with git add -f` };
}

function filesToAnswerFor({ invocation, worktree, round }: Session): string[] {
  const [from, to] = invocation.reviewRange?.split('..') ?? [round.startCommit, 'HEAD'];
  return namesOf(changesBetween(worktree, from, to));
}

function problemWithProof(handoff: ProvenHandoff, record: SessionRecord, session: Session): ProofProblem | null {
  const ownRuns = runsIn(record, handoff, session);
  const earlier = readEarlierRuns(handoff, session);
  const problem = proofProblem(handoff, {
    runs: [...earlier.runs, ...ownRuns],
    skills: record.log.skills,
    testFiles: session.round.testFiles,
    cardType: session.invocation.cardType,
    worktree: session.worktree,
  });
  return problem !== null && 'refused' in problem && earlier.lost.length > 0
    ? { brokenTool: earlier.lost[0] }
    : problem;
}

function readEarlierRuns(handoff: ProvenHandoff, session: Session): { runs: Run[]; lost: string[] } {
  const runs: Run[] = [];
  const lost: string[] = [];
  for (const id of session.round.earlierSessionIds) {
    try {
      runs.push(...runsIn(readRecord(session, id), handoff, session));
    } catch (err) {
      lost.push(`earlier session ${id} may hold the proof, but ${firstLine(err)}`);
    }
  }
  return { runs, lost };
}

function runsIn({ log, snapshots }: SessionRecord, handoff: ProvenHandoff, session: Session): Run[] {
  const proof = handoff.kind === 'done' ? handoff.proof : [];
  return log.commands.map(({ toolUseId, ...call }) => {
    const tree = snapshots.get(toolUseId);
    const needsChanges = tree !== undefined && isRunOf(proof, call, session.worktree);
    return { ...call, changes: needsChanges ? changesAround(tree, session) : null };
  });
}

function changesAround(tree: string, { worktree, round }: Session): Changes {
  const sinceStart = changesBetween(worktree, round.startCommit, tree);
  const untilCommit = changesBetween(worktree, tree, 'HEAD');
  const added = namesOf(sinceStart.filter(({ status }) => status === 'A'));
  const gone = namesOf(untilCommit.filter(({ status }) => status === 'D'));
  const leftBehind = gone.filter((file) => added.includes(file));
  return {
    before: namesOf(sinceStart),
    after: namesOf(untilCommit).filter((file) => !leftBehind.includes(file)),
    leftBehind,
  };
}

function namesOf(changes: readonly FileChange[]): string[] {
  return changes.map(({ file }) => file);
}
