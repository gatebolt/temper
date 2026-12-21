// The actions decide builds from a pipeline step or an escalation. Pure: no I/O.
// Every start goes through `start`, so the per-card cost limit is checked before any session runs.
import { bugTitle, dollars, roleLabel } from './display.ts';
import { afterTrouble, type Trouble } from './escalate.ts';
import { engineerTier, ROLE_TIER } from './models.ts';
import { CARD_TASK, nextStep, planningGap, type Step } from './pipeline.ts';
import type {
  Action,
  BlockQuestion,
  CardFacts,
  Counters,
  Current,
  Decision,
  Handoff,
  PlanTask,
  Role,
  Subject,
  TaskRef,
} from './types.ts';

type Start = Extract<Action, { kind: 'start' }>;

export const WAIT: Action = { kind: 'wait' };

// What the user can do about a Blocked card.
export const ANSWER = 'reply `Answer:` with what the team should do';
export const RETRY = 'move the card to Ready to retry its next step';
export const PARK = 'move the card to Backlog to set it aside';

export const ask = (text: string, options: string[], recommendation: string): BlockQuestion => ({
  text,
  options,
  recommendation,
});

// A question a role wrote, which carries its own options and recommendation in its words.
export const relay = (text: string): BlockQuestion => ask(text, [ANSWER], 'the one the question gives');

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

// The block that replaces any new session once the card has spent its limit, or null.
function overLimit(facts: CardFacts): Action | null {
  const limit = facts.costLimitUsd;
  if (limit === null || facts.costUsd < limit) return null;
  const text = `cost limit reached: ${dollars(facts.costUsd)} of ${dollars(limit)} spent on ${facts.ticket}`;
  const raise = 'raise the limit, then answer to continue';
  return block(ask(text, [raise, PARK], raise));
}

export function start(facts: CardFacts, s: Omit<Start, 'kind'>, mergeBase = false): Action[] {
  const over = overLimit(facts);
  if (over) return [over];
  const go: Action = { kind: 'start', ...s };
  const base: Action[] = mergeBase ? [{ kind: 'merge-base' }] : [];
  return [...base, go, ...relabel(facts.labels, 'role:', roleLabel(s.role))];
}

// Starts the Investigator on a subject. Bounded: one per trouble until a pipeline step completes or
// the user answers; a retry after it died is not a new investigation.
export function investigate(
  facts: CardFacts,
  counters: Counters,
  about: string,
  subject: Subject,
  retry = false,
  look = false,
): Decision {
  const over = overLimit(facts);
  if (over) return stay(counters, over);
  if (!retry && counters.investigations >= 1)
    return stay(counters, block(ask(`the trouble came back after an investigation: ${about}`, [ANSWER, PARK], ANSWER)));
  const investigations = counters.investigations + (retry ? 0 : 1);
  const action: Action = { kind: 'investigate', about, subject, ...(look ? { look: true as const } : {}) };
  return stay({ ...counters, investigations }, action);
}

// Investigating from what is running: nothing running, or an Investigator itself, goes to the user. With look, the
// running session is quiet and goes on beside the Investigator, which says whether it is still working.
export function investigateCurrent(facts: CardFacts, counters: Counters, about: string, look = false): Decision {
  const cur = counters.current;
  if (!cur) return stay(counters, block(ask(`${about}, but nothing is recorded as running`, [RETRY, PARK], RETRY)));
  if (cur.role === 'investigator')
    return stay(counters, block(ask(`the investigation could not finish: ${about}`, [RETRY, ANSWER], RETRY)));
  return investigate(facts, counters, about, { role: cur.role, task: cur.task, round: cur.round }, false, look);
}

// The session the decision starts becomes `current`, so a died one is retried as it was.
export function track(facts: CardFacts, d: Decision): Decision {
  const last = d.actions.findLast((a) => a.kind === 'start' || a.kind === 'investigate');
  let current: Current;
  if (last?.kind === 'start') {
    const { role, task, round, tier, note, level } = last;
    current = { role, task, round, tier, note, level };
  } else if (last?.kind === 'investigate') {
    const { subject } = last;
    const round = nextRound(facts, subject.task, 'investigator');
    const prev = d.counters.current;
    const watching = last.look ? (prev?.role === 'investigator' ? prev.watching : prev) : undefined;
    current = {
      role: 'investigator',
      task: subject.task,
      round,
      tier: ROLE_TIER.investigator,
      subject,
      ...(watching ? { watching } : {}),
    };
  } else return d;
  return { ...d, counters: { ...d.counters, current } };
}

