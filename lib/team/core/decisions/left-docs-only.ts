import { asSentence } from '../line-format.ts';
import { atLineStart, partyInWords } from '../parties.ts';
import type { Party } from '../types.ts';
import { hasLeftDocsOnly, routeStartedAt } from './built-as.ts';
import { commentsToRead } from './comment-round.ts';
import { isLater, lastFailureToFix, lastRound, type CardEvent } from './history.ts';
import { unfinishedRounds, type Answer, type Open } from './questions.ts';
import { failedTry } from './step-notes.ts';

type Events = readonly CardEvent[];

// What stood open when the user took `docs-only` off, and what was answered in a round that never ended. Null: they never
// did.
export function leftOpenIn(events: Events): readonly string[] | null {
  if (!hasLeftDocsOnly(events)) return null;
  const before = events.slice(0, routeStartedAt(events));
  return [...questionsIn(before), ...failureIn(before), ...commentsIn(before)];
}

// A round that ended is not here, as its report has what came of its answers.
function questionsIn(events: Events): string[] {
  return unfinishedRounds(events).flatMap(({ answers, question }) => [
    ...answers.flatMap(answerLine),
    ...openQuestionLines(question),
  ]);
}

function answerLine({ askedBy, questions, from, answer, notes }: Answer): string[] {
  if (questions === null) return answer === null ? [] : [`${named(from)} said: ${answer}`];
  if (askedBy === null) return [];
  const asked = asSentence(`${named(askedBy)} asked: ${questions.join(' ')}`);
  const answered = `${from === 'user' ? 'Answer' : `${named(from)} answered`}: ${answer ?? 'none'}`;
  return [notes === null ? `${asked} ${answered}` : `${asked} ${asSentence(answered)} Notes: ${notes}`];
}

function openQuestionLines(question: Open | null): string[] {
  if (question === null || !('handoff' in question) || question.handoff === null) return [];
  const { role, questions } = question.handoff;
  return questions.map((text) => `${named(role)} asked: ${text}`);
}

function named(party: Party): string {
  return party === 'user' ? 'The user' : atLineStart(partyInWords(party));
}

function failureIn(events: Events): string[] {
  const failure = lastFailureToFix(events, 'card', () => []);
  if (failure === null || isLater(lastRound(events, 'tech-writer', 'card'), failure)) return [];
  return [failedTry(failure.event).text];
}

function commentsIn(events: Events): string[] {
  return (commentsToRead(events) ?? []).map(({ author, text }) => `${author} on the pull request: ${text}`);
}
