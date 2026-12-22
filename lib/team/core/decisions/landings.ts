import type { Role } from '../types.ts';
import { precededBy, wait } from './build-decision.ts';
import { firstUpper, fromWatcher, questionOf, readyToLandOff } from './display.ts';
import { withoutLoops } from './loop-decisions.ts';
import { block, blockedAtCostLimit, nextAction } from './next-action.ts';
import { isDocsOnly, noOneChangesCode } from './pipeline.ts';
import { raiseToExpert, raiseToUser, type Undecided } from './raise-decision.ts';
import { planEngineer, planSession } from './session-plans.ts';
import { changesNote, landingNote, type NoteForRound } from './step-notes.ts';
import type {
  CardFacts,
  ChangeRequest,
  Counters,
  Decision,
  EventOf,
  EventSituation,
  LandingFailure,
  LoopKey,
  SessionPlan,
} from './types.ts';
import { firstStart, firstStartAfterAnswer } from './waiting-sessions.ts';
import { whyNothingStarts } from './why-nothing-starts.ts';

type ToFix = {
  what: string;
  details: string;
  noteTo: (role: Role) => NoteForRound;
  changeRequests: readonly ChangeRequest[];
  loopsToForget: readonly LoopKey[];
};
// What cannot start is not kept, since the watcher sends its event again while it is true.
type StartFix = (fix: SessionPlan) => Decision;

export function fixLanding({ facts, counters, event }: EventSituation<LandingFailure>): Decision {
  const toFix = {
    ...whatFailed(facts, event),
    noteTo: (role: Role) => landingNote(event, role),
    changeRequests: [],
    loopsToForget: [],
  };
  return sendBack(facts, counters, toFix, (fix) => fixOrRaise(facts, counters, fix, problemOf(toFix)));
}

export function makeChanges({ facts, counters, event }: EventSituation<EventOf<'changes-requested'>>): Decision {
  const ids = event.requests.map(({ id }) => id);
  const [first, ...rest] = event.requests.filter(
    ({ id }, at) => ids.indexOf(id) === at && !counters.handledChangeRequests.includes(id),
  );
  if (first === undefined) return wait(counters, 'Every one of these change requests is handled already.');
  const changeRequests: [ChangeRequest, ...ChangeRequest[]] = [first, ...rest];
  const toFix: ToFix = {
    what: 'the user asked for changes',
    details: changeRequests.map(({ text }) => text).join('; '),
    noteTo: (role: Role) => changesNote(changeRequests, role),
    changeRequests,
    loopsToForget: ['landing'],
  };
  return sendBack(
    facts,
    counters,
    toFix,
    (fix) =>
      blockedAtCostLimit(facts, counters, fix) ??
      nextAction(facts, { ...withoutLoops(counters, toFix.loopsToForget), waiting: [firstStart(fix)] }),
  );
}

function whatFailed({ base }: CardFacts, event: LandingFailure): Pick<ToFix, 'what' | 'details'> {
  switch (event.kind) {
    case 'conflict':
      return { what: `the branch conflicts with ${base}`, details: event.files.join(', ') };
    case 'land-failed':
      return { what: 'landing failed', details: event.detail };
    case 'ci-failed':
      return { what: 'CI failed', details: event.log };
  }
}

function problemOf({ what, details }: ToFix): string {
  return `${what}: ${details}`;
}

function sendBack(facts: CardFacts, counters: Counters, toFix: ToFix, startFix: StartFix): Decision {
  const obstacle = whyNothingStarts(facts, counters);
  return precededBy(
    readyToLandOff(facts),
    obstacle === null ? startOrAskUser(facts, counters, toFix, startFix) : wait(counters, obstacle),
  );
}

function startOrAskUser(facts: CardFacts, counters: Counters, toFix: ToFix, startFix: StartFix): Decision {
  const { what, noteTo, changeRequests, loopsToForget } = toFix;
  const reasonToStart = `${firstUpper(what)}.`;
  if (!isDocsOnly(facts))
    return startFix({ ...planEngineer(facts, 'card', noteTo('engineer'), reasonToStart), changeRequests });
  const { reason, options } = noOneChangesCode(firstUpper(problemOf(toFix)));
  const blocked = fromWatcher(null, [reason], options);
  const fix = { ...planSession(facts, 'tech-writer', noteTo('tech-writer'), reasonToStart), changeRequests };
  const waiting = firstStartAfterAnswer(fix, reason, questionOf(blocked));
  return block(facts, withoutLoops(counters, loopsToForget), blocked, waiting);
}

function fixOrRaise(facts: CardFacts, before: Counters, fix: SessionPlan, problem: string): Decision {
  const { landingFailures } = before;
  const counters = { ...before, landingFailures: landingFailures + 1 };
  const undecidedAfter = (step: string): Undecided => {
    return { loop: 'landing', fix, why: `the card failed to land again after a ${step}: ${problem}` };
  };
  if (landingFailures > 1) {
    const raised = raiseToUser(counters, undecidedAfter('decision'), { fixers: [fix.role], openResults: [] });
    return block(facts, raised.counters, raised.blocked, raised.fix);
  }
  const tooCostly = blockedAtCostLimit(facts, before, fix);
  if (tooCostly !== null) return tooCostly;
  if (landingFailures === 0) return nextAction(facts, { ...counters, waiting: [firstStart(fix)] });
  const raised = raiseToExpert(facts, counters, undecidedAfter('fix'), { decider: 'tech-lead', findings: [] });
  return precededBy([raised.comment], nextAction(facts, raised.counters));
}
