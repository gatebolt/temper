// The actions decide builds from a pipeline step or an escalation. Pure: no I/O.
// Every start goes through `start`, so the per-card cost limit is checked before any session runs.
import { dollars, roleLabel } from './display.ts';
import { afterTrouble, type Trouble } from './escalate.ts';
import { engineerTier, ROLE_TIER } from './models.ts';
import { nextStep, type Step } from './pipeline.ts';
import type {
  Action,
  BlockQuestion,
  CardFacts,
  Counters,
  Decision,
  Handoff,
  PlanTask,
  Role,
  TaskRef,
} from './types.ts';

type Start = Extract<Action, { kind: 'start' }>;

// Card-level fix rounds run as a standard task, stepped up per round (as in the pipeline).
const CARD_TASK: PlanTask = { n: 0, name: 'card', tier: 'standard', reason: 'card-level fix', files: [] };
// The tech lead gets two tries at a usable plan; a third goes to the user.
const MAX_LEAD_ROUND = 3;

export const WAIT: Action = { kind: 'wait' };

export const ask = (text: string, options = ['answer on the card'], recommendation = ''): BlockQuestion => ({
  text,
  options,
  recommendation,
});

export const block = (...questions: BlockQuestion[]): Action => ({ kind: 'block', questions });

export const stay = (counters: Counters, ...actions: Action[]): Decision => ({ actions, counters });

export function fieldText(h: Handoff, key: string): string {
  const v = h.fields[key];
  return Array.isArray(v) ? v.join('\n') : (v ?? '');
}

export function fieldList(h: Handoff, key: string): string[] {
  const v = h.fields[key];
  if (Array.isArray(v)) return v;
  return v ? [v] : [];
}

const finished = (h: Handoff) => h.stuck === null && h.questions.length === 0;

export function planTask(facts: CardFacts, task: TaskRef): PlanTask {
  if (task === 'card' || !Array.isArray(facts.plan)) return CARD_TASK;
  return facts.plan.find((t) => t.n === task) ?? CARD_TASK;
}

// One past the highest round any session of this role reached on the task, finished or not.
export const nextRound = (facts: CardFacts, task: TaskRef, role: Role) =>
  Math.max(0, ...facts.handoffs.filter((h) => h.task === task && h.role === role).map((h) => h.round)) + 1;

// The label with this prefix becomes `name`: stale ones go, and it is added only when missing.
export function relabel(labels: string[], prefix: string, name: string): Action[] {
  const stale: Action[] = labels
    .filter((l) => l.startsWith(prefix) && l !== name)
    .map((l) => ({ kind: 'unlabel', name: l }));
  return labels.includes(name) ? stale : [...stale, { kind: 'label', name }];
}

export function start(facts: CardFacts, s: Omit<Start, 'kind'>, mergeBase = false): Action[] {
  const limit = facts.costLimitUsd;
  if (limit !== null && facts.costUsd >= limit) {
    const text = `cost limit reached: ${dollars(facts.costUsd)} of ${dollars(limit)} spent on ${facts.ticket}`;
    return [block(ask(text, ['raise the limit, then answer to continue', 'move the card to Backlog'], ''))];
  }
  const go: Action = { kind: 'start', ...s };
  const base: Action[] = mergeBase ? [{ kind: 'merge-base' }] : [];
  return [...base, go, ...relabel(facts.labels, 'role:', roleLabel(s.role))];
}

export const leadAgain = (facts: CardFacts, note: string, reason: string) =>
  start(facts, {
    role: 'tech-lead',
    task: 'card',
    round: nextRound(facts, 'card', 'tech-lead'),
    tier: ROLE_TIER['tech-lead'],
    reason,
    note,
  });

function spikeQuestion(facts: CardFacts): Action {
  const tl = facts.handoffs
    .filter((h) => finished(h) && h.task === 'card' && h.role === 'tech-lead')
    .reduce<Handoff | undefined>((a, h) => (a && a.round > h.round ? a : h), undefined);
  const options = tl ? fieldList(tl, 'options') : [];
  const recommendation = tl ? fieldText(tl, 'recommendation') : '';
  return block(ask(`the ${facts.ticket} spike's research is done: pick an option`, options, recommendation));
}

export function fromStep(facts: CardFacts, step: Step, note?: string): Action[] {
  switch (step.kind) {
    case 'run': {
      if (step.role === 'tech-lead' && step.round >= MAX_LEAD_ROUND)
        return [block(ask(`the plan still isn't usable after 2 tries: ${step.reason}`))];
      const { role, task, round, tier, reason, level } = step;
      const extra = { ...(note ? { note } : {}), ...(level ? { level } : {}) };
      return start(facts, { role, task, round, tier, reason, ...extra }, step.mergeBase);
    }
    case 'ops':
      return [{ kind: 'ready-to-land' }];
    case 'spike-answer':
      return [spikeQuestion(facts)];
    case 'size-question': {
      const text = `the card is ${step.points} points: split it or confirm`;
      return [block(ask(text, ['split it into cards of 5 points or less', 'confirm the size'], 'split it'))];
    }
    case 'done':
      return [WAIT];
  }
}

export const actOnNext = (facts: CardFacts, counters: Counters, note?: string): Decision =>
  stay(counters, ...fromStep(facts, nextStep(facts, counters), note));

// Where a problem goes: an engineer fix round stepped up, the tech lead, the user, or a pause.
export function routeTrouble(
  facts: CardFacts,
  counters: Counters,
  trouble: Trouble,
  note: string,
  options?: string[],
): Decision {
  const { to, counters: c } = afterTrouble(trouble, counters);
  const why = `path ${trouble.path}`;
  if (to === 'engineer') {
    const round = nextRound(facts, trouble.task, 'engineer');
    const tier = engineerTier(planTask(facts, trouble.task), round);
    const reason = `${why}: one fix round, stepped up to ${tier}`;
    return stay(c, ...start(facts, { role: 'engineer', task: trouble.task, round, tier, reason, note }));
  }
  if (to === 'tech-lead') return stay(c, ...leadAgain(facts, note, `${why}: the tech lead decides`));
  if (to === 'pause-all') return stay(c, { kind: 'pause' });
  return stay(c, block(ask(note, options?.length ? options : undefined)));
}

// A fix loop that won't converge goes up like path B from the engineer, whose fix rounds are spent.
export function escalateFix(facts: CardFacts, counters: Counters, task: TaskRef, note: string): Decision {
  const trail: Role[] = counters.trail.includes('engineer') ? counters.trail : [...counters.trail, 'engineer'];
  return routeTrouble(facts, { ...counters, trail }, { path: 'B', task, from: 'engineer' }, note);
}
