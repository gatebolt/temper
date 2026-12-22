import { expectedAbout } from '../header.ts';
import type { Expert } from '../may-ask.ts';
import { ATTEMPTS, ROLE_NAMES, type NoteHeader, type Restart, type ReviewRange, type Role } from '../types.ts';
import { precededBy } from './build-decision.ts';
import { isDocsOnly } from './pipeline.ts';
import { aboutSession } from './session-plans.ts';
import type {
  Action,
  AnswerRestart,
  CardFacts,
  Counters,
  Decision,
  SessionPlan,
  UnreadAnswer,
  Waiting,
} from './types.ts';

const DOCS_ONLY_TEAM: readonly Role[] = ['tech-writer', 'check'];
const MOST_HOPS = 2;
const ANSWERED_BELOW = 'it asked a question, which is answered below';

export function planAgain(facts: CardFacts, counters: Counters, waiting: Waiting): SessionPlan {
  const { session } = waiting;
  const restarts = [...session.restarts.filter(isPartOfTheJob), ...whyItStartsAgain(waiting, counters)];
  const reviewRange = session.reviewRange && endingAt(facts.headCommit, session.reviewRange);
  return { ...session, restarts, reviewRange };
}

export function firstStart(session: SessionPlan): Waiting {
  return { session, because: session.reason, restartAs: null, openQuestions: [], savedCommit: null };
}

export function firstStartAfterAnswer(
  session: SessionPlan,
  because: string,
  openQuestions: readonly string[],
): Waiting {
  return { session, because, restartAs: 'retry', openQuestions, savedCommit: null };
}

export function answersFor(session: SessionPlan, answers: readonly UnreadAnswer[]): Restart[] {
  const about = expectedAbout(session, session.note);
  return answers.map((answer) => ({ ...answer, reason: 'answer', to: session.role, about }));
}

// Without a plan, these were started for docs only, so the whole team starts from the design instead.
export function withoutDocsOnlyTeam(facts: CardFacts, counters: Counters): Counters {
  if (isDocsOnly(facts) || facts.plan !== null) return counters;
  const dropped = counters.waiting.filter(({ session }) => DOCS_ONLY_TEAM.includes(session.role));
  if (dropped.length === 0) return counters;
  const answers = dropped.flatMap(({ session }) => answersOf(session));
  return {
    ...withoutWaiting(counters, dropped),
    failures: [],
    unreadAnswers: [...answers, ...counters.unreadAnswers],
  };
}

export function withoutWaiting(counters: Counters, dropped: readonly Waiting[]): Counters {
  const openAgain = dropped.flatMap(({ session }) => session.changeRequests ?? []).map(({ id }) => id);
  return {
    ...counters,
    waiting: counters.waiting.filter((waiting) => !dropped.includes(waiting)),
    handledChangeRequests: counters.handledChangeRequests.filter((id) => !openAgain.includes(id)),
  };
}

export function answersOf({ restarts }: SessionPlan): AnswerRestart[] {
  return restarts.filter(isAnswer);
}

// A fault is work to do, so it stays next to the note, below what only explains.
export function withFaultsLast(restarts: readonly Restart[]): Restart[] {
  return [...restarts.filter((restart) => !isFault(restart)), ...restarts.filter(isFault)];
}

export function lastSavedCommit({ restarts }: SessionPlan): string | null {
  const oldestFirst = [...restarts.filter(isFault), ...restarts.filter((restart) => !isFault(restart))];
  return oldestFirst.map(savedCommitOf).findLast((commit) => commit !== null) ?? null;
}

function savedCommitOf(restart: Restart): string | null {
  return restart.reason === 'answer' ? null : restart.savedCommit;
}

export function isKeptFor({ to, about }: AnswerRestart, { role, task }: SessionPlan): boolean {
  return to === role && about.task === task;
}

// The last of these is the role that asks.
export function whyCannotAsk(waiting: readonly Waiting[], expert: Expert): string | null {
  if (waiting.some(({ session }) => session.role === expert))
    return `the ${ROLE_NAMES[expert]} is itself waiting for an answer`;
  return waiting.length > MOST_HOPS ? `${waiting.length - 1} roles are already waiting for an answer` : null;
}

export function withAnswersSetAside(counters: Counters, decide: (counters: Counters) => Decision): Decision {
  const { waiting, unreadAnswers } = counters;
  if (waiting.length > 0) return decide(counters);
  const comments = unreadAnswers.map(({ from, answer }): Action => {
    return { kind: 'comment', text: `No role was waiting for the ${from}'s answer: ${answer}` };
  });
  return precededBy(comments, decide({ ...counters, unreadAnswers: [] }));
}

function isPartOfTheJob(restart: Restart): boolean {
  return isAnswer(restart) || isFault(restart);
}

function isFault({ reason }: Restart): boolean {
  return reason === 'fault-found';
}

function isAnswer(restart: Restart): restart is AnswerRestart {
  return restart.reason === 'answer';
}

function whyItStartsAgain(waiting: Waiting, { unreadAnswers, failures }: Counters): Restart[] {
  const { restartAs, openQuestions } = waiting;
  if (restartAs === null) return [];
  if (!areAnswered(openQuestions, unreadAnswers)) return [retry(waiting, restartAs, failures)];
  return waiting.savedCommit === null ? [] : [retry({ ...waiting, because: ANSWERED_BELOW }, restartAs, failures)];
}

function areAnswered(openQuestions: readonly string[], answers: readonly UnreadAnswer[]): boolean {
  return openQuestions.length > 0 && answers.some(({ questions }) => asksTheSame(questions, openQuestions));
}

export function asksTheSame(questions: readonly string[], others: readonly string[]): boolean {
  return questions.length === others.length && questions.every((question, at) => question === others[at]);
}

function retry(
  { session, because, savedCommit }: Waiting,
  reason: NonNullable<Waiting['restartAs']>,
  failures: readonly string[],
): Restart {
  const header: NoteHeader = { from: 'watcher', to: session.role, about: aboutSession(session) };
  const attempt = ATTEMPTS[Math.min(failures.length, ATTEMPTS.length - 1)];
  return { ...header, reason, attempt, why: because, savedCommit };
}

function endingAt(headCommit: string, range: ReviewRange): ReviewRange {
  const [startCommit] = range.split('..');
  return `${startCommit}..${headCommit}`;
}