// QA on the card at a level; every start of it merges the base first.
export const qaStart = (facts: CardFacts, level: 1 | 2 | 3, reason: string, note?: string) =>
  start(
    facts,
    { role: 'qa', task: 'card', round: nextRound(facts, 'card', 'qa'), tier: ROLE_TIER.qa, reason, note, level },
    true,
  );

export const leadAgain = (facts: CardFacts, note: string, reason: string) =>
  start(facts, {
    role: 'tech-lead',
    task: 'card',
    round: nextRound(facts, 'card', 'tech-lead'),
    tier: ROLE_TIER['tech-lead'],
    reason,
    note,
  });

const finishedLeads = (facts: CardFacts) =>
  facts.handoffs
    .filter((h) => finished(h) && h.task === 'card' && h.role === 'tech-lead')
    .sort((a, b) => a.round - b.round);

// Path C to the user once the latest two tech-lead handoffs both left the planning incomplete.
// An answer session that wrote valid planning fields does not count.
function leadCapped(facts: CardFacts): boolean {
  const last = finishedLeads(facts).slice(-2);
  return last.length === 2 && last.every((h) => planningGap(facts, h) !== null);
}

function spikeQuestion(facts: CardFacts): Action {
  const tl = finishedLeads(facts).at(-1);
  const options = tl ? fieldList(tl, 'options') : [];
  const recommendation = tl ? fieldText(tl, 'recommendation') : '';
  return block(ask(`the ${facts.ticket} spike's research is done: pick an option`, options, recommendation));
}

const PLAN_OPTIONS = ['reply `Answer:` with what the plan is missing', 'rewrite the card, then move it to Ready'];

export function fromStep(facts: CardFacts, step: Step, note?: string): Action[] {
  switch (step.kind) {
    case 'run': {
      if (step.role === 'tech-lead' && leadCapped(facts))
        return [block(ask(`the plan still isn't usable after 2 tries: ${step.reason}`, PLAN_OPTIONS, PLAN_OPTIONS[0]))];
      const { role, task, round, tier, reason, level } = step;
      return start(facts, { role, task, round, tier, reason, note, level }, step.mergeBase);
    }
    case 'ops':
      return [{ kind: 'ready-to-land' }];
    case 'split':
      return [{ kind: 'split', drafts: step.drafts }];
    case 'spike-answer':
      return [spikeQuestion(facts)];
    case 'size-question': {
      const text = `the card is ${step.points} points: answer with the points you want (5 or less) or split the card`;
      const options = [
        'reply `Answer:` with the points you want, 5 or less; the tech lead re-estimates with it',
        'split the card into cards of 5 points or less',
      ];
      return [block(ask(text, options, 'split the card'))];
    }
    case 'done':
      return [WAIT];
  }
}

export const actOnNext = (facts: CardFacts, counters: Counters, note?: string): Decision =>
  stay(counters, ...fromStep(facts, nextStep(facts), note));

// One Bug card that blocks this card, made only while none with its title is open. The title is the text's first
// line, as the shell makes it: a fixed line per kind of failure, the details below it, so a second failure of the
// same kind finds the open one whatever its details.
export function bugOnce(facts: CardFacts, counters: Counters, text: string): Decision {
  if (facts.openBugs.includes(bugTitle(text))) return stay(counters, WAIT);
  return stay(counters, { kind: 'bug-card', blocks: facts.ticket, text });
}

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
  return stay(c, block(userQuestion(trouble, note, options)));
}

// A trouble that reached the user: a broken tool is theirs to fix; a decision takes the Investigator's options,
// its recommendation first.
function userQuestion(trouble: Trouble, note: string, options: string[] = []): BlockQuestion {
  if (trouble.path === 'A') {
    const fix = 'fix the tool, then move the card to Ready';
    return ask(note, [fix, PARK], fix);
  }
  if (options.length) return ask(note, options, options[0]);
  return ask(note, [ANSWER, PARK], ANSWER);
}

// A fix loop that won't converge goes up like path B from the engineer, whose fix rounds are spent.
export function escalateFix(facts: CardFacts, counters: Counters, task: TaskRef, note: string): Decision {
  const trail: Role[] = counters.trail.includes('engineer') ? counters.trail : [...counters.trail, 'engineer'];
  return routeTrouble(facts, { ...counters, trail }, { path: 'B', task, from: 'engineer' }, note);
}
