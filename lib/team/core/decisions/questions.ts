import { itemsOf, QUESTION } from '../handoff-lines.ts';
import { expectedAbout, taskText } from '../header.ts';
import { valueOrListLines } from '../line-parts.ts';
import { EXPERTS, type Expert } from '../may-ask.ts';
import { ANSWER, type NoteToAnswer } from '../roles/answer.ts';
import { ROLE_NAMES, type DoneHandoff, type Note, type QuestionHandoff, type TaskRef } from '../types.ts';
import { precededBy } from './build-decision.ts';
import { answeredComment, askedComment, blockedFrom } from './display.ts';
import { waitingAfter, type Ending } from './how-session-ended.ts';
import { withDecisionKept } from './loop-decisions.ts';
import { block } from './next-action.ts';
import { pauseOrTakeNextAction, pausedBefore } from './pause-or-next-action.ts';
import { planSession } from './session-plans.ts';
import type { CardFacts, Counters, Decision, TeamSettings, UnreadAnswer, Waiting } from './types.ts';
import { COMMENT_AN_ANSWER } from './user-moves.ts';
import { firstStart } from './waiting-sessions.ts';

type Asked = { ending: Ending; handoff: QuestionHandoff };
type Answered = { ending: Ending; note: NoteToAnswer; handoff: DoneHandoff };

const MOST_HOPS = 2;

export function ask(facts: CardFacts, counters: Counters, asked: Asked, settings: TeamSettings): Decision {
  const { ending, handoff } = asked;
  const { session } = ending;
  const expert = EXPERTS.find((role) => role === handoff.to);
  if (expert === undefined) return askUser(facts, counters, asked, []);
  const about = expectedAbout(session, session.note);
  const obstacle = whyNotTheExpert(counters, expert, about.task, settings);
  if (obstacle !== null) {
    const redirected = `This was for the ${ROLE_NAMES[expert]}, but ${obstacle}, so it comes to you.`;
    return askUser(facts, counters, asked, [redirected]);
  }
  const { questions } = handoff;
  const note: Note = { from: session.role, to: expert, about, reason: 'question', questions };
  const plan = planSession(facts, expert, () => note, `The ${ROLE_NAMES[session.role]} asked a question.`);
  const after = {
    ...counters,
    questions: withOneMore(counters.questions, about.task),
    waiting: [...counters.waiting, askerOf(asked), firstStart(plan)],
  };
  return precededBy([askedComment(session.role, expert, questions)], pauseOrTakeNextAction(facts, after, ending));
}

export function bringAnswer(facts: CardFacts, counters: Counters, { ending, note, handoff }: Answered): Decision {
  const { role, fields } = handoff;
  const answer = itemsOf(fields[ANSWER.key] ?? fields.recommendation).join(' ');
  const isQuestion = note.reason === 'question';
  const unread: UnreadAnswer = { from: role, questions: isQuestion ? note.questions : [note.why], answer };
  const asker = isQuestion ? note.from : (note.about.role ?? note.from);
  const after = { ...withDecisionKept(counters, unread), unreadAnswers: [...counters.unreadAnswers, unread] };
  return precededBy([answeredComment(role, asker, answer)], pauseOrTakeNextAction(facts, after, ending));
}

function askUser(facts: CardFacts, counters: Counters, asked: Asked, redirected: readonly string[]): Decision {
  const { ending, handoff } = asked;
  const { role, note } = ending.session;
  const { questions } = handoff;
  const why = [...valueOrListLines(QUESTION, questions), ...redirected];
  const options = [`${COMMENT_AN_ANSWER} with your answer`];
  const blocked = blockedFrom(role, expectedAbout(ending.session, note), why, options);
  const { actions, counters: after } = block(facts, counters, blocked, askerOf(asked));
  // The question may have options of its own, so "Answer: A" must not be read as one of the note's.
  return pausedBefore(ending, { actions, counters: { ...after, askedUser: questions } });
}

function askerOf({ ending, handoff }: Asked): Waiting {
  const because = `it got no answer to: ${handoff.questions.join(' ')}`;
  return { ...waitingAfter(ending), because, openQuestions: handoff.questions };
}

function whyNotTheExpert(
  { waiting, questions }: Counters,
  expert: Expert,
  task: TaskRef,
  { questionsPerTask, questionsPerCard }: TeamSettings,
): string | null {
  if (waiting.some(({ session }) => session.role === expert))
    return `the ${ROLE_NAMES[expert]} is itself waiting for an answer`;
  if (waiting.length >= MOST_HOPS) return `${waiting.length} roles are already waiting for an answer`;
  const cap = task === 'card' ? questionsPerCard : questionsPerTask;
  const asked = questionsAbout(questions, task);
  return asked >= cap ? `${asked} questions about ${taskText(task)} were already asked` : null;
}

function questionsAbout({ card, tasks }: Counters['questions'], task: TaskRef): number {
  return task === 'card' ? card : (tasks[task] ?? 0);
}

function withOneMore(questions: Counters['questions'], task: TaskRef): Counters['questions'] {
  const count = questionsAbout(questions, task) + 1;
  return task === 'card'
    ? { ...questions, card: count }
    : { ...questions, tasks: { ...questions.tasks, [task]: count } };
}
