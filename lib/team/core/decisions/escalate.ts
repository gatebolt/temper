import { findingLine, FINDINGS_KEY } from '../findings.ts';
import { listLines } from '../line-parts.ts';
import { blockingIn } from '../roles/field-checks.ts';
import { qaFailures } from '../roles/qa.ts';
import { ROLE_NAMES, type About, type DoneHandoff, type Note } from '../types.ts';
import { blockingRun, isBlocking } from './card-history.ts';
import { fromWatcher, questionOf, type Blocked } from './display.ts';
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

export function escalate(facts: CardFacts, before: Counters, fix: SessionPlan): Escalation {
  const loop = loopOf(facts.handoffs.at(-1));
  if (loop === null || !isFixOf(fix, loop.result) || loop.result.sessionId === before.lastRaised) return NOBODY;
  const counters = { ...before, lastRaised: loop.result.sessionId };
  const isDecided = counters.decidedLoops.includes(loop.key);
  const why = whyDecide(loop, blockingRun(facts.handoffs, loop.judge, loop.result.task, counters.freshFrom), isDecided);
  if (why === null) return NOBODY;
  if (isDecided || isDocsOnly(facts)) {
    const blocked = choiceForUser(fix, loop.result, why);
    return { to: 'user', blocked, fix: firstStartAfterAnswer(fix, why, questionOf(blocked)), counters };
  }
  const expert = planDecider(facts, fix, loop, why);
  return {
    to: 'expert',
    comment: { kind: 'comment', text: `Watcher asked the ${ROLE_NAMES[expert.role]} to decide: ${why}` },
    counters: {
      ...counters,
      decidedLoops: [...counters.decidedLoops, loop.key],
      waiting: [...counters.waiting, firstStartAfterAnswer(fix, why, [why]), firstStart(expert)],
    },
  };
}

export function withoutSettledLoop(counters: Counters, result: DoneHandoff): Counters {
  const loop = loopOf(result);
  if (loop === null || isBlocking(result)) return counters;
  return { ...counters, decidedLoops: counters.decidedLoops.filter((key) => key !== loop.key) };
}

function loopOf(result: DoneHandoff | undefined): Loop | null {
  switch (result?.role) {
    case 'reviewer':
      return { key: `review:${result.task}`, judge: result.role, result };
    case 'tech-writer':
      return { key: 'docs', judge: result.role, result };
    case 'qa':
    case 'check':
      return { key: result.role, judge: result.role, result };
    default:
      return null;
  }
}

function isFixOf({ task, note }: SessionPlan, result: DoneHandoff): boolean {
  return task === result.task && note?.from === result.role;
}

function whyDecide({ judge, result }: Loop, run: readonly DoneHandoff[], isDecided: boolean): string | null {
  const { what, mostInARow } = FAILURES[judge];
  if (run.length === 0) return null;
  if (isDecided) return withFailures(`${what} again after a decision`, result);
  if (hasFindingStillOpen(run)) return 'the same finding is still open after 2 rounds';
  return run.length >= mostInARow ? withFailures(`${what} ${run.length} times in a row`, result) : null;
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
function withFailures(why: string, { role, fields }: DoneHandoff): string {
  if (role !== 'qa') return why;
  const { product, docs } = qaFailures(fields);
  return `${why}: ${[...product, ...docs].join('; ')}`;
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

function choiceForUser(fix: SessionPlan, { findings }: DoneHandoff, why: string): Blocked {
  const fixer = ROLE_NAMES[fix.role];
  return fromWatcher(
    aboutFix(fix),
    [`You need to decide, because ${why}.`, ...listLines(FINDINGS_KEY, blockingIn(findings).map(findingLine))],
    [
      `${COMMENT_AN_ANSWER} to tell the ${fixer} how to settle it`,
      `move the card to Ready to give the ${fixer} one more round`,
    ],
  );
}

function aboutFix({ role, task, round }: SessionPlan): About {
  return { role, task, round };
}
