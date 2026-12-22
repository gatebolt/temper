import { needsAnswer } from '../roles/answer.ts';
import { reportOf, type NoteToInvestigate, type Report } from '../roles/investigator.ts';
import { ROLE_NAMES, type About, type DoneHandoff, type Note, type StuckHandoff, type TaskRef } from '../types.ts';
import { precededBy } from './build-decision.ts';
import { fromWatcher, redirectedToUser } from './display.ts';
import { waitingAfter, type Ending } from './how-session-ended.ts';
import { block } from './next-action.ts';
import { pauseOrTakeNextAction, pausedBefore } from './pause-or-next-action.ts';
import { DOCS_ONLY, isDocsOnly } from './pipeline.ts';
import { askedToDecide, deciderOf, planDecider, raiseToExpert, raiseToUser, type Undecided } from './raise-decision.ts';
import { aboutSession, planEngineer, planSession } from './session-plans.ts';
import type {
  ActionOf,
  CardFacts,
  Counters,
  Decision,
  FaultRestart,
  LoopKey,
  Session,
  SessionPlan,
  Waiting,
} from './types.ts';
import { COMMENT_AN_ANSWER } from './user-moves.ts';
import { answersOf, firstStart, lastSavedCommit, whyCannotAsk } from './waiting-sessions.ts';

type FaultNote = Extract<Note, { reason: 'fault-found' }>;
type Stuck = { ending: Ending; handoff: StuckHandoff };
type Reported = { ending: Ending; note: NoteToInvestigate; handoff: DoneHandoff };

const SAY_WHAT_TO_DO = `${COMMENT_AN_ANSWER} to say what to do instead`;

export function investigate(facts: CardFacts, counters: Counters, { ending, handoff }: Stuck): Decision {
  const { session } = ending;
  const name = ROLE_NAMES[session.role];
  const stuck = waitingStuck(ending, handoff);
  const problem = `The ${name} ${stuck.because}`;
  if (session.role === 'investigator' || counters.investigated !== null)
    return pausedBefore(ending, blockAsStillStuck(facts, counters, stuck, problem));
  const about = aboutSession(session);
  const note: Note = { from: 'watcher', to: 'investigator', about, reason: 'investigate', problem };
  const plan = planSession(facts, 'investigator', () => note, `The ${name} got stuck.`);
  const waiting = [...counters.waiting, stuck, firstStart(plan)];
  return pauseOrTakeNextAction(facts, { ...counters, investigated: { cause: null }, waiting }, ending);
}

export function actOnReport(facts: CardFacts, before: Counters, reported: Reported): Decision {
  const { ending, note, handoff } = reported;
  const report = reportOf(handoff);
  const counters = { ...before, investigated: { cause: report.cause } };
  switch (report.path) {
    case 'broken-tool':
      return blockForBrokenTool(facts, counters, ending, { ...report, about: note.about });
    case 'product-fault':
      return fixFault(facts, counters, reported, report);
    case 'decision':
      return askForDecision(facts, counters, reported, report);
  }
}

// An answer settles nothing yet, so trouble that returns after one still counts as investigated.
export function withoutInvestigation(counters: Counters, { role, note }: Session): Counters {
  return role === 'investigator' || needsAnswer(note) ? counters : { ...counters, investigated: null };
}

function waitingStuck(ending: Ending, { command, error, commit }: StuckHandoff): Waiting {
  const waiting = waitingAfter(ending);
  const because = `got stuck on "${command}": ${error}`;
  return { ...waiting, because, savedCommit: waiting.savedCommit ?? commit ?? lastSavedCommit(ending.session) };
}

function blockAsStillStuck(facts: CardFacts, counters: Counters, stuck: Waiting, problem: string): Decision {
  const cause = counters.investigated?.cause ?? null;
  const found = cause === null ? [] : [`The Investigator had already found: ${cause}`];
  const options = ['fix what stops it, then move the card to Ready', SAY_WHAT_TO_DO];
  return block(facts, counters, fromWatcher(aboutSession(stuck.session), [problem, ...found], options), stuck);
}

function blockForBrokenTool(
  facts: CardFacts,
  counters: Counters,
  ending: Ending,
  { about, cause, affectsEveryCard }: Report & { about: About },
): Decision {
  const options = ['repair the tool, then move the card to Ready', SAY_WHAT_TO_DO];
  if (!affectsEveryCard)
    return pausedBefore(
      ending,
      block(facts, counters, fromWatcher(about, [`A tool is broken: ${cause}`], options), null),
    );
  const reason = `A tool is broken for every card: ${cause}`;
  const pause: ActionOf<'pause'> = { kind: 'pause', until: null, reason };
  const why = [reason, 'The watcher is paused, so no card goes on.'];
  return precededBy([pause], block(facts, counters, fromWatcher(about, why, options), null));
}

