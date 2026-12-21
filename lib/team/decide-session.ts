// What the Flow lead does when a role session ends, goes quiet or is looked at. Pure: no I/O.
// A handoff with stuck: or question: items never completes its step, so those are handled before
// the pipeline is asked for the next step.
import { qaResult } from './decide-qa.ts';
import {
  actOnNext,
  ask,
  block,
  escalateFix,
  fieldList,
  fieldText,
  investigate,
  investigateCurrent,
  leadAgain,
  relabel,
  routeTrouble,
  start,
  stay,
  WAIT,
} from './decide-steps.ts';
import { endedSummary, type EndedHow, pointsLabel, roleComment, taskCount } from './display.ts';
import { afterDeath, afterQuestion, fixRoundExit, quietVerdict } from './escalate.ts';
import { handoffFor } from './handoff.ts';
import { checkFailure } from './qa-levels.ts';
import type { Action, CardFacts, Counters, Decision, Event, Handoff, TeamSettings } from './types.ts';

type Ended = Extract<Event, { kind: 'session-ended' }>;

const PATHS = ['A', 'B', 'C'];
const AFFECTS = ['this card', 'every card'];

const isLimit = (e: Ended) => e.end.kind === 'usage-limit' || e.end.kind === 'outage';
const pause = (e: Ended): Action => (e.end.resetAt ? { kind: 'pause', until: e.end.resetAt } : { kind: 'pause' });
const toUser = (counters: Counters, text: string) => stay(counters, block(ask(text)));

const comment = (facts: CardFacts, h: Handoff, e: Ended): Action => ({
  kind: 'comment',
  text: roleComment({ ...e.ran, role: h.role, costUsd: e.costUsd, totalUsd: facts.costUsd }),
});

// A session that left no handoff still gets its comment: who ran, what it cost and how it ended.
function endedComment(facts: CardFacts, counters: Counters, e: Ended): Action {
  const how: EndedHow =
    e.end.kind === 'ok'
      ? 'no handoff'
      : e.end.kind === 'died' && counters.looks.at(-1) === 'stuck'
        ? 'quiet'
        : e.end.kind;
  const text = roleComment({ ...e.ran, costUsd: e.costUsd, totalUsd: facts.costUsd, summary: endedSummary(how) });
  return { kind: 'comment', text };
}

const withComment = (d: Decision, c: Action): Decision => ({ ...d, actions: [c, ...d.actions] });

// The ids of a review or check's blocking findings: the first word after `blocking:`.
const blockingIds = (h: Handoff) =>
  fieldList(h, 'findings').flatMap((f) => /^blocking:\s*(\S+)/.exec(f)?.slice(1) ?? []);

// A died session runs again exactly as it was started (an Investigator as the Investigator), once.
export function died(facts: CardFacts, counters: Counters): Decision {
  const cur = counters.current;
  if (!cur || (cur.role === 'investigator' && !cur.subject))
    return toUser(
      counters,
      `decide has no rule for a died session with nothing recorded as running in ${facts.column}`,
    );
  if (afterDeath(counters.retries) === 'user')
    return stay(counters, block(ask('the session died twice', ['move the card to Ready to try once more'], '')));
  const c = { ...counters, retries: counters.retries + 1 };
  const { role, task, round, tier, note, level, subject } = cur;
  const reason = 'the session died; once more';
  const retry = subject
    ? investigate(facts, c, `the investigation died; once more`, subject, true)
    : stay(
        c,
        ...start(facts, { role, task, round, tier, reason, ...(note ? { note } : {}), ...(level ? { level } : {}) }),
      );
  return { ...retry, actions: [{ kind: 'wip-commit' }, ...retry.actions] };
}

function asked(facts: CardFacts, counters: Counters, h: Handoff, settings: TeamSettings): Decision {
  const r = afterQuestion(h.role, h.task, counters, settings);
  if (r.to === 'tech-lead')
    return stay(r.counters, ...leadAgain(facts, h.questions.join('\n'), `${h.role} asked on task ${h.task}`));
  return stay(r.counters, block(...h.questions.map((q) => ask(q))));
}

// The Investigator's report routes the trouble of the session it investigated (`current.subject`).
function investigatorEnded(facts: CardFacts, counters: Counters, h: Handoff | null): Decision {
  if (!h || h.role !== 'investigator')
    return toUser(counters, 'the investigation could not finish: it ended without a report');
  if (h.stuck !== null || h.questions.length > 0)
    return toUser(counters, `the investigation could not finish: ${h.stuck ?? h.questions.join('; ')}`);
  const path = fieldText(h, 'path');
  const affects = fieldText(h, 'affects');
  if (!PATHS.includes(path) || !AFFECTS.includes(affects))
    return toUser(counters, `the investigator's report has no valid path: ${path || '-'}, ${affects || '-'}`);
  const subject = counters.current?.subject;
  if (!subject) return toUser(counters, "the investigator's report has no subject: nothing records what it looked at");
  const trouble = {
    path: path as 'A' | 'B' | 'C',
    affects: affects as 'this card' | 'every card',
    task: subject.task,
    from: subject.role,
  };
  return routeTrouble(facts, counters, trouble, fieldText(h, 'cause'), fieldList(h, 'options'));
}

