// What a QA handoff leads to. Pure: no I/O.
// Level 1 runs before landing: a first fail is a card-level fix round. Levels 2 and 3 run on landed
// work, whatever card the handoff is on: a first fail files a Bug card. A second fail escalates.
import { actOnNext, ask, block, escalateFix, fieldText, stay } from './decide-steps.ts';
import { qaFailure } from './qa-levels.ts';
import type { CardFacts, Counters, Decision, Handoff } from './types.ts';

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
  return stay(c, block(ask(`QA level ${level} failed again on the landed work:\n${criteria}`)));
}

// The decision for a QA handoff, or null when it passed and the caller goes on.
export function qaResult(facts: CardFacts, counters: Counters, h: Handoff): Decision | null {
  const level = qaLevel(h);
  if (level === null)
    return stay(counters, block(ask(`the QA handoff has no valid level: ${JSON.stringify(fieldText(h, 'level'))}`)));
  if (fieldText(h, 'result') !== 'fail') return null;
  return level === 1 ? levelOneFailed(facts, counters, h) : landedFailed(facts, counters, h, level);
}
