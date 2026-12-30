import { atLineStart, partyInWords } from '../parties.ts';
import { hasLeftDocsOnly, routeStartedAt } from './built-as.ts';
import { commentsToRead } from './comment-round.ts';
import { isLater, lastFailureToFix, lastRound, type CardEvent } from './history.ts';
import { talkIn } from './questions.ts';
import { failedTry } from './step-notes.ts';

type Events = readonly CardEvent[];

// What stood open when the user took `docs-only` off. Null: they never did.
export function leftOpenIn(events: Events): readonly string[] | null {
  if (!hasLeftDocsOnly(events)) return null;
  const before = events.slice(0, routeStartedAt(events));
  return [...questionsIn(before), ...failureIn(before), ...commentsIn(before)];
}

function questionsIn(events: Events): string[] {
  const { open } = talkIn(events);
  if (open === null || !('handoff' in open) || open.handoff === null) return [];
  const { role, questions } = open.handoff;
  return questions.map((question) => `${atLineStart(partyInWords(role))} asked: ${question}`);
}

function failureIn(events: Events): string[] {
  const failure = lastFailureToFix(events, 'card');
  if (failure === null || isLater(lastRound(events, 'tech-writer', 'card'), failure)) return [];
  return [failedTry(failure.event).text];
}

function commentsIn(events: Events): string[] {
  return (commentsToRead(events) ?? []).map(({ author, text }) => `${author} on the pull request: ${text}`);
}
