import { firstLine } from '../watch/text.ts';
import type { Options } from '../watch/types.ts';
import {
  changedFiles,
  changedInRound,
  changedInRoundNotOnlyByOthers,
  committedHandoff,
  roundSince,
  type Round,
} from './card-branch.ts';
import { handoffPath } from './core/card-files.ts';
import { proofProblem } from './core/check-proof.ts';
import type { ProofProblem, Run } from './core/claimed-runs.ts';
import { readHandoff } from './core/handoff.ts';
import type { SessionLog } from './core/logged-commands.ts';
import type { DoneHandoff, Handoff, HandoffFacts, Refusal, StuckHandoff } from './core/types.ts';
import { sessionFiles, type RoleOrder } from './role-command.ts';
import { readSessionLog } from './session-log.ts';
import { compareTrees, readSnapshots } from './worktree-snapshots.ts';

export type SessionResult =
  | { kind: 'accepted'; handoff: Handoff }
  | { kind: 'no-handoff' }
  | { kind: 'refused'; refused: string }
  | { kind: 'broken-tool'; reason: string };
export type CardKnowledge = Pick<HandoffFacts, 'criteria' | 'designFiles'> & {
  testFiles: readonly string[];
  earlierSessionIdsOldestFirst: readonly string[];
};

type StateOptions = Pick<Options, 'paths' | 'home' | 'env'>;
type SessionRecord = { log: SessionLog; snapshots: Map<string, string> };
type Unreadable = { unreadable: string };

export function readSessionResult(options: StateOptions, order: RoleOrder, card: CardKnowledge): SessionResult {
  try {
    return resultOf(options, order, card);
  } catch (err) {
    return { kind: 'broken-tool', reason: `temper could not judge this session: ${firstLine(err)}` };
  }
}

function resultOf(options: StateOptions, order: RoleOrder, card: CardKnowledge): SessionResult {
  const record = readRecord(options, order.invocation.sessionId);
  if ('unreadable' in record) return { kind: 'broken-tool', reason: record.unreadable };
  const handoff = readCommittedHandoff(order, card);
  if (handoff === null) return { kind: 'no-handoff' };
  if ('refused' in handoff) return { kind: 'refused', refused: handoff.refused };
  if (handoff.kind === 'question') return { kind: 'accepted', handoff };
  const problem = problemWithProof(handoff, { options, order, card, record });
  if (problem === null) return { kind: 'accepted', handoff };
  if ('brokenTool' in problem) return { kind: 'broken-tool', reason: problem.brokenTool };
  return { kind: 'refused', refused: problem.refused };
}

function readRecord({ paths, home, env }: StateOptions, sessionId: string): SessionRecord | Unreadable {
  const log = readSessionLog(env.HOME ?? home, sessionId, env);
  if ('unreadable' in log) return log;
  // The snapshots file is made by the first command's hook.
  if (log.commands.length === 0) return { log, snapshots: new Map() };
  const snapshots = readSnapshots(sessionFiles({ paths }, sessionId).snapshots);
  if ('unreadable' in snapshots) {
    return { unreadable: `the session's snapshots couldn't be read: ${snapshots.unreadable}` };
  }
  return { log, snapshots };
}

function readCommittedHandoff(order: RoleOrder, card: CardKnowledge): Handoff | Refusal | null {
  const file = handoffPath(order.invocation);
  const committed = committedHandoff(order.worktree, file);
  if (committed === null || 'refused' in committed) return committed;
  return readHandoff(file, committed.text, factsFor(order, card));
}

function factsFor(order: RoleOrder, card: CardKnowledge): HandoffFacts {
  const { cardType, note, reviewRange, gates } = order.invocation;
  return {
    cardType,
    note,
    reviewRange,
    gates,
    criteria: card.criteria,
    designFiles: card.designFiles,
    changedFiles: filesToJudge(order, card),
  };
}

const roundOf = ({ invocation, worktree, startCommit }: RoleOrder): Round =>
  roundSince(worktree, startCommit, invocation.base);

function filesToJudge(order: RoleOrder, { earlierSessionIdsOldestFirst }: CardKnowledge): string[] {
  const { role, reviewRange, sessionId } = order.invocation;
  if (role === 'reviewer') return changedFiles(order.worktree, reviewRange);
  const round = roundOf(order);
  // An Investigator can work beside another role, in the same worktree.
  return role === 'investigator'
    ? changedInRoundNotOnlyByOthers(round, [sessionId, ...earlierSessionIdsOldestFirst])
    : changedInRound(round);
}

function problemWithProof(
  handoff: DoneHandoff | StuckHandoff,
  session: { options: StateOptions; order: RoleOrder; card: CardKnowledge; record: SessionRecord },
): ProofProblem | null {
  const { options, order, card, record } = session;
  const earlier = readEarlierRecords(options, card.earlierSessionIdsOldestFirst);
  const hasProof = handoff.kind === 'stuck' || handoff.proof.length > 0;
  const problem = proofProblem(handoff, {
    runs: hasProof ? runsIn([...earlier.records, record], order) : [],
    skills: record.log.skills,
    testFiles: card.testFiles,
    cardType: order.invocation.cardType,
  });
  if (problem === null || 'brokenTool' in problem || earlier.lost.length === 0) return problem;
  return { brokenTool: `${earlier.lost.join('; ')}. Without it: ${problem.refused}` };
}

function readEarlierRecords(
  options: StateOptions,
  sessionIds: readonly string[],
): { records: SessionRecord[]; lost: string[] } {
  const records: SessionRecord[] = [];
  const lost: string[] = [];
  for (const id of sessionIds) {
    const record = readRecord(options, id);
    if ('unreadable' in record) lost.push(`earlier session ${id} may hold the proof, but ${record.unreadable}`);
    else records.push(record);
  }
  return { records, lost };
}

function changesAround(tree: string, round: Round): Run['changes'] {
  const { worktree, startCommit } = round;
  const sinceStart = compareTrees(worktree, startCommit, tree);
  const untilCommit = compareTrees(worktree, tree, 'HEAD');
  return {
    before: changedInRound(round, tree),
    after: untilCommit.all,
    uncommitted: untilCommit.deleted.filter((file) => sinceStart.added.includes(file)),
  };
}

function runsIn(records: readonly SessionRecord[], order: RoleOrder): Run[] {
  const round = roundOf(order);
  const trees = new Set(records.flatMap(({ snapshots }) => [...snapshots.values()]));
  const changesByTree = new Map([...trees].map((tree) => [tree, changesAround(tree, round)]));
  return records.flatMap(({ log, snapshots }) =>
    log.commands.map(({ toolUseId, command, exit }) => ({
      command,
      exit,
      changes: changesByTree.get(snapshots.get(toolUseId) ?? '') ?? null,
    })),
  );
}
