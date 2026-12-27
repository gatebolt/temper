import { partyInWords, roleAtWork, taskText } from '../parties.ts';
import type {
  About,
  Answered,
  DoneHandoff,
  HandoffName,
  Note,
  Party,
  QuestionHandoff,
  Questions,
  TaskRef,
} from '../types.ts';
import type { CardEvent, RoundSoFar } from './history.ts';

const EXPERTS = ['architect', 'tech-lead', 'researcher'] as const;
const MOST_HOPS = 2;
const MOST_QUESTIONS = 3;

export type Expert = (typeof EXPERTS)[number];
type Worker = Pick<HandoffName, 'role' | 'task' | 'round'>;
// Who hears it is known only from the next step, as a card can stop between two roles.
type Reply = Pick<Answered, 'from' | 'questions' | 'answer' | 'notes'>;
type ExpertAnswer = { answer: string; notes: string | null };
// What the role that goes on brings with it. `asker` is null when that role has asked nothing in its round.
type RoundAtWork = { asker: Worker | null; replies: readonly Reply[]; soFar: RoundSoFar | null };
type Waiting = { question: OpenQuestion; asking: RoundAtWork };
type WorkEvent = Exclude<CardEvent, { kind: 'asked' | 'answered' | 'user-answered' | 'retried' }>;
type State = { waiting: readonly Waiting[]; goingOn: RoundAtWork; askedAbout: readonly TaskRef[] };

export type OpenQuestion = { handoff: QuestionHandoff; askedOf: Expert | 'user'; whyUser: string | null };
export type Talk = RoundAtWork & { open: OpenQuestion | null };

const NEW_ROUND: RoundAtWork = { asker: null, replies: [], soFar: null };

export function talkIn(events: readonly CardEvent[]): Talk {
  const start: State = { waiting: [], goingOn: NEW_ROUND, askedAbout: [] };
  const { waiting, goingOn } = events.reduce(stateAfter, start);
  return { ...goingOn, open: waiting.at(-1)?.question ?? null };
}

export function questionNote({ role, task, round, questions }: QuestionHandoff, expert: Expert): Note {
  const about: About = { role, task, round };
  return { from: role, to: expert, about, reason: 'question', questions: atLeastOne(questions) };
}

export function answersFor(next: Worker, { asker, replies }: Talk): Answered[] {
  const { role, task, round } = next;
  if (asker !== null && !(asker.role === role && asker.task === task && asker.round === round)) {
    throw new Error(`${roleAtWork(asker)} got an answer, but the next step is for another: ${roleAtWork(next)}`);
  }
  return replies.map((reply) => ({ reason: 'answered', ...reply, to: role, about: { role, task, round } }));
}

function stateAfter(state: State, event: CardEvent): State {
  switch (event.kind) {
    case 'asked':
      return afterQuestion(state, event);
    case 'answered':
      return afterExpert(state, event.handoff);
    case 'user-answered':
      return { ...afterUser(state, event.answer), askedAbout: [] };
    case 'retried':
      return afterUser(state, null);
    default:
      return afterWork(state, event);
  }
}

function afterWork(state: State, event: WorkEvent): State {
  switch (event.kind) {
    case 'stopped':
      return { ...state, goingOn: withNewTries({ ...state.goingOn, soFar: event.soFar ?? state.goingOn.soFar }) };
    // temper's own steps end no role's round: the Check gets its answer after the clear-out.
    case 'base-merged':
    case 'scratch-cleared':
    case 'others-committed':
      return state;
    case 'round':
    case 'gate-in-doubt':
      return afterRound(state, event.handoff);
    // What the user asks for starts the count of questions again.
    case 'commented':
      return { ...state, goingOn: NEW_ROUND, askedAbout: [] };
    case 'landing-failed':
    case 'ready-to-merge':
      return { ...state, goingOn: NEW_ROUND };
  }
}

// Only the user brings a stopped card on, and what the user says or puts right must be able to help.
function withNewTries(atWork: RoundAtWork): RoundAtWork {
  return atWork.soFar === null ? atWork : { ...atWork, soFar: { ...atWork.soFar, refusedTries: [] } };
}

