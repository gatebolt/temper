import { routeIn } from './built-as.ts';
import { isFailing, isLater, lastFailureToFix, lastRound, roundsOf, type CardEvent } from './history.ts';
import { hasSince, judgeOf, streakOf, whatNow, type Judge } from './loops.ts';
import { cardStep, NO_NOTE, type RoleStep } from './role-step.ts';
import { fixNote, ownFindingsNote, whatFailedAgain, whatWasTriedIn, type AskUser } from './step-notes.ts';

type Events = readonly CardEvent[];

const CODE_IS_NEEDED = 'The Tech writer needs a change in code, and this card is docs-only';

export function mustChangeDocs(events: Events): boolean {
  const hasWritten = roundsOf(events, 'tech-writer', 'card').some(({ round }) =>
    Array.isArray(round.handoff.fields.docs),
  );
  return routeIn(events) === 'docs-only' && !hasWritten;
}

// Null: the Tech writer is done, and temper's own steps, the Check and landing come next.
export function docsOnlyStep(events: Events): RoleStep | AskUser | null {
  const written = lastRound(events, 'tech-writer', 'card');
  if (written === null) return cardStep(events, 'tech-writer', NO_NOTE);
  const failure = lastFailureToFix(events, 'card');
  if (failure !== null && isLater(failure, written)) {
    const judge = judgeOf(failure.event);
    if (whatNow(events, judge, 'card') === 'ask-user') return askAfterFailures(events, judge);
    return cardStep(events, 'tech-writer', (round) => fixNote(failure.event, 'tech-writer', round));
  }
  const last = written.round.handoff;
  if (!isFailing(last)) return null;
  const hasUserSpoken = hasSince(events, written.at, 'user-answered') || hasSince(events, written.at, 'retried');
  return hasUserSpoken
    ? cardStep(events, 'tech-writer', (round) => ownFindingsNote(last, round))
    : askAboutCode(events);
}

function askAfterFailures(events: Events, judge: Judge): AskUser {
  const streak = streakOf(events, judge, 'card');
  return { kind: 'ask-user', what: whatFailedAgain(streak), tried: whatWasTriedIn(streak), needsCode: false };
}

function askAboutCode(events: Events): AskUser {
  const tried = whatWasTriedIn(streakOf(events, 'tech-writer', 'card'));
  return { kind: 'ask-user', what: CODE_IS_NEEDED, tried, needsCode: true };
}
