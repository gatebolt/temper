import { closeCard, continueAfterMerge, parkCard, takeAnswer, takeUpCard } from './board-events.ts';
import { wait } from './build-decision.ts';
import { blockWithNoRule } from './next-action.ts';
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
  conflict: blockUnhandled,
  'land-failed': blockUnhandled,
  'ci-failed': blockUnhandled,
  'changes-requested': blockUnhandled,
};

export function decide(facts: CardFacts, counters: Counters, event: Event, settings: TeamSettings): Decision {
  if (counters.closed) return waitAsFinished(counters, event);
  const situation = { facts, counters, event, settings };
  return Object.hasOwn(HANDLERS, event.kind) ? handle(event.kind, situation) : blockUnhandled(situation);
}

function handle<K extends Event['kind']>(kind: K, situation: EventSituation<EventOf<K>>): Decision {
  return HANDLERS[kind](situation);
}

function waitAsFinished(counters: Counters, event: Event): Decision {
  const after = event.kind === 'session-ended' ? withoutSession(counters, event.sessionId) : counters;
  return wait(after, 'This card is finished.');
}

function blockUnhandled({ facts, counters, event }: EventSituation<Event>): Decision {
  return blockWithNoRule(facts, counters, { event: event.kind, why: 'nothing handles this event', about: null });
}
