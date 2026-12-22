import { decision, precededBy } from './build-decision.ts';
import { fromWatcher, roleAtWork, roleLabelChanges } from './display.ts';
import type { Ending } from './how-session-ended.ts';
import { block, nextAction } from './next-action.ts';
import type { ActionOf, CardFacts, Counters, Decision, Session, SessionEnd } from './types.ts';

type Pause = ActionOf<'pause'>;

export function pauseOrTakeNextAction(facts: CardFacts, counters: Counters, ending: Ending): Decision {
  const pause = pauseAfter(ending);
  return pause === null ? nextAction(facts, counters) : pauseWatcher(facts, counters, pause, ending);
}

export function pausedBefore(ending: Ending, decided: Decision): Decision {
  const pause = pauseAfter(ending);
  return pause === null ? decided : precededBy([pause], decided);
}

function pauseAfter({ session, event, pauseCause }: Ending): Pause | null {
  if (pauseCause === null) return null;
  return { kind: 'pause', until: resetTimeOf(event.end), reason: `${roleAtWork(session)} ${pauseCause}.` };
}

function pauseWatcher(facts: CardFacts, counters: Counters, pause: Pause, ending: Ending): Decision {
  const needsUser = ending.event.end.kind === 'no-access' && !counters.onHold;
  return needsUser
    ? precededBy([pause], blockForNoAccess(facts, counters, pause, ending.session))
    : decision(roleLabelChanges(facts, null), pause, counters);
}

function blockForNoAccess(
  facts: CardFacts,
  counters: Counters,
  { reason }: Pause,
  { role, task, round }: Session,
): Decision {
  const options = ['log in again or fix the account, then move the card to Ready'];
  return block(facts, counters, fromWatcher({ role, task, round }, [reason], options), null);
}

function resetTimeOf(end: SessionEnd): number | null {
  return end.kind === 'usage-limit' ? end.resetsAt : null;
}
