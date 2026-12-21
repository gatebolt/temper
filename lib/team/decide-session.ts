// What the Flow lead does when a role session ends, goes quiet or is looked at. Pure: no I/O.
// A handoff with stuck: or question: items never completes its step, so those are handled before
// the pipeline is asked for the next step.
import { leadSettled, qaResult } from './decide-qa.ts';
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
  PARK,
  relabel,
  relay,
  RETRY,
  routeTrouble,
  start,
  stay,
  WAIT,
} from './decide-steps.ts';
import { endedSummary, type EndedHow, pointsLabel, roleComment, taskCount } from './display.ts';
import { afterDeath, afterQuestion, fixRoundExit, quietVerdict } from './escalate.ts';
import { handoffFor } from './handoff.ts';
import { isRepeat } from './qa-levels.ts';
import type { Action, CardFacts, Counters, Decision, Event, Handoff, Role, RunEnd, TeamSettings } from './types.ts';

type Ended = Extract<Event, { kind: 'session-ended' }>;

const PATHS = ['A', 'B', 'C'];
const AFFECTS = ['this card', 'every card'];

const isLimit = (e: Ended) => e.end.kind === 'usage-limit' || e.end.kind === 'outage';
const pause = (e: Ended, quiet: boolean): Action => ({
  kind: 'pause',
  ...(e.end.resetAt ? { until: e.end.resetAt } : {}),
  ...(quiet ? { quiet: true as const } : {}),
});
const ONCE_MORE = 'move the card to Ready to try once more';
const toUser = (counters: Counters, text: string) => stay(counters, block(ask(text, [RETRY, PARK], RETRY)));

const comment = (facts: CardFacts, h: Handoff, e: Ended): Action => ({
  kind: 'comment',
  text: roleComment({ ...e.ran, role: h.role, costUsd: e.costUsd, totalUsd: facts.costUsd }),
});

function endedHow(counters: Counters, e: Ended): EndedHow {
  if (e.end.kind === 'ok') return 'no handoff';
  if (e.end.interrupted) return 'interrupted';
  return e.end.kind === 'died' && counters.looks.at(-1) === 'stuck' ? 'quiet' : e.end.kind;
}

// A session that left no handoff still gets its comment: who ran, what it cost and how it ended.
function endedComment(facts: CardFacts, counters: Counters, e: Ended): Action {
  const how = endedHow(counters, e);
  const text = roleComment({ ...e.ran, costUsd: e.costUsd, totalUsd: facts.costUsd, summary: endedSummary(how) });
  return { kind: 'comment', text };
}

const withComment = (d: Decision, c: Action): Decision => ({ ...d, actions: [c, ...d.actions] });

// The ids of a review or check's blocking findings: the first word after `blocking:`.
const blockingIds = (h: Handoff) =>
  fieldList(h, 'findings').flatMap((f) => /^blocking:\s*(\S+)/.exec(f)?.slice(1) ?? []);

type Interrupted = RunEnd['interrupted'];

// What the retry is told: why the last session ended, and where its leftover work went; then its own note.
const retryNote = (how: string, note?: string) =>
  [`the last session ${how}; any work it left uncommitted is in a wip commit`, ...(note ? [note] : [])].join('\n\n');

// A died session runs again exactly as it was started (an Investigator as the Investigator), once. One the watcher
// itself stopped at shutdown resumes the same way, but is no death: no retry is counted, and it never blocks.
export function died(facts: CardFacts, counters: Counters, interrupted?: Interrupted): Decision {
  const cur = counters.current;
  if (!cur || (cur.role === 'investigator' && !cur.subject))
    return toUser(
      counters,
      `decide has no rule for a died session with nothing recorded as running in ${facts.column}`,
    );
  const stopped = interrupted === 'stopped';
  if (!stopped && afterDeath(counters.retries) === 'user')
    return stay(counters, block(ask('the session died twice', [ONCE_MORE, PARK], ONCE_MORE)));
  const c = stopped ? counters : { ...counters, retries: counters.retries + 1 };
  const { role, task, round, tier, note, level, subject } = cur;
  const how = interrupted ? 'was interrupted by a restart' : 'died';
  const retry = subject
    ? investigate(facts, c, `the investigation died; once more`, subject, true, Boolean(cur.watching))
    : stay(
        c,
        ...start(facts, {
          role,
          task,
          round,
          tier,
          reason: `the session ${how}; once more`,
          note: retryNote(how, note),
          level,
        }),
      );
  return { ...retry, actions: [{ kind: 'wip-commit' }, ...retry.actions] };
}

