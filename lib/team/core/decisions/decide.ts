import { closeCard, continueAfterMerge, parkCard, takeAnswer, takeUpCard } from './board-events.ts';
import { wait } from './build-decision.ts';
import { fromWatcher } from './display.ts';
import { fixLanding, makeChanges } from './landings.ts';
import { block } from './next-action.ts';
import { lookAtQuiet } from './quiet-sessions.ts';
import { endSession, withoutSession } from './session-end.ts';
import type { CardFacts, Counters, Decision, Event, EventOf, EventSituation, TeamSettings } from './types.ts';

type Handler<E extends Event> = (situation: EventSituation<E>) => Decision;
type Handlers = { [K in Event['kind']]: Handler<EventOf<K>> };

const HANDLERS: Handlers = {
  claimed: takeUpCard,
  'moved-to-ready': takeUpCard,
  answered: takeAnswer,
  parked: parkCard,
  closed: closeCard,
  'session-ended': endSession,
  quiet: lookAtQuiet,
  'base-merged': continueAfterMerge,
  conflict: fixLanding,
  'land-failed': fixLanding,
  'ci-failed': fixLanding,
  'changes-requested': makeChanges,
};

export function decide(facts: CardFacts, counters: Counters, event: Event, settings: TeamSettings): Decision {
  if (counters.closed) return waitAsOver(counters, event, 'This card is finished.');
  if (counters.split && event.kind !== 'closed')
    return waitAsOver(counters, event, 'This card was split, so its pieces carry on.');
  const situation = { facts, counters, event, settings };
  return Object.hasOwn(HANDLERS, event.kind) ? handle(event.kind, situation) : blockUnhandled(situation);
}

function handle<K extends Event['kind']>(kind: K, situation: EventSituation<EventOf<K>>): Decision {
  return HANDLERS[kind](situation);
}

function waitAsOver(counters: Counters, event: Event, reason: string): Decision {
  const after = event.kind === 'session-ended' ? withoutSession(counters, event.sessionId) : counters;
  return wait(after, reason);
}

function blockUnhandled({ facts, counters, event }: EventSituation<Event>): Decision {
  const why = `decide has no rule for ${event.kind}: nothing handles this event`;
  const blocked = fromWatcher(null, [why], ['look at what happened, then move the card to Ready']);
  return block(facts, counters, blocked, null);
}
