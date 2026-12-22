import { findingLine, FINDINGS_KEY } from '../findings.ts';
import { listLines } from '../line-parts.ts';
import { blockingIn } from '../roles/field-checks.ts';
import { qaFailures } from '../roles/qa.ts';
import type { DoneHandoff, Role } from '../types.ts';
import { blockingRun, lastBuildOrJudgement } from './card-history.ts';
import { loopJudgedBy } from './loop-decisions.ts';
import { isDocsOnly } from './pipeline.ts';
import { deciderOf, raiseToExpert, raiseToUser, type RaisedToExpert, type RaisedToUser } from './raise-decision.ts';
import type { CardFacts, Counters, LoopKey, SessionPlan } from './types.ts';

type Judge = 'reviewer' | 'tech-writer' | 'qa' | 'check';
type Loop = { key: LoopKey; judge: Judge; result: DoneHandoff };
export type Escalation = { to: 'nobody' } | RaisedToUser | RaisedToExpert;

const NOBODY: Escalation = { to: 'nobody' };
const FAILURES: Record<Judge, { what: string; mostInARow: number }> = {
  reviewer: { what: 'the review was blocking', mostInARow: 3 },
  'tech-writer': { what: 'the Tech writer found a problem in the code', mostInARow: 3 },
  qa: { what: 'QA failed', mostInARow: 2 },
  check: { what: 'the Check was blocking', mostInARow: 2 },
};

export function escalate(facts: CardFacts, counters: Counters, fix: SessionPlan): Escalation {
  const loop = loopOf(lastBuildOrJudgement(facts.handoffs));
  if (loop === null || !isFixOf(fix, loop.result) || isRaised(counters, loop)) return NOBODY;
  const isDecided = counters.decidedLoops.includes(loop.key);
  const why = whyDecide(loop, blockingRun(facts.handoffs, loop.judge, loop.result.task, counters.freshFrom), isDecided);
  if (why === null) return NOBODY;
  return isDecided || isDocsOnly(facts)
    ? askUser(counters, fix, loop, why)
    : askExpert(facts, counters, fix, loop, why);
}

function askUser(counters: Counters, fix: SessionPlan, { key, result }: Loop, why: string): Escalation {
  const undecided = { loop: key, raisedBy: result.sessionId, fix, why };
  return raiseToUser(counters, undecided, { fixers: fixersOf(fix, result), openResults: openResultLines(result) });
}

function askExpert(
  facts: CardFacts,
  counters: Counters,
  fix: SessionPlan,
  { key, result }: Loop,
  reason: string,
): Escalation {
  const undecided = { loop: key, raisedBy: result.sessionId, fix, why: withQaFailures(reason, result) };
  return raiseToExpert(facts, counters, undecided, {
    decider: deciderOf(result),
    findings: blockingIn(result.findings),
  });
}

function isRaised({ lastRaised }: Counters, { result }: Loop): boolean {
  return lastRaised?.sessionId === result.sessionId;
}

function loopOf(result: DoneHandoff | undefined): Loop | null {
  if (result === undefined || !isJudge(result.role)) return null;
  const key = loopJudgedBy(result.role, result.task);
  return key === null ? null : { key, judge: result.role, result };
}

function isJudge(role: Role): role is Judge {
  return Object.hasOwn(FAILURES, role);
}

function isFixOf({ task, note }: SessionPlan, result: DoneHandoff): boolean {
  return task === result.task && note?.from === result.role;
}

function whyDecide({ judge }: Loop, run: readonly DoneHandoff[], isDecided: boolean): string | null {
  const { what, mostInARow } = FAILURES[judge];
  if (run.length === 0) return null;
  if (isDecided) return `${what} again after a decision`;
  if (hasFindingStillOpen(run)) return 'the same finding is still open after 2 rounds';
  return run.length >= mostInARow ? `${what} ${run.length} times in a row` : null;
}

function hasFindingStillOpen(run: readonly DoneHandoff[]): boolean {
  const [last, before] = run.toReversed();
  if (before === undefined) return false;
  const wasBlocking = blockingIn(before.findings).map(({ id }) => id);
  const isMinorNow = last.findings.filter(({ severity }) => severity === 'minor').map(({ id }) => id);
  return last.previous.some(
    ({ id, status }) => status === 'still' && wasBlocking.includes(id) && !isMinorNow.includes(id),
  );
}

// QA has no findings to list, so the reason names what failed.
function withQaFailures(why: string, result: DoneHandoff): string {
  return result.role === 'qa' ? `${why}: ${qaFailureLines(result).join('; ')}` : why;
}

function qaFailureLines({ fields }: DoneHandoff): string[] {
  const { product, docs } = qaFailures(fields);
  return [...product, ...docs];
}

function fixersOf(fix: SessionPlan, { role, fields }: DoneHandoff): Role[] {
  if (role !== 'qa') return [fix.role];
  const { product, docs } = qaFailures(fields);
  const failuresByFixer: [Role, string[]][] = [
    ['engineer', product],
    ['tech-writer', docs],
  ];
  return failuresByFixer.filter(([, failures]) => failures.length > 0).map(([fixer]) => fixer);
}

function openResultLines(result: DoneHandoff): string[] {
  return result.role === 'qa'
    ? listLines('failures', qaFailureLines(result))
    : listLines(FINDINGS_KEY, blockingIn(result.findings).map(findingLine));
}
