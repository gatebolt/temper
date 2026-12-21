// Where a problem goes next, and the guards that stop loops. Pure: no I/O.
// Path A is a broken tool (AI never fixes tools), B a failing product, C a needed decision.
// Problems only go up, each role sees a question once, and at most 2 hops come before the user.
import type { Counters, Role, TaskRef, TeamSettings } from './types.ts';

export type Trouble = { path: 'A' | 'B' | 'C'; affects?: 'this card' | 'every card'; task: TaskRef; from: Role };
type TroubleTo = 'engineer' | 'tech-lead' | 'user' | 'pause-all';

const MAX_HOPS = 2;
const MAX_FIX_ROUNDS = 3;

function nextHop(trouble: Trouble, trail: Role[]): TroubleTo {
  if (trouble.path === 'A') return trouble.affects === 'every card' ? 'pause-all' : 'user';
  if (trail.length >= MAX_HOPS) return 'user';
  const leadSeen = trail.includes('tech-lead');
  const fromLead = trouble.from === 'tech-lead';
  // The tech lead raising a problem counts as having seen it.
  if (leadSeen || fromLead) return 'user';
  if (trouble.path === 'C') return 'tech-lead';
  // The engineer's one fix round is a new, stepped-up session, even when the engineer raised it.
  return trail.includes('engineer') ? 'tech-lead' : 'engineer';
}

export function afterTrouble(trouble: Trouble, counters: Counters): { to: TroubleTo; counters: Counters } {
  const to = nextHop(trouble, counters.trail);
  const trail = to === 'engineer' || to === 'tech-lead' ? [...counters.trail, to] : [...counters.trail];
  return { to, counters: { ...counters, trail } };
}

// Counts one question; past either cap, or once the Tech lead has seen or asked it, it goes to the user.
export function afterQuestion(
  from: Role,
  task: TaskRef,
  counters: Counters,
  settings: TeamSettings,
): { to: 'tech-lead' | 'user'; counters: Counters } {
  const key = String(task);
  const forTask = (counters.questions.perTask[key] ?? 0) + 1;
  const card = counters.questions.card + 1;
  const questions = { perTask: { ...counters.questions.perTask, [key]: forTask }, card };
  const capped = forTask > settings.questionsPerTask || card > settings.questionsPerCard;
  const leadSeen = from === 'tech-lead' || counters.trail.includes('tech-lead');
  const to = capped || leadSeen ? 'user' : 'tech-lead';
  return { to, counters: { ...counters, questions } };
}

// The user's answer starts every loop fresh: caps, the trail, fix rounds, failures, retries and
// investigations. What is running and the handled reviews stay.
export function resetOnAnswer(counters: Counters): Counters {
  return {
    ...counters,
    trail: [],
    questions: { perTask: {}, card: 0 },
    fixHistory: {},
    retries: 0,
    checkFailures: 0,
    qaFailures: { '1': 0, '2': 0, '3': 0 },
    investigations: 0,
  };
}

// Escalates on a finding seen in 2 rounds, or when round 3 still has findings.
export function fixRoundExit(history: { round: number; findingIds: string[] }[]): 'continue' | 'escalate' {
  const lastHasFindings = (history.at(-1)?.findingIds.length ?? 0) > 0;
  if (history.length >= MAX_FIX_ROUNDS && lastHasFindings) return 'escalate';
  const roundsSeen = new Map<string, number>();
  for (const { findingIds } of history) {
    for (const id of new Set(findingIds)) roundsSeen.set(id, (roundsSeen.get(id) ?? 0) + 1);
  }
  return [...roundsSeen.values()].some((n) => n >= 2) ? 'escalate' : 'continue';
}

// A quiet session is looked at again while at most maxLooks looks in a row say it is still working; the next is stuck.
export function quietVerdict(looks: ('working' | 'stuck')[], maxLooks: number): 'look-again' | 'stuck' {
  if (looks.at(-1) === 'stuck') return 'stuck';
  const lastStuck = looks.lastIndexOf('stuck');
  const working = looks.length - 1 - lastStuck;
  return working > maxLooks ? 'stuck' : 'look-again';
}

export function afterDeath(retries: number): 'retry' | 'user' {
  return retries === 0 ? 'retry' : 'user';
}
