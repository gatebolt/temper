import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { redact } from '../events.ts';
import { withJsonForms } from '../transcripts.ts';
import { firstLine, unredactedFailureText } from '../watch/text.ts';
import type { Options } from '../watch/types.ts';
import { committedFile } from './card-branch.ts';
import type { RoleOrder } from './card-types.ts';
import { changesDuringRun } from './changes-during-run.ts';
import { handoffPathFor, sourceCopiesDir } from './core/card-files.ts';
import type { CommitRange } from './core/decisions/history.ts';
import { failedGates, isRunOf, proofProblem } from './core/check-proof.ts';
import type { Changes, Evidence, Run } from './core/evidence.ts';
import { readHandoff } from './core/handoff.ts';
import { NothingLogged, type LoggedCommand, type SessionLog } from './core/logged-commands.ts';
import { mayHaveOldTests } from './core/note.ts';
import { screenshotsOf } from './core/roles/qa.ts';
import { repoFileOf, sourceProblem, sourcesIn } from './core/sources.ts';
import type {
  CommandProof,
  DoneHandoff,
  Handoff,
  HandoffFacts,
  Invocation,
  Refusal,
  SessionResult,
  StuckHandoff,
  UnacceptedReport,
} from './core/types.ts';
import {
  changedByCardAndBase,
  changesOfRole,
  baseChangesNotTaken,
  ownChanges,
  type BaseInBranch,
} from './own-changes.ts';
import { roleSessionFiles } from './role-command.ts';
import type { SessionEnded } from './role-session.ts';
import { screenshotsThatDoNotCount } from './screenshots-on-disk.ts';
import { readSessionLog } from './session-log.ts';
import { changesBetween, readSnapshots, type FileChange, type Snapshot } from './worktree-snapshots.ts';

type ReviewedWork = CommitRange & { base: BaseInBranch };

export type RoundFacts = {
  // The worktree held exactly this commit when the round started, apart from .scratch/ and ignored files.
  startCommit: string;
  base: BaseInBranch;
  byOthers: readonly CommitRange[]; // while the round was paused, oldest first
  reviewed: ReviewedWork | null;
  earlierSessionIds: readonly string[]; // oldest first
  criteria: string[];
  designFiles: string[] | null;
  testFiles: readonly string[];
  mustChangeDocs: boolean;
  isAfterCodeFinding: boolean;
};

export type ResultOptions = Pick<Options, 'paths' | 'home' | 'env' | 'secrets'>;
type Session = { options: ResultOptions; invocation: Invocation; worktree: string; round: RoundFacts };
type FilesOfRound = Pick<HandoffFacts, 'changedFiles' | 'committedFiles' | 'changedByCardAndBase'>;
type ProvenHandoff = DoneHandoff | StuckHandoff;
type ProofOfTry = Pick<Evidence, 'runs' | 'skills' | 'whyRunsWereLost' | 'whySkillsWereLost'>;

export function readSessionResult(
  options: ResultOptions,
  order: RoleOrder,
  ended: SessionEnded,
  round: RoundFacts,
): SessionResult {
  const badEnd = resultOfBadEnd(ended);
  if (badEnd !== null) return badEnd;
  try {
    const worktree = realpathSync(order.worktree);
    const result = resultOf({ options, invocation: order.invocation, worktree, round });
    return result.kind === 'refused' ? { ...result, refused: redacted(result.refused, options) } : result;
  } catch (err) {
    return brokenTool(err, options);
  }
}

export function isUnaccepted(result: SessionResult): result is UnacceptedReport {
  return result.kind === 'refused' || result.kind === 'no-handoff';
}

export function whyTryAgain(report: UnacceptedReport): string {
  return report.kind === 'refused' ? report.refused : 'it ended without writing a report';
}

export function brokenTool(err: unknown, options: ResultOptions): SessionResult {
  return { kind: 'broken-tool', reason: reasonOf(err, options) };
}

export function redacted(text: string, { secrets }: ResultOptions): string {
  return redact(text, withJsonForms(secrets()));
}

export function redactedAll<T extends object>(quoted: T, options: ResultOptions): T {
  return JSON.parse(
    JSON.stringify(quoted, (_key, value: unknown) => (typeof value === 'string' ? redacted(value, options) : value)),
  );
}

