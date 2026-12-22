import { continueAfterMerge, takeAnswer, takeUpCard } from './board-events.ts';
import { wait } from './build-decision.ts';
import { blockWithNoRule } from './next-action.ts';
import { endSession } from './session-end.ts';
import type { CardFacts, Counters, Decision, Event, EventOf, EventSituation, TeamSettings } from './types.ts';

type Handler<E extends Event> = (situation: EventSituation<E>) => Decision;
type Handlers = { [K in Event['kind']]: Handler<EventOf<K>> };

const HANDLERS: Handlers = {
  claimed: unlessFinished(takeUpCard),
  'moved-to-ready': unlessFinished(takeUpCard),
  answered: unlessFinished(takeAnswer),
  parked: unlessFinished(blockUnhandled),
  closed: unlessFinished(blockUnhandled),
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

function unlessFinished<E extends Event>(handler: Handler<E>): Handler<E> {
  return (situation) =>
    situation.counters.closed ? wait(situation.counters, 'This card is finished.') : handler(situation);
}

function blockUnhandled({ facts, counters, event }: EventSituation<Event>): Decision {
  return blockWithNoRule(facts, counters, { event: event.kind, why: 'nothing handles this event', about: null });
}