function fixFault(facts: CardFacts, before: Counters, { ending, note, handoff }: Reported, report: Report): Decision {
  const obstacle = whyNoEngineer(facts, before);
  if (obstacle !== null) {
    const why = [`The product is at fault: ${report.cause}`, `No Engineer can fix it now, because ${obstacle}.`];
    const options = ['fix the fault, then move the card to Ready', SAY_WHAT_TO_DO];
    return pausedBefore(ending, block(facts, before, fromWatcher(note.about, why, options), null));
  }
  const { fix, counters } = fixFor(facts, before, note.about, report);
  const after = { ...counters, faults: before.faults + 1 };
  if (before.faults === 0) return pauseOrTakeNextAction(facts, { ...after, waiting: [...after.waiting, fix] }, ending);
  const loop: LoopKey = `fault:${note.about.task}`;
  const again = { loop, raisedBy: handoff.sessionId, fix: fix.session };
  return before.faults === 1
    ? askTechLead(facts, after, ending, { ...again, why: `the product is at fault again after a fix: ${report.cause}` })
    : askUser(facts, after, ending, {
        ...again,
        why: `the product is at fault again after a decision: ${report.cause}`,
      });
}

function askTechLead(facts: CardFacts, before: Counters, ending: Ending, undecided: Undecided): Decision {
  const { comment, counters } = raiseToExpert(facts, before, undecided, { decider: 'tech-lead', findings: [] });
  return precededBy([comment], pauseOrTakeNextAction(facts, counters, ending));
}

function askUser(facts: CardFacts, before: Counters, ending: Ending, undecided: Undecided): Decision {
  const { blocked, fix, counters } = raiseToUser(before, undecided, {
    fixers: [undecided.fix.role],
    openResults: [],
  });
  return pausedBefore(ending, block(facts, counters, blocked, fix));
}

function whyNoEngineer(facts: CardFacts, { waiting }: Counters): string | null {
  if (isDocsOnly(facts)) return `this Chore is ${DOCS_ONLY}`;
  if (facts.plan === null) return 'the card has no plan yet';
  return waiting.length > 1 ? 'another role is waiting for an answer' : null;
}

function fixFor(
  facts: CardFacts,
  counters: Counters,
  about: About,
  report: Report,
): { fix: Waiting; counters: Counters } {
  const stuck = counters.waiting.at(-1);
  const after = { ...counters, waiting: counters.waiting.slice(0, -1) };
  if (stuck?.session.role === 'engineer') return { fix: withFault(stuck, report), counters: after };
  const fix = firstStart(planFix(facts, about, report));
  if (stuck === undefined) return { fix, counters: after };
  const answersForLater = [...counters.answersForLater, ...answersOf(stuck.session)];
  return { fix, counters: { ...after, answersForLater } };
}

function withFault(stuck: Waiting, report: Report): Waiting {
  const { session, savedCommit } = stuck;
  const { task, round, restarts } = session;
  const fault: FaultRestart = { ...faultFor(task, round, report), savedCommit };
  return firstStart({ ...session, restarts: [...restarts, fault] });
}

function planFix(facts: CardFacts, { task }: About, report: Report): SessionPlan {
  const work = facts.plan?.find(({ n }) => n === task) ?? task;
  return planEngineer(facts, work, (round) => faultFor(task, round, report), 'The product is at fault.');
}

function faultFor(task: TaskRef, round: number, { cause, evidence }: Report): FaultNote {
  const about = { role: null, task, round };
  return { from: 'investigator', to: 'engineer', about, reason: 'fault-found', cause, evidence };
}

function askForDecision(
  facts: CardFacts,
  counters: Counters,
  { ending, note: { about }, handoff }: Reported,
  { cause }: Report,
): Decision {
  const decider = deciderOf(handoff);
  const obstacle = whyCannotAsk(counters.waiting, decider);
  if (obstacle !== null) {
    const why = [`A decision is needed: ${cause}`, redirectedToUser(decider, obstacle)];
    const options = [`${COMMENT_AN_ANSWER} with your decision`, 'move the card to Ready to have it tried once more'];
    return pausedBefore(ending, block(facts, counters, fromWatcher(about, why, options), null));
  }
  const expert = planDecider(facts, decider, { about, why: cause, findings: [] });
  const after = { ...counters, waiting: [...counters.waiting, firstStart(expert)] };
  return precededBy([askedToDecide(decider, cause)], pauseOrTakeNextAction(facts, after, ending));
}
