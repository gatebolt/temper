import { randomUUID } from 'node:crypto';
import type { CardWorktree } from './card-worktree.ts';
import { designPath, handoffPathFor, notePathFor, planPath } from './core/card-files.ts';
import { ONLY_ROUND, type RoleStep } from './core/decisions/next-step.ts';
import { readDesign } from './core/design.ts';
import { secondTryInWords, workerInWords } from './core/parties.ts';
import { readPlan, type PlanTask } from './core/plan.ts';
import type {
  CardType,
  DoneHandoff,
  FailedTry,
  Invocation,
  NoteFile,
  Refusal,
  RetryNote,
  ReviewInput,
  SessionResult,
  TaskRef,
} from './core/types.ts';
import type { RoleOrder } from './role-command.ts';
import type { SessionEnded } from './role-session.ts';
import {
  brokenTool,
  endedWell,
  readSessionResult,
  redacted,
  type ResultOptions,
  type RoundFacts,
} from './session-result.ts';

export type CardOnTeam = {
  ticket: string;
  slug: string;
  base: string;
  criteria: string[];
  gates: string[];
  designFiles: string[] | null;
};
export type Round = {
  step: RoleStep;
  order: RoleOrder;
  startCommit: string;
  filesAtStart: ReadonlySet<string>;
  failedTries: readonly FailedTry[]; // oldest first
};
type PlanningRead = { designFiles?: string[]; plan?: PlanTask[] };
export type RoundResult = { result: SessionResult } & PlanningRead;

const CARD_TYPE: CardType = 'story';

export function orderRound(card: CardOnTeam, step: RoleStep, worktree: CardWorktree): Round {
  const invocation = invocationFor(card, step);
  worktree.commitNote(invocation);
  return {
    step,
    order: { invocation, model: step.model, worktree: worktree.path },
    startCommit: worktree.head(),
    filesAtStart: worktree.files(),
    failedTries: [],
  };
}

// `why` is committed as it is, so it must be redacted already.
export function secondTry(round: Round, why: string, worktree: CardWorktree): Round {
  const { order, failedTries } = round;
  const invocation = invocationToTryAgain(order.invocation, why);
  worktree.commitNote(invocation);
  return {
    ...round,
    order: { ...order, invocation },
    failedTries: [...failedTries, { sessionId: order.invocation.sessionId, why }],
  };
}

export function workerOf({ step, failedTries }: Pick<Round, 'step' | 'failedTries'>): string {
  return failedTries.length === 0 ? workerInWords(step) : secondTryInWords(step);
}

export function resultOfRound(
  options: ResultOptions,
  card: CardOnTeam,
  round: Round,
  ended: SessionEnded,
  plan: readonly PlanTask[] | null,
  worktree: CardWorktree,
): RoundResult {
  if (!endedWell(ended)) return { result: { kind: 'died' } };
  try {
    worktree.refuseUnsafe();
    const result = readSessionResult(options, round.order, ended, factsOf(card, round, plan));
    if (result.kind !== 'accepted' || result.handoff.kind !== 'done') return { result };
    const planning = readPlanning(card, round, result.handoff, worktree);
    if ('refused' in planning) return { result: { kind: 'refused', refused: redacted(planning.refused, options) } };
    return { result, ...planning };
  } catch (err) {
    return { result: brokenTool(err, options) };
  }
}

function invocationFor({ ticket, slug, base, gates }: CardOnTeam, step: RoleStep): Invocation {
  const { role, task, note } = step;
  const sessionId = randomUUID();
  const notePath = notePathFor({ slug, task, role, round: ONLY_ROUND, sessionId });
  const noteFile: NoteFile =
    note === null ? { note, retryNotes: [], notePath: null } : { note, retryNotes: [], notePath };
  return {
    ...reviewInputFor(step, slug),
    ...noteFile,
    ticket,
    slug,
    base,
    gates,
    cardType: CARD_TYPE,
    task,
    round: ONLY_ROUND,
    sessionId,
  };
}

function invocationToTryAgain(failed: Invocation, why: string): Invocation {
  const { slug, role, task, round, retryNotes } = failed;
  const sessionId = randomUUID();
  const retryNote: RetryNote = { reason: 'handoff-refused', to: role, about: { role, task, round }, why };
  return {
    ...failed,
    sessionId,
    retryNotes: [...retryNotes, retryNote],
    notePath: notePathFor({ slug, task, role, round, sessionId }),
  };
}

function reviewInputFor({ role, reviewed }: RoleStep, slug: string): ReviewInput {
  if (role !== 'reviewer') return { role, reviewRange: null, engineerHandoff: null };
  if (reviewed === null) throw new Error('the Reviewer has no round to review');
  const { handoff, startCommit, endCommit } = reviewed;
  return {
    role,
    reviewRange: `${startCommit}..${endCommit}`,
    engineerHandoff: handoffPathFor({ slug, ...handoff }),
  };
}

function factsOf(
  card: CardOnTeam,
  { step, startCommit, failedTries }: Round,
  plan: readonly PlanTask[] | null,
): RoundFacts {
  return {
    startCommit,
    earlierSessionIds: failedTries.map(({ sessionId }) => sessionId),
    criteria: card.criteria,
    designFiles: card.designFiles,
    testFiles: step.role === 'engineer' ? testFilesOf(step.task, plan) : [],
  };
}

function testFilesOf(task: TaskRef, plan: readonly PlanTask[] | null): string[] {
  const planned = plan?.find(({ n }) => n === task);
  if (planned === undefined) throw new Error(`the Engineer built task ${task}, which is not in the plan`);
  return planned.tests;
}

function readPlanning(
  { slug, criteria, designFiles }: CardOnTeam,
  { filesAtStart }: Round,
  { role, fields }: DoneHandoff,
  worktree: CardWorktree,
): PlanningRead | Refusal {
  if (role === 'architect') {
    const design = readCommitted(worktree, designPath(slug), (text) => readDesign(text, filesAtStart));
    return 'refused' in design ? design : { designFiles: design.map(({ path }) => path) };
  }
  // A Tech lead who finds the card too big proposes a split and writes no plan.
  if (role === 'tech-lead' && fields.plan !== undefined) {
    const against = { cardType: CARD_TYPE, designFiles, criteria };
    const plan = readCommitted(worktree, planPath(slug), (text) => readPlan(text, against));
    return 'refused' in plan ? plan : { plan };
  }
  return {};
}

function readCommitted<T>(worktree: CardWorktree, file: string, parse: (text: string) => T[] | Refusal): T[] | Refusal {
  const text = worktree.read(file);
  const parsed = text === null ? { refused: 'it is not committed: commit it with git add -f' } : parse(text);
  return 'refused' in parsed ? { refused: `${file}: ${parsed.refused}` } : parsed;
}
