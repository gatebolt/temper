import { ROLE_NAMES, type About, type DoneHandoff, type Finding, type Note, type Role } from '../types.ts';
import { fromWatcher, questionOf, type Blocked } from './display.ts';
import { planSession } from './session-plans.ts';
import type { Action, CardFacts, Counters, LoopKey, SessionPlan, Waiting } from './types.ts';
import { COMMENT_AN_ANSWER } from './user-moves.ts';
import { firstStart, firstStartAfterAnswer } from './waiting-sessions.ts';

export type Decider = 'architect' | 'tech-lead';
export type Undecided = { loop: LoopKey; raisedBy: string; fix: SessionPlan; why: string };
export type RaisedToUser = { to: 'user'; blocked: Blocked; fix: Waiting; counters: Counters };
export type RaisedToExpert = { to: 'expert'; comment: Action; counters: Counters };
type Matter = { about: About; why: string; findings: Finding[] };

export function raiseToUser(
  counters: Counters,
  undecided: Undecided,
  { fixers, openResults }: { fixers: readonly Role[]; openResults: readonly string[] },
): RaisedToUser {
  const { fix, why } = undecided;
  const blocked = { ...choiceForUser(undecided, fixers), openResults };
  const questions = questionOf(blocked);
  return {
    to: 'user',
    blocked,
    fix: firstStartAfterAnswer(fix, why, questions),
    counters: { ...counters, lastRaised: raised(undecided, questions) },
  };
}

export function raiseToExpert(
  facts: CardFacts,
  counters: Counters,
  undecided: Undecided,
  { decider, findings }: { decider: Decider; findings: Finding[] },
): RaisedToExpert {
  const { loop, fix, why } = undecided;
  const expert = planDecider(facts, decider, { about: aboutSession(fix), why, findings });
  return {
    to: 'expert',
    comment: askedToDecide(decider, why),
    counters: {
      ...counters,
      lastRaised: raised(undecided, [why]),
      decidedLoops: [...counters.decidedLoops, loop],
      waiting: [...counters.waiting, firstStartAfterAnswer(fix, why, [why]), firstStart(expert)],
    },
  };
}

export function planDecider(facts: CardFacts, to: Decider, { about, why, findings }: Matter): SessionPlan {
  const note: Note = { from: 'watcher', to, about, reason: 'decision-needed', why, findings };
  return planSession(facts, to, () => note, `Someone has to decide, because ${why}.`);
}

export function askedToDecide(decider: Decider, why: string): Action {
  return { kind: 'comment', text: `Watcher asked the ${ROLE_NAMES[decider]} to decide: ${why}` };
}

// The parser takes no other name than these two.
export function deciderOf({ fields }: DoneHandoff): Decider {
  return fields.ask === 'architect' ? 'architect' : 'tech-lead';
}

export function aboutSession({ role, task, round }: SessionPlan): About {
  return { role, task, round };
}

function raised({ loop, raisedBy }: Undecided, questions: readonly string[]): Counters['lastRaised'] {
  return { loop, sessionId: raisedBy, questions };
}

function choiceForUser({ fix, why }: Undecided, fixerRoles: readonly Role[]): Blocked {
  const fixers = fixerRoles.map((role) => `the ${ROLE_NAMES[role]}`).join(' and ');
  return fromWatcher(
    aboutSession(fix),
    [`You need to decide, because ${why}.`],
    [
      `${COMMENT_AN_ANSWER} to tell ${fixers} how to settle it`,
      `move the card to Ready to give ${fixers} one more round`,
    ],
  );
}