function asked(facts: CardFacts, counters: Counters, h: Handoff, settings: TeamSettings): Decision {
  const r = afterQuestion(h.role, h.task, counters, settings);
  if (r.to === 'tech-lead')
    return stay(r.counters, ...leadAgain(facts, h.questions.join('\n'), `${h.role} asked on task ${h.task}`));
  return stay(r.counters, block(...h.questions.map(relay)));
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
  if (!isRepeat(counters.checkFailures)) return actOnNext(facts, c);
  return escalateFix(facts, c, 'card', `the check blocked again:\n${fieldText(h, 'findings')}`);
}

function failure(facts: CardFacts, counters: Counters, h: Handoff): Decision | null {
  const blocking = fieldText(h, 'verdict') === 'blocking';
  if (h.role === 'reviewer' && blocking) return reviewBlocked(facts, counters, h);
  if (h.role === 'check' && blocking) return checkBlocked(facts, counters, h);
  if (h.role === 'qa') return qaResult(facts, counters, h);
  return null;
}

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

const LOOKS = ['working', 'stuck'];

// An Investigator of a quiet session that says whether it is still working: its look, with that session current again.
function lookedAt(counters: Counters, h: Handoff | null, settings: TeamSettings): Decision | null {
  const watching = counters.current?.role === 'investigator' ? counters.current.watching : undefined;
  if (!watching || h?.role !== 'investigator' || h.stuck !== null) return null;
  // The look is required of a quiet session's Investigator: one left out is taken as stuck.
  const verdict = LOOKS.includes(fieldText(h, 'look')) ? fieldText(h, 'look') : 'stuck';
  const c = { ...counters, current: watching, investigations: 0, retries: 0 };
  return look(c, verdict as 'working' | 'stuck', settings);
}

// The quiet session ended before its Investigator: it is decided as itself, and the report that comes later is moot.
function watchedEnded(counters: Counters, role: Role): Counters {
  const cur = counters.current;
  if (cur?.role === 'investigator' && cur.watching && role !== 'investigator')
    return { ...counters, current: cur.watching };
  return counters;
}

type Ending = { counters: Counters; h: Handoff | null; role: Role; said: Action };

// An Investigator's end: its look at a quiet session, a report the session it watched has outrun, or its path.
function investigatorEnd(facts: CardFacts, { counters, h, role, said }: Ending, settings: TeamSettings): Decision {
  const looked = lookedAt(counters, h, settings);
  if (looked) return withComment(looked, said);
  if (role === 'investigator' && counters.current?.role !== 'investigator') return stay(counters, said, WAIT);
  const c = { ...counters, looks: [] };
  return withComment(investigatorEnded(facts, h ? { ...c, retries: 0 } : c, h), said);
}

// A limit pauses the watcher, said once per streak: hit again at its recheck, it pauses again with nothing posted.
function limitEnd(facts: CardFacts, counters: Counters, e: Ended): Decision {
  if (counters.limited) return stay(counters, pause(e, true));
  return stay({ ...counters, limited: true }, endedComment(facts, counters, e), pause(e, false));
}

const unlimited = (c: Counters): Counters => (c.limited ? { ...c, limited: false } : c);

// A session that committed its handoff before it died or was interrupted finished its step: it ends as a normal end.
const settled = (facts: CardFacts, e: Ended): Ended =>
  e.end.kind === 'died' && handoffFor(facts.handoffs, e.sessionId) ? { ...e, end: { kind: 'ok' } } : e;

