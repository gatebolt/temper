// What the Flow lead does when a role session ends, goes quiet or is looked at. Pure: no I/O.
// A handoff with stuck: or question: items never completes its step, so those are handled before
// the pipeline is asked for the next step.
import {
  actOnNext,
  ask,
  block,
  escalateFix,
  fieldList,
  fieldText,
  leadAgain,
  relabel,
  routeTrouble,
  stay,
  WAIT,
} from './decide-steps.ts';
import { pointsLabel, roleComment, taskCount } from './display.ts';
import { afterDeath, afterQuestion, fixRoundExit, quietVerdict } from './escalate.ts';
import { handoffFor } from './handoff.ts';
import { checkFailure, qaFailure } from './qa-levels.ts';
import type { Action, CardFacts, Counters, Decision, Event, Handoff, Role, TeamSettings } from './types.ts';

type Ended = Extract<Event, { kind: 'session-ended' }>;
type Level = 1 | 2 | 3;

const investigate = (about: string): Action => ({ kind: 'investigate', about });
const isLimit = (e: Ended) => e.end.kind === 'usage-limit' || e.end.kind === 'outage';
const pause = (e: Ended): Action => (e.end.resetAt ? { kind: 'pause', until: e.end.resetAt } : { kind: 'pause' });
const levelOf = (h: Handoff): Level => (Number(fieldText(h, 'level')) || 1) as Level;

const comment = (facts: CardFacts, h: Handoff, e: Ended): Action => ({
  kind: 'comment',
  text: roleComment({ role: h.role, ...e.ran, costUsd: e.costUsd, totalUsd: facts.costUsd }),
});

// The ids of a review or check's blocking findings: the first word after `blocking:`.
const blockingIds = (h: Handoff) =>
  fieldList(h, 'findings').flatMap((f) => /^blocking:\s*(\S+)/.exec(f)?.slice(1) ?? []);

export function died(facts: CardFacts, counters: Counters): Decision {
  if (afterDeath(counters.retries) === 'user')
    return stay(counters, block(ask('the session died twice', ['move the card to Ready to try once more'], '')));
  const next = actOnNext(facts, { ...counters, retries: counters.retries + 1 });
  return { ...next, actions: [{ kind: 'wip-commit' }, ...next.actions] };
}

function asked(facts: CardFacts, counters: Counters, h: Handoff, settings: TeamSettings): Decision {
  const r = afterQuestion(h.role, h.task, counters, settings);
  if (r.to === 'tech-lead')
    return stay(r.counters, ...leadAgain(facts, h.questions.join('\n'), `${h.role} asked on task ${h.task}`));
  return stay(r.counters, block(...h.questions.map((q) => ask(q))));
}

// The role the Investigator looked at: the latest stuck session on the task, else the last hop.
function investigatedRole(facts: CardFacts, counters: Counters, h: Handoff): Role {
  const stuck = facts.handoffs.findLast((x) => x.task === h.task && x.role !== 'investigator' && x.stuck !== null);
  return stuck?.role ?? counters.trail.at(-1) ?? 'engineer';
}

function investigated(facts: CardFacts, counters: Counters, h: Handoff): Decision {
  const path = fieldText(h, 'path') as 'A' | 'B' | 'C';
  const affects = fieldText(h, 'affects') as 'this card' | 'every card';
  const from = investigatedRole(facts, counters, h);
  return routeTrouble(
    facts,
    counters,
    { path, affects, task: h.task, from },
    fieldText(h, 'cause'),
    fieldList(h, 'options'),
  );
}

function reviewBlocked(facts: CardFacts, counters: Counters, h: Handoff): Decision {
  const key = String(h.task);
  const history = [...(counters.fixHistory[key] ?? []), { round: h.round, findingIds: blockingIds(h) }];
  const c = { ...counters, fixHistory: { ...counters.fixHistory, [key]: history } };
  if (fixRoundExit(history) === 'continue') return actOnNext(facts, c);
  return escalateFix(facts, c, h.task, `the review of task ${h.task} keeps blocking:\n${fieldText(h, 'findings')}`);
}

function qaFailed(facts: CardFacts, counters: Counters, h: Handoff): Decision {
  const level = levelOf(h);
  const out = qaFailure(level, false, counters.qaFailures[level]);
  const c = { ...counters, qaFailures: { ...counters.qaFailures, [level]: counters.qaFailures[level] + 1 } };
  if (out.kind !== 'escalate') return actOnNext(facts, c);
  return escalateFix(facts, c, 'card', `QA level ${level} failed again:\n${fieldText(h, 'criteria')}`);
}