// Redacted first: the first line of a secret with several lines is no longer that secret.
export function reasonOf(err: unknown, options: ResultOptions): string {
  return firstLine(redacted(unredactedFailureText(err), options));
}

// git can print warnings before the line that says why it failed.
function gitErrorIn(text: string): string {
  return /^(?:error|fatal): .+$/m.exec(text)?.[0] ?? firstLine(text);
}

// Null when it ended well.
export function resultOfBadEnd({ stoppedByWatcher, cause }: SessionEnded): SessionResult | null {
  if (stoppedByWatcher) return { kind: 'died', isCrash: false };
  if (cause === null) return null;
  if (cause.kind === 'crash' || cause.kind === 'setup') return { kind: 'died', isCrash: cause.kind === 'crash' };
  return { kind: 'unavailable', why: cause };
}

function resultOf(session: Session): SessionResult {
  const log = readLog(session, session.invocation.sessionId);
  const handoff = readCommittedHandoff(session);
  if (handoff === null) return { kind: 'no-handoff' };
  if ('refused' in handoff) return { kind: 'refused', ...handoff };
  if (handoff.kind === 'question') return { kind: 'accepted', handoff, failedGates: [] };
  const refused = handoff.kind === 'done' ? problemWithSources(handoff, session) : null;
  if (refused !== null) return { kind: 'refused', refused };
  const evidence = evidenceFor(handoff, log, session);
  const problem = proofProblem(handoff, evidence);
  if (problem === null) {
    return { kind: 'accepted', handoff, failedGates: handoff.kind === 'done' ? failedGates(handoff, evidence) : [] };
  }
  if ('brokenTool' in problem) throw new Error(problem.brokenTool);
  return { kind: 'refused', ...problem };
}

function readLog({ options: { home, env } }: Session, sessionId: string): SessionLog {
  return readSessionLog(env.HOME ?? home, sessionId, env);
}

function snapshotsFile({ options }: Session, sessionId: string): string {
  return roleSessionFiles(options, sessionId).snapshots;
}

function readCommittedHandoff(session: Session): Handoff | Refusal | null {
  const { invocation, worktree, round } = session;
  const file = handoffPathFor(invocation);
  const text = committedFile(worktree, 'HEAD', file);
  if (text !== null) return readHandoff(file, text, { ...invocation, ...round, ...filesOf(session) });
  if (!existsSync(path.join(worktree, file))) return null;
  return { refused: `the handoff at ${file} is not committed: commit it with git add -f` };
}

function filesOf({ worktree, round }: Session): FilesOfRound {
  const { startCommit, base, byOthers, reviewed } = round;
  const committedFiles = namesOf(ownChanges(worktree, { from: startCommit, to: 'HEAD' }, base, byOthers));
  return {
    changedFiles: reviewed === null ? committedFiles : filesToReview(worktree, reviewed),
    committedFiles,
    // Only a merge made in this round leaves files to solve.
    changedByCardAndBase: base.now === base.atStart ? [] : changedByCardAndBase(worktree, startCommit, base),
  };
}

function filesToReview(worktree: string, { base, ...range }: ReviewedWork): string[] {
  return [...namesOf(ownChanges(worktree, range, base)), ...baseChangesNotTaken(worktree, range.to, base)];
}

function problemWithSources(handoff: DoneHandoff, { invocation, worktree, round }: Session): string | null {
  const folder = sourceCopiesDir(invocation.slug);
  for (const source of sourcesIn(handoff)) {
    const file = repoFileOf(source);
    const copy = source.copy.startsWith(folder) ? committedFile(worktree, 'HEAD', source.copy) : null;
    const original = file === null ? null : committedFile(worktree, round.startCommit, file);
    const problem = sourceProblem(source, { copy, original }, folder);
    if (problem !== null) return problem;
  }
  return null;
}

