// What a QA handoff leads to. Pure: no I/O.
// Level 1 runs before landing: a first fail is a card-level fix round. Levels 2 and 3 run on landed
// work, whatever card the handoff is on: a first fail files a Bug card. A second fail escalates: to the
// Tech lead, whose answer QA at that level runs again with, then to the user.
import {
  actOnNext,
  ANSWER,
  ask,
  block,
  escalateFix,
  fieldText,
  nextRound,
  PARK,
  relay,
  RETRY,
  start,
  stay,
} from './decide-steps.ts';
import { ROLE_TIER } from './models.ts';
import { qaFailure } from './qa-levels.ts';
import type { BlockQuestion, CardFacts, Counters, Decision, Handoff } from './types.ts';

// What a Tech lead on a landed QA failure could not settle: its raw error, then its own questions.
const leadTrouble = (h: Handoff): BlockQuestion[] => [
  ...(h.stuck ? [ask(`the tech lead is stuck: ${h.stuck}`, [RETRY, ANSWER], RETRY)] : []),
  ...h.questions.map(relay),
];

type Level = 1 | 2 | 3;

function qaLevel(h: Handoff): Level | null {
  const n = Number(fieldText(h, 'level'));
  return n === 1 || n === 2 || n === 3 ? n : null;
}

const counted = (c: Counters, level: Level): Counters => ({
  ...c,
  qaFailures: { ...c.qaFailures, [level]: c.qaFailures[level] + 1 },
});

function levelOneFailed(facts: CardFacts, counters: Counters, h: Handoff): Decision {
  const out = qaFailure(1, false, counters.qaFailures[1]);
  const c = counted(counters, 1);
  if (out.kind !== 'escalate') return actOnNext(facts, c);
  return escalateFix(facts, c, 'card', `QA level 1 failed again:\n${fieldText(h, 'criteria')}`);
}

function landedFailed(facts: CardFacts, counters: Counters, h: Handoff, level: Level): Decision {
  const out = qaFailure(level, true, counters.qaFailures[level]);
  const criteria = fieldText(h, 'criteria');
  const c = counted(counters, level);
  if (out.kind === 'bug-card')
    return stay(c, {
      kind: 'bug-card',
      blocks: facts.ticket,
      text: `QA level ${level} failed on the landed work:\n${criteria}`,
    });
  const again = `QA level ${level} failed again on the landed work:\n${criteria}`;
  if (c.trail.includes('tech-lead')) return stay(c, block(ask(again, [ANSWER, PARK], ANSWER)));
  // The level goes with the Tech lead, so its answer reruns QA at that level.
  const round = nextRound(facts, 'card', 'tech-lead');
  const reason = `QA level ${level} failed again: the tech lead decides`;
  const lead = start(facts, {
    role: 'tech-lead',
    task: 'card',
    round,
    tier: ROLE_TIER['tech-lead'],
    reason,
    note: again,
    level,
  });
  return stay({ ...c, trail: [...c.trail, 'tech-lead'] }, ...lead);
}

// The Tech lead's end on a landed QA failure: its answer reruns QA at the level that failed; what it can't settle
// goes to the user.
export function leadSettled(facts: CardFacts, counters: Counters, h: Handoff): Decision {
  const level = counters.current?.level;
  if (h.stuck !== null || h.questions.length > 0 || !level) return stay(counters, block(...leadTrouble(h)));
  const answer = fieldText(h, 'answer');
  const s = { role: 'qa' as const, task: 'card' as const, round: nextRound(facts, 'card', 'qa'), tier: ROLE_TIER.qa };
  const reason = `QA level ${level} again with the tech lead's answer`;
  return stay(counters, ...start(facts, { ...s, reason, level, ...(answer ? { note: answer } : {}) }, true));
}

// The decision for a QA handoff, or null when it passed and the caller goes on.
export function qaResult(facts: CardFacts, counters: Counters, h: Handoff): Decision | null {
  const level = qaLevel(h);
  if (level === null)
    return stay(
      counters,
      block(ask(`the QA handoff has no valid level: ${JSON.stringify(fieldText(h, 'level'))}`, [RETRY, ANSWER], RETRY)),
    );
  if (fieldText(h, 'result') !== 'fail') return null;
  return level === 1 ? levelOneFailed(facts, counters, h) : landedFailed(facts, counters, h, level);
}
