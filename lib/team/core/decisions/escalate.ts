import { findingLine, FINDINGS_KEY } from '../findings.ts';
import { listLines } from '../line-parts.ts';
import { blockingIn } from '../roles/field-checks.ts';
import { qaFailures } from '../roles/qa.ts';
import { ROLE_NAMES, type About, type DoneHandoff, type Note, type Role } from '../types.ts';
import { blockingRun } from './card-history.ts';
import { fromWatcher, questionOf, type Blocked } from './display.ts';
import { loopJudgedBy } from './loop-decisions.ts';
import { isDocsOnly } from './pipeline.ts';
import { planSession } from './session-plans.ts';
import type { Action, CardFacts, Counters, LoopKey, SessionPlan, Waiting } from './types.ts';
import { COMMENT_AN_ANSWER } from './user-moves.ts';
import { firstStart, firstStartAfterAnswer } from './waiting-sessions.ts';

type Judge = 'reviewer' | 'tech-writer' | 'qa' | 'check';
type Loop = { key: LoopKey; judge: Judge; result: DoneHandoff };
type Decider = 'architect' | 'tech-lead';
export type Escalation =
  | { to: 'nobody' }
  | { to: 'user'; blocked: Blocked; fix: Waiting; counters: Counters }
  | { to: 'expert'; comment: Action; counters: Counters };

const NOBODY: Escalation = { to: 'nobody' };
const FAILURES: Record<Judge, { what: string; mostInARow: number }> = {
  reviewer: { what: 'the review was blocking', mostInARow: 3 },
  'tech-writer': { what: 'the Tech writer found a problem in the code', mostInARow: 3 },
  qa: { what: 'QA failed', mostInARow: 2 },
  check: { what: 'the Check was blocking', mostInARow: 2 },
};

export function escalate(facts: CardFacts, counters: Counters, fix: SessionPlan): Escalation {
  const loop = loopOf(facts.handoffs.at(-1));
  if (loop === null || !isFixOf(fix, loop.result) || isRaised(counters, loop)) return NOBODY;
  const isDecided = counters.decidedLoops.includes(loop.key);
  const why = whyDecide(loop, blockingRun(facts.handoffs, loop.judge, loop.result.task, counters.freshFrom), isDecided);
  if (why === null) return NOBODY;
  return isDecided || isDocsOnly(facts)
    ? askUser(counters, fix, loop, why)
    : askExpert(facts, counters, fix, loop, why);
}

function askUser(counters: Counters, fix: SessionPlan, loop: Loop, why: string): Escalation {
  const blocked = choiceForUser(fix, loop.result, why);
  const questions = questionOf(blocked);
  return {
    to: 'user',
    blocked,
    fix: firstStartAfterAnswer(fix, why, questions),
    counters: { ...counters, lastRaised: raised(loop, questions) },
  };
}

function askExpert(facts: CardFacts, counters: Counters, fix: SessionPlan, loop: Loop, reason: string): Escalation {
  const why = withQaFailures(reason, loop.result);
  const expert = planDecider(facts, fix, loop, why);
  return {
    to: 'expert',
    comment: { kind: 'comment', text: `Watcher asked the ${ROLE_NAMES[expert.role]} to decide: ${why}` },
    counters: {
      ...counters,
      lastRaised: raised(loop, [why]),
      decidedLoops: [...counters.decidedLoops, loop.key],
      waiting: [...counters.waiting, firstStartAfterAnswer(fix, why, [why]), firstStart(expert)],
    },
  };
}

function raised({ key, result }: Loop, questions: readonly string[]): Counters['lastRaised'] {
  return { loop: key, sessionId: result.sessionId, questions };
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

function planDecider(facts: CardFacts, fix: SessionPlan, { result }: Loop, why: string): SessionPlan {
  const to = deciderOf(result);
  const findings = blockingIn(result.findings);
  const note: Note = { from: 'watcher', to, about: aboutFix(fix), reason: 'decision-needed', why, findings };
  return planSession(facts, to, () => note, `Someone has to decide, because ${why}.`);
}

// Only a Check names who decides, and the parser takes no other name than these two.
function deciderOf({ fields }: DoneHandoff): Decider {
  return fields.ask === 'architect' ? 'architect' : 'tech-lead';
}

function choiceForUser(fix: SessionPlan, result: DoneHandoff, why: string): Blocked {
  const fixers = fixersOf(fix, result)
    .map((role) => `the ${ROLE_NAMES[role]}`)
    .join(' and ');
  const blocked = fromWatcher(
    aboutFix(fix),
    [`You need to decide, because ${why}.`],
    [
      `${COMMENT_AN_ANSWER} to tell ${fixers} how to settle it`,
      `move the card to Ready to give ${fixers} one more round`,
    ],
  );
  return { ...blocked, openResults: openResultLines(result) };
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

function aboutFix({ role, task, round }: SessionPlan): About {
  return { role, task, round };
}