function afterQuestion(state: State, { handoff, soFar }: Extract<CardEvent, { kind: 'asked' }>): State {
  const { waiting, goingOn, askedAbout } = state;
  const { role, task, round } = handoff;
  const expected = waiting.at(-1)?.question.askedOf ?? role;
  if (expected !== role) {
    throw new Error(`the role ${role} asked a question, but temper was waiting for: ${expected}`);
  }
  const whyUser = whyNoExpert(state, handoff);
  const askedOf = whyUser === null ? whoAnswers(handoff) : 'user';
  const asking = { asker: { role, task, round }, replies: goingOn.replies, soFar };
  return {
    waiting: [...waiting, { question: { handoff, askedOf, whyUser }, asking }],
    goingOn: NEW_ROUND,
    askedAbout: [...askedAbout, task],
  };
}

function whyNoExpert({ waiting, askedAbout }: State, { role, task, to }: QuestionHandoff): string | null {
  if (to === 'user') return null;
  if (waiting.length >= MOST_HOPS) return `${waiting.length} roles are already waiting for an answer`;
  const waitingRoles: Party[] = [...waiting.map(({ question }) => question.handoff.role), role];
  if (waitingRoles.includes(to)) return `${partyInWords(to)} is itself waiting for an answer`;
  const asked = askedAbout.filter((about) => about === task).length;
  return asked >= MOST_QUESTIONS ? `${asked} questions about ${taskText(task)} were already asked` : null;
}

function whoAnswers({ role, to }: QuestionHandoff): Expert | 'user' {
  if (to === 'user') return to;
  const expert = EXPERTS.find((party) => party === to);
  if (expert !== undefined) return expert;
  throw new Error(`the role ${role} asked ${to}, but only ${EXPERTS.join(', ')} and the user answer questions`);
}

function afterRound(state: State, { role }: DoneHandoff): State {
  const open = state.waiting.at(-1);
  if (open === undefined) return { ...state, goingOn: NEW_ROUND };
  throw new Error(`the role ${role} ended its round, but temper was waiting for: ${open.question.askedOf}`);
}

function afterExpert(state: State, handoff: DoneHandoff): State {
  const open = state.waiting.at(-1);
  if (open?.question.askedOf !== handoff.role) {
    throw new Error(`the role ${handoff.role} gave an answer, but no question was open for it`);
  }
  return closeNewest(state, open, { from: handoff.role, ...answerIn(handoff) });
}

// A question for an expert stays open when that expert stopped: what the user says then is for the expert.
function afterUser(state: State, answer: string | null): State {
  const open = state.waiting.at(-1);
  const said = { from: 'user', answer, notes: null } as const;
  if (open?.question.askedOf === 'user') return closeNewest(state, open, said);
  const reply: Reply = { ...said, questions: null };
  return { ...state, goingOn: { ...state.goingOn, replies: [...state.goingOn.replies, reply] } };
}

function closeNewest(state: State, { question, asking }: Waiting, said: Omit<Reply, 'questions'>): State {
  const reply: Reply = { ...said, questions: atLeastOne(question.handoff.questions) };
  return {
    ...state,
    waiting: state.waiting.slice(0, -1),
    goingOn: { ...asking, replies: [...asking.replies, reply] },
  };
}

// The Researcher's report has no answer key: it recommends, and the role that asked decides.
export function answerIn({ role, fields }: DoneHandoff): ExpertAnswer {
  const isResearcher = role === 'researcher';
  const answer = isResearcher ? fields.recommendation : fields.answer;
  const notes = isResearcher ? fields.research : null;
  if (typeof answer === 'string' && (typeof notes === 'string' || notes === null)) return { answer, notes };
  throw new Error(`the role ${role} was asked a question, but its report has no answer`);
}

function atLeastOne([first, ...rest]: readonly string[]): Questions {
  if (first === undefined) throw new Error('a report that asks a question must have one');
  return [first, ...rest];
}