// The start every end shares: a limit pauses; a death, once the limit streak is over, runs again with `retried`'s
// counters. Null for any other end, with the counters the limit streak no longer holds.
function limitOrDied(
  facts: CardFacts,
  counters: Counters,
  e: Ended,
  retried: (c: Counters) => Counters,
): { d: Decision } | { counters: Counters } {
  if (isLimit(e)) return { d: limitEnd(facts, counters, e) };
  const c = unlimited(counters);
  if (e.end.kind !== 'died') return { counters: c };
  return { d: withComment(died(facts, retried(c), e.end.interrupted), endedComment(facts, c, e)) };
}

const lookless = (c: Counters): Counters => ({ ...c, looks: [] });

// A session's end. The role that ended is its handoff's, else the one it was started as.
export function sessionEnded(facts: CardFacts, before: Counters, ended: Ended, settings: TeamSettings): Decision {
  const e = settled(facts, ended);
  const h = handoffFor(facts.handoffs, e.sessionId);
  const role = h?.role ?? e.ran.role;
  const first = limitOrDied(facts, watchedEnded(before, role), e, lookless);
  if ('d' in first) return first.d;
  const { counters } = first;
  const noHandoff = endedComment(facts, counters, e);
  const c = lookless(counters);
  if (role === 'investigator' || c.current?.role === 'investigator')
    return investigatorEnd(facts, { counters, h, role, said: h ? comment(facts, h, e) : noHandoff }, settings);
  if (!h) return withComment(investigateCurrent(facts, c, 'the session ended without a handoff'), noHandoff);
  const next = afterHandoff(facts, { ...c, retries: 0 }, h, settings);
  return { ...next, actions: [comment(facts, h, e), ...next.actions] };
}

// What a pass leads to: the Epic is Done; the Initiative is wrapped, and Ops opens its project PR.
const passed = (facts: CardFacts): Action =>
  facts.type === 'initiative' ? { kind: 'label', name: 'wrapped' } : { kind: 'move', column: 'Done' };

// An Epic or Initiative only runs QA L2/L3 on landed work.
// A died session (QA L2/L3, or the Tech lead it went to) runs again as on any card: once, or resumed with no retry
// counted when the watcher itself stopped it at shutdown.
export function containerSessionEnded(facts: CardFacts, limited: Counters, ended: Ended): Decision {
  const e = settled(facts, ended);
  const first = limitOrDied(facts, limited, e, (c) => c);
  if ('d' in first) return first.d;
  const before = first.counters;
  const h = handoffFor(facts.handoffs, e.sessionId);
  // A handoff is a step done: an earlier death no longer counts towards the next.
  const counters = h ? { ...before, retries: 0 } : before;
  if (h?.role === 'tech-lead') return withComment(leadSettled(facts, counters, h), comment(facts, h, e));
  if (!h || h.role !== 'qa') {
    const none = toUser(counters, 'the QA session on the landed work ended without a QA result');
    return withComment(none, h ? comment(facts, h, e) : endedComment(facts, counters, e));
  }
  const next = qaResult(facts, counters, h) ?? stay(counters, passed(facts));
  return { ...next, actions: [comment(facts, h, e), ...next.actions] };
}

// A quiet session already watched by its Investigator, from the watchdog or the Flow lead's own timer, waits for it.
export function quiet(facts: CardFacts, counters: Counters, minutes: number, settings: TeamSettings): Decision {
  if (minutes < settings.quietMinutes || counters.current?.watching) return stay(counters, WAIT);
  const about = `the session has been quiet for ${minutes} minutes and still runs: is it still working? (look: working|stuck)`;
  return investigateCurrent(facts, counters, about, true);
}

// A stuck verdict only stops the session. The shell must then send the stopped session's
// session-ended event (end died), and the died rules run on that: one retry, never two.
export function look(counters: Counters, verdict: 'working' | 'stuck', settings: TeamSettings): Decision {
  const looks = [...counters.looks, verdict];
  if (quietVerdict(looks, settings.maxLooks) === 'look-again') return stay({ ...counters, looks }, WAIT);
  // One working look too many counts as stuck.
  return stay({ ...counters, looks: [...counters.looks, 'stuck'] }, { kind: 'stop' });
}
