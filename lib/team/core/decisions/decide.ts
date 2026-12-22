import { continueAfterMerge, takeAnswer, takeUpCard } from './board-events.ts';
import { blockWithNoRule } from './next-action.ts';
import { endSession } from './session-end.ts';
import type { CardFacts, Counters, Decision, Event, EventOf, EventSituation, TeamSettings } from './types.ts';

type Handlers = { [K in Event['kind']]: (situation: EventSituation<EventOf<K>>) => Decision };

const HANDLERS: Handlers = {
  claimed: takeUpCard,
  'moved-to-ready': takeUpCard,
  answered: takeAnswer,
  parked: blockUnhandled,
  closed: blockUnhandled,
  'session-ended': endSession,
  quiet: blockUnhandled,
  'base-merged': continueAfterMerge,
  conflict: blockUnhandled,
  'land-failed': blockUnhandled,
  'ci-failed': blockUnhandled,
  'changes-requested': blockUnhandled,
};

export function decide(facts: CardFacts, counters: Counters, event: Event, settings: TeamSettings): Decision {
  const situation = { facts, counters, event, settings };
  return Object.hasOwn(HANDLERS, event.kind) ? handle(event.kind, situation) : blockUnhandled(situation);
}

function handle<K extends Event['kind']>(kind: K, situation: EventSituation<EventOf<K>>): Decision {
  return HANDLERS[kind](situation);
}

function blockUnhandled({ facts, counters, event }: EventSituation<Event>): Decision {
  return blockWithNoRule(facts, counters, { event: event.kind, why: 'nothing handles this event', about: null });
}
