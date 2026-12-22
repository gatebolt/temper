import { isDocsOnly } from '../../lib/team/core/decisions/pipeline.ts';
import { textOf } from './team-decision.ts';
import { isAnswered, isMovedToReady, usuallyNext } from './team-happenings.ts';
import { after, did, reactionTo, type Happening, type Stop } from './team-stops.ts';

type Move = (stop: Stop) => Happening;

// A docs-only Chore may tell first what no one on it can fix, when it was Blocked for something else.
export function problemWithReady(blocked: Stop): string | null {
  const led = pastOwedNotes(blocked, isMovedToReady);
  if (hasMovedOn(led) || asksForTheChoice(led)) return null;
  const isNew = textOf(led, 'block') !== textOf(blocked, 'block');
  if (isNew && isDocsOnly(blocked.facts) && hasMovedOn(pastOwedNotes(led, isMovedToReady))) return null;
  return `Ready leads to ${JSON.stringify(led.actions)}`;
}

// An answer that was not asked for may lead to one new question first.
export function problemWithAnswer(blocked: Stop, wasOnHold: boolean): string | null {
  const led = pastOwedNotes(blocked, isAnswered);
  if (hasMovedOn(led)) return null;
  const mayAskOnceMore = wasOnHold || isDocsOnly(blocked.facts) || asksForTheChoice(led);
  if (mayAskOnceMore && hasMovedOn(pastOwedNotes(led, isAnswered))) return null;
  return `the answer leads to ${JSON.stringify(led.actions)}`;
}

function pastOwedNotes(blocked: Stop, move: Move): Stop {
  const { length } = blocked.counters.owedToUser;
  const led = whereItLeads(blocked, move);
  return hasMovedOn(led) || led.counters.owedToUser.length >= length ? led : pastOwedNotes(led, move);
}

// A session that was stopped has to end first, and the base has to be merged before QA.
function whereItLeads(blocked: Stop, move: Move): Stop {
  let stop = after(reactionTo(blocked, move(blocked)));
  while (!stop.counters.onHold && !hasMovedOn(stop)) {
    const next = usuallyNext(stop);
    if (next === null || next.event.kind === 'claimed') break;
    stop = after(reactionTo(stop, next));
  }
  return stop;
}

function hasMovedOn(stop: Stop): boolean {
  return did(stop, 'start', 'ready-to-land', 'split', 'done');
}

function asksForTheChoice({ facts, actions }: Stop): boolean {
  return facts.type === 'spike' && /^from: researcher$[^]*^options:$/m.test(textOf({ actions }, 'block'));
}
