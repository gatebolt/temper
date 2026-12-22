import { ATTEMPTS, type NoteHeader, type Restart, type ReviewRange, type Role } from '../types.ts';
import { isDocsOnly } from './pipeline.ts';
import type { AnswerRestart, CardFacts, Counters, SessionPlan, UnreadAnswer, Waiting } from './types.ts';

const DOCS_ONLY_TEAM: readonly Role[] = ['tech-writer', 'check'];

export function planAgain(facts: CardFacts, counters: Counters, waiting: Waiting): SessionPlan {
  const { session } = waiting;
  const answers = session.restarts.filter(isAnswer);
  const restarts = isFreshlyAnswered(counters) ? answers : [...answers, retry(waiting, counters.failures)];
  const reviewRange = session.reviewRange && endingAt(facts.headCommit, session.reviewRange);
  return { ...session, restarts, reviewRange };
}

export function answersFor({ role, task, round }: SessionPlan, answers: readonly UnreadAnswer[]): Restart[] {
  return answers.map((answer) => ({ ...answer, reason: 'answer', to: role, about: { role: null, task, round } }));
}

// Without a plan, these were started for docs only, so the whole team starts from the design instead.
export function withoutDocsOnlyTeam(facts: CardFacts, counters: Counters): Counters {
  if (isDocsOnly(facts) || facts.plan !== null) return counters;
  const dropped = counters.waiting.filter(({ session }) => DOCS_ONLY_TEAM.includes(session.role));
  if (dropped.length === 0) return counters;
  const answers = dropped.flatMap(({ session }) => session.restarts.filter(isAnswer));
  return {
    ...counters,
    failures: [],
    waiting: counters.waiting.filter((waiting) => !dropped.includes(waiting)),
    unreadAnswers: [...answers, ...counters.unreadAnswers],
  };
}

function isAnswer(restart: Restart): restart is AnswerRestart {
  return restart.reason === 'answer';
}

// A try that failed after the answer came in still has to say what went wrong.
function isFreshlyAnswered({ unreadAnswers, failures }: Counters): boolean {
  return unreadAnswers.length > 0 && failures.length === 0;
}

function retry({ session, because, restartAs, savedCommit }: Waiting, failures: readonly string[]): Restart {
  const { role, task, round } = session;
  const header: NoteHeader = { from: 'watcher', to: role, about: { role, task, round } };
  const attempt = ATTEMPTS[Math.min(failures.length, ATTEMPTS.length - 1)];
  return { ...header, reason: restartAs, attempt, why: because, savedCommit };
}

function endingAt(headCommit: string, range: ReviewRange): ReviewRange {
  const [startCommit] = range.split('..');
  return `${startCommit}..${headCommit}`;
}
