import { taskText } from '../header.ts';
import { lookOf } from '../roles/investigator.ts';
import { ROLE_NAMES, type Note } from '../types.ts';
import { precededBy, wait } from './build-decision.ts';
import { costLines } from './display.ts';
import { isHandoff, type Ending } from './how-session-ended.ts';
import { startLook } from './next-action.ts';
import { pausedBefore } from './pause-or-next-action.ts';
import { aboutSession } from './raise-decision.ts';
import { planSession } from './session-plans.ts';
import { stopRunning } from './stop-session.ts';
import type { Action, CardFacts, Counters, Decision, EventOf, EventSituation, Session } from './types.ts';

type Seen = { counters: Counters; saw: string; stopBecause: string | null };

const MOST_LOOKS_WITHOUT_PROGRESS = 3;

export function lookAtQuiet({ facts, counters, event, settings }: EventSituation<EventOf<'quiet'>>): Decision {
  const { running, looking, stopping } = counters;
  const { minutes, runningNow, log } = event;
  if (running === null) return wait(counters, 'No session is running on this card.');
  if (stopping !== null) return wait(counters, 'The quiet session is already being stopped.');
  if (looking !== null) return wait(counters, 'The Investigator is already looking at the quiet session.');
  if (minutes < settings.quietMinutes)
    return wait(counters, `Quiet for ${minutes} minutes, and a look starts at ${settings.quietMinutes}.`);
  const note: Note = {
    from: 'watcher',
    to: 'investigator',
    about: aboutSession(running),
    reason: 'quiet-session',
    quietMinutes: minutes,
    runningNow,
    log,
    lastLook: counters.lastLook,
  };
  const reason = `The ${ROLE_NAMES[running.role]} has been quiet for ${minutes} minutes.`;
  return startLook(
    facts,
    counters,
    running,
    planSession(facts, 'investigator', () => note, reason),
  );
}

export function actOnLook(facts: CardFacts, before: Counters, ending: Ending): Decision {
  const { running, limitSaid } = before;
  const counters = { ...before, limitSaid: ending.pauseCause !== null };
  if (running === null) return wait(counters, 'The session that was looked at has ended.');
  const seen = whatWasSeen(counters, ending);
  if (seen === null) {
    const comments = limitSaid ? [] : [lookComment(facts, running, ending, `the look ${ending.how}`)];
    return precededBy(comments, pausedBefore(ending, leftAlone(counters, running)));
  }
  const comment = lookComment(facts, running, ending, seen.saw);
  return precededBy([comment], pausedBefore(ending, stopOrLeaveAlone(seen, running)));
}

function whatWasSeen(counters: Counters, ending: Ending): Seen | null {
  const { result } = ending.event;
  if (!isHandoff(result) || result.kind !== 'done')
    return ending.pauseCause === null ? withoutProgress(counters, `the look failed: ${ending.how}`) : null;
  const { state, cause } = lookOf(result);
  switch (state) {
    case 'stuck':
      return { counters, saw: `stuck, so it is stopped: ${cause}`, stopBecause: cause };
    case 'moving':
      return {
        counters: { ...counters, looksWithoutProgress: 0, lastLook: cause },
        saw: `still running, with progress: ${cause}`,
        stopBecause: null,
      };
    case 'not-moving':
      return withoutProgress(counters, cause);
  }
}

function withoutProgress(before: Counters, cause: string): Seen {
  const looks = before.looksWithoutProgress + 1;
  const counters = { ...before, looksWithoutProgress: looks, lastLook: cause };
  if (looks <= MOST_LOOKS_WITHOUT_PROGRESS) {
    const count = `${looks} of ${MOST_LOOKS_WITHOUT_PROGRESS}`;
    return { counters, saw: `still running, no progress (${count}): ${cause}`, stopBecause: null };
  }
  const tooMany = `no progress in ${looks} looks in a row`;
  return { counters, saw: `${tooMany}, so it is stopped: ${cause}`, stopBecause: `it made ${tooMany}: ${cause}` };
}

function stopOrLeaveAlone({ counters, stopBecause }: Seen, running: Session): Decision {
  if (stopBecause === null) return leftAlone(counters, running);
  const stopped = stopRunning(counters, { because: stopBecause, isStuck: true });
  return precededBy(stopped.actions, wait(stopped.counters, `The ${ROLE_NAMES[running.role]} is being stopped.`));
}

function leftAlone(counters: Counters, { role }: Session): Decision {
  return wait(counters, `The ${ROLE_NAMES[role]} is left to go on.`);
}

function lookComment(facts: CardFacts, { role, task }: Session, { session, event }: Ending, saw: string): Action {
  const looked = `Investigator looked at the ${ROLE_NAMES[role]} (${taskText(task)}): ${saw}`;
  return { kind: 'comment', text: [looked, ...costLines(session, event.costUsd, facts.costUsd)].join('\n') };
}