function evidenceFor(handoff: ProvenHandoff, log: SessionLog, session: Session): Evidence {
  const { options, invocation, worktree, round } = session;
  const ownRuns = runsIn(log, invocation.sessionId, handoff, session);
  const screenshots = handoff.kind === 'done' ? screenshotsOf(handoff) : [];
  const earlierTries = round.earlierSessionIds.map((id) => readEarlierTry(id, handoff, session));
  return {
    runs: [...earlierTries.flatMap(({ runs }) => runs), ...ownRuns],
    skills: [...earlierTries.flatMap(({ skills }) => skills), ...log.skills],
    ...screenshotsThatDoNotCount(worktree, round.startCommit, screenshots),
    testFiles: round.testFiles,
    testFilesAtStart: round.testFiles.filter((file) => committedFile(worktree, round.startCommit, file) !== null),
    cardType: invocation.cardType,
    mayHaveOldTests: mayHaveOldTests(invocation),
    worktree,
    whyRunsWereLost: firstReason(earlierTries.map(({ whyRunsWereLost }) => whyRunsWereLost)),
    whySkillsWereLost: firstReason(earlierTries.map(({ whySkillsWereLost }) => whySkillsWereLost)),
    withoutSecrets: (text) => redacted(text, options),
  };
}

function readEarlierTry(sessionId: string, handoff: ProvenHandoff, session: Session): ProofOfTry {
  const nothing: ProofOfTry = { runs: [], skills: [], whyRunsWereLost: null, whySkillsWereLost: null };
  const whyLost = (err: unknown) =>
    `earlier session ${sessionId} may hold the proof, but ${reasonOf(err, session.options)}`;
  let log: SessionLog;
  try {
    log = readLog(session, sessionId);
  } catch (err) {
    const why = whyLost(err);
    // The hook writes its file before each shell command and file edit, so with no file and no log the session ran no command.
    // It may still have loaded a skill.
    const ranNoCommand = err instanceof NothingLogged && !existsSync(snapshotsFile(session, sessionId));
    return { ...nothing, whyRunsWereLost: ranNoCommand ? null : why, whySkillsWereLost: why };
  }
  const { skills } = log;
  try {
    return { ...nothing, skills, runs: runsIn(log, sessionId, handoff, session) };
  } catch (err) {
    return { ...nothing, skills, whyRunsWereLost: whyLost(err) };
  }
}

function firstReason(reasons: readonly (string | null)[]): string | null {
  return reasons.find((reason) => reason !== null) ?? null;
}

function runsIn(log: SessionLog, sessionId: string, handoff: ProvenHandoff, session: Session): Run[] {
  const proof = handoff.kind === 'done' ? handoff.proof : [];
  const snapshots = proof.length > 0 ? readSnapshots(snapshotsFile(session, sessionId)) : new Map<string, Snapshot>();
  return log.commands.map((logged) => runOf(logged, snapshots, proof, session));
}

function runOf(
  { toolUseId, command, exit, backgroundEndedAt }: LoggedCommand,
  snapshots: ReadonlyMap<string, Snapshot>,
  proof: readonly CommandProof[],
  session: Session,
): Run {
  const snapshot = snapshots.get(toolUseId);
  if (snapshot === undefined) {
    return { command, exit, folder: null, duringRun: null, problem: 'the snapshot hook failed or did not run' };
  }
  const { folder } = snapshot;
  const { worktree } = session;
  const isListed = isRunOf(proof, { command, folder }, worktree);
  const duringRun =
    isListed && backgroundEndedAt !== null
      ? changesDuringRun(worktree, { toolUseId, endedAt: backgroundEndedAt }, snapshots)
      : null;
  const run = { command, exit, folder, duringRun };
  if ('problem' in snapshot) return { ...run, problem: gitErrorIn(redacted(snapshot.problem, session.options)) };
  return isListed
    ? { ...run, changes: changesAround(snapshot.tree, session) }
    : { ...run, problem: 'the handoff does not list it' };
}

function changesAround(tree: string, { invocation, worktree, round }: Session): Changes {
  const { startCommit, base, byOthers } = round;
  // Sent to solve a conflict, a role is told that what it solves counts as changed code.
  const changesSince = invocation.note?.reason === 'conflict' ? ownChanges : changesOfRole;
  const sinceStart = changesSince(worktree, { from: startCommit, to: tree }, base, byOthers);
  const untilCommit = changesBetween(worktree, tree, 'HEAD');
  const added = namesOf(sinceStart.filter(({ status }) => status === 'A'));
  const gone = namesOf(untilCommit.filter(({ status }) => status === 'D'));
  const leftUncommitted = gone.filter((file) => added.includes(file));
  return {
    changedBeforeRun: namesOf(sinceStart),
    differsInCommit: namesOf(untilCommit).filter((file) => !leftUncommitted.includes(file)),
    leftUncommitted,
  };
}

function namesOf(changes: readonly FileChange[]): string[] {
  return changes.map(({ file }) => file);
}