function checkBlocked(facts: CardFacts, counters: Counters, h: Handoff): Decision {
  const c = { ...counters, checkFailures: counters.checkFailures + 1 };
  if (checkFailure(counters.checkFailures) === 'fix-round') return actOnNext(facts, c);
  return escalateFix(facts, c, 'card', `the check blocked again:\n${fieldText(h, 'findings')}`);
}

function failure(facts: CardFacts, counters: Counters, h: Handoff): Decision | null {
  const blocking = fieldText(h, 'verdict') === 'blocking';
  if (h.role === 'reviewer' && blocking) return reviewBlocked(facts, counters, h);
  if (h.role === 'check' && blocking) return checkBlocked(facts, counters, h);
  if (h.role === 'qa' && fieldText(h, 'result') === 'fail') return qaFailed(facts, counters, h);
  return null;
}

// The points and task-count labels after a clean handoff.
function progressLabels(facts: CardFacts, h: Handoff): Action[] {
  const points = Number(fieldText(h, 'points').trim());
  const pts = h.role === 'tech-lead' && Number.isInteger(points) && points > 0 ? points : null;
  const out = pts === null ? [] : relabel(facts.labels, 'points:', pointsLabel(pts));
  if (!Array.isArray(facts.plan)) return out;
  const clean = (n: number) =>
    facts.handoffs.some((x) => x.task === n && x.role === 'reviewer' && fieldText(x, 'verdict') === 'clean');
  const done = facts.plan.filter((t) => clean(t.n)).length;
  return [...out, ...relabel(facts.labels, 'tasks: ', taskCount(done, facts.plan.length))];
}

function afterHandoff(facts: CardFacts, counters: Counters, h: Handoff, settings: TeamSettings): Decision {
  if (h.stuck !== null) return stay(counters, investigate(`${h.role} on task ${h.task} is stuck: ${h.stuck}`));
  if (h.questions.length > 0) return asked(facts, counters, h, settings);
  if (h.role === 'investigator') return investigated(facts, counters, h);
  const failed = failure(facts, counters, h);
  if (failed) return failed;
  const next = actOnNext(facts, counters);
  return { ...next, actions: [...progressLabels(facts, h), ...next.actions] };
}

export function sessionEnded(facts: CardFacts, counters: Counters, e: Ended, settings: TeamSettings): Decision {
  if (isLimit(e)) return stay(counters, pause(e));
  const c = { ...counters, looks: [] };
  if (e.end.kind === 'died') return died(facts, c);
  const h = handoffFor(facts.handoffs, e.sessionId);
  if (!h) return stay(c, investigate('the session ended without a handoff'));
  const next = afterHandoff(facts, { ...c, retries: 0 }, h, settings);
  return { ...next, actions: [comment(facts, h, e), ...next.actions] };
}

// An Epic or Initiative only runs QA L2/L3 on landed work: a first fail files a Bug card.
export function containerSessionEnded(facts: CardFacts, counters: Counters, e: Ended): Decision {
  if (isLimit(e)) return stay(counters, pause(e));
  const h = handoffFor(facts.handoffs, e.sessionId);
  if (e.end.kind === 'died' || !h || h.role !== 'qa')
    return stay(counters, block(ask('the QA session on the landed work ended without a QA result')));
  if (fieldText(h, 'result') !== 'fail') return stay(counters, comment(facts, h, e));
  const level = levelOf(h);
  const c = { ...counters, qaFailures: { ...counters.qaFailures, [level]: counters.qaFailures[level] + 1 } };
  const criteria = fieldText(h, 'criteria');
  const out = qaFailure(level, true, counters.qaFailures[level]);
  const next: Action =
    out.kind === 'bug-card'
      ? { kind: 'bug-card', blocks: facts.ticket, text: `QA level ${level} failed on the landed work:\n${criteria}` }
      : block(ask(`QA level ${level} failed again on the landed work:\n${criteria}`));
  return stay(c, comment(facts, h, e), next);
}

export function quiet(counters: Counters, minutes: number, settings: TeamSettings): Decision {
  if (minutes < settings.quietMinutes) return stay(counters, WAIT);
  return stay(counters, investigate(`the session has been quiet for ${minutes} minutes`));
}

export function look(
  facts: CardFacts,
  counters: Counters,
  verdict: 'working' | 'stuck',
  settings: TeamSettings,
): Decision {
  const looks = [...counters.looks, verdict];
  if (quietVerdict(looks, settings.maxLooks) === 'look-again') return stay({ ...counters, looks }, WAIT);
  const d = died(facts, { ...counters, looks: [] });
  return { ...d, actions: [{ kind: 'stop' }, ...d.actions] };
}