function reviewBlocked(facts: CardFacts, counters: Counters, h: Handoff): Decision {
  const key = String(h.task);
  const history = [...(counters.fixHistory[key] ?? []), { round: h.round, findingIds: blockingIds(h) }];
  const c = { ...counters, fixHistory: { ...counters.fixHistory, [key]: history } };
  if (fixRoundExit(history) === 'continue') return actOnNext(facts, c);
  return escalateFix(facts, c, h.task, `the review of task ${h.task} keeps blocking:\n${fieldText(h, 'findings')}`);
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
  if (h.role === 'qa') return qaResult(facts, counters, h);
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
  if (h.stuck !== null) {
    const subject = { role: h.role, task: h.task, round: h.round };
    return investigate(facts, counters, `${h.role} on task ${h.task} is stuck: ${h.stuck}`, subject);
  }
  if (h.questions.length > 0) return asked(facts, counters, h, settings);
  // A pipeline step completed: any earlier trouble is behind us.
  const c = { ...counters, investigations: 0 };
  const failed = failure(facts, c, h);
  if (failed) return failed;
  // A tech lead answering a question or an escalation passes its `answer:` on to the next role.
  const note = h.role === 'tech-lead' ? fieldText(h, 'answer') || undefined : undefined;
  const next = actOnNext(facts, c, note);
  return { ...next, actions: [...progressLabels(facts, h), ...next.actions] };
}

export function sessionEnded(facts: CardFacts, counters: Counters, e: Ended, settings: TeamSettings): Decision {
  const noHandoff = endedComment(facts, counters, e);
  if (isLimit(e)) return stay(counters, noHandoff, pause(e));
  const c = { ...counters, looks: [] };
  if (e.end.kind === 'died') return withComment(died(facts, c), noHandoff);
  const h = handoffFor(facts.handoffs, e.sessionId);
  if (c.current?.role === 'investigator' || h?.role === 'investigator') {
    const next = investigatorEnded(facts, h ? { ...c, retries: 0 } : c, h);
    return withComment(next, h ? comment(facts, h, e) : noHandoff);
  }
  if (!h) return withComment(investigateCurrent(facts, c, 'the session ended without a handoff'), noHandoff);
  const next = afterHandoff(facts, { ...c, retries: 0 }, h, settings);
  return { ...next, actions: [comment(facts, h, e), ...next.actions] };
}

// What a pass leads to: the Epic is Done; the Initiative is wrapped, and Ops opens its project PR.
const passed = (facts: CardFacts): Action =>
  facts.type === 'initiative' ? { kind: 'label', name: 'wrapped' } : { kind: 'move', column: 'Done' };

// An Epic or Initiative only runs QA L2/L3 on landed work.
export function containerSessionEnded(facts: CardFacts, counters: Counters, e: Ended): Decision {
  if (isLimit(e)) return stay(counters, endedComment(facts, counters, e), pause(e));
  const h = handoffFor(facts.handoffs, e.sessionId);
  if (e.end.kind === 'died' || !h || h.role !== 'qa') {
    const none = toUser(counters, 'the QA session on the landed work ended without a QA result');
    return withComment(none, h ? comment(facts, h, e) : endedComment(facts, counters, e));
  }
  const next = qaResult(facts, counters, h) ?? stay(counters, passed(facts));
  return { ...next, actions: [comment(facts, h, e), ...next.actions] };
}

export function quiet(facts: CardFacts, counters: Counters, minutes: number, settings: TeamSettings): Decision {
  if (minutes < settings.quietMinutes) return stay(counters, WAIT);
  return investigateCurrent(facts, counters, `the session has been quiet for ${minutes} minutes`);
}

// A stuck verdict only stops the session. The shell must then send the stopped session's
// session-ended event (end died), and the died rules run on that: one retry, never two.
export function look(counters: Counters, verdict: 'working' | 'stuck', settings: TeamSettings): Decision {
  const looks = [...counters.looks, verdict];
  const c = { ...counters, looks };
  if (quietVerdict(looks, settings.maxLooks) === 'look-again') return stay(c, WAIT);
  return stay(c, { kind: 'stop' });
}
