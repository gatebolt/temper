import { partyInWords, roleAtWork, taskText } from '../parties.ts';
import type {
  About,
  Answered,
  DoneHandoff,
  MemoryFullNote,
  Note,
  Party,
  QuestionHandoff,
  Questions,
  ReviewRange,
  Role,
  TaskRef,
} from '../types.ts';
import type { CardEvent, MemoryFull, RoundSoFar, Worker } from './history.ts';

const EXPERTS = ['architect', 'tech-lead', 'researcher'] as const;
const MOST_HOPS = 2;
const MOST_QUESTIONS = 3;

export type Expert = (typeof EXPERTS)[number];
// Who hears it is known only from the next step, as a card can stop between two roles.
type Said = Pick<Answered, 'from' | 'questions' | 'answer' | 'notes'>;
// `askedBy` is null for the word of the user to no question, and for temper's own question.
export type Answer = Said & { askedBy: Role | null };
type Reply = Answer | Pick<MemoryFullNote, 'reason' | 'tokens' | 'commits'>;
type ExpertAnswer = { answer: string; notes: string | null };
// What the role that goes on brings with it. `asker` is null when that role has asked nothing in its round.
// `isCutOff`: its last session stopped before its report was accepted.
type RoundAtWork = {
  asker: Worker | null;
  replies: readonly Reply[];
  soFar: RoundSoFar | null;
  isCutOff: boolean;
};
type Waiting = { question: Open; asking: RoundAtWork };
type WorkEvent = Exclude<
  CardEvent,
  {
    kind:
      | 'built-as'
      | 'fix-did-not-help'
      | 'asked'
      | 'answered'
      | 'memory-full'
      | 'user-answered'
      | 'retried'
      | 'claude-back'
      | 'place-unclear'
      | 'piece-dropped';
  }
>;
// What a judge was told before the base conflicted with the branch. It hears it when its turn comes again, after the
// fix.
type KeptAnswers = { judge: Role; answers: readonly Answer[] };
type State = {
  waiting: readonly Waiting[];
  goingOn: RoundAtWork;
  askedAbout: readonly TaskRef[];
  kept: KeptAnswers | null;
};

export type OpenQuestion = { handoff: QuestionHandoff; askedOf: Expert | 'user'; whyUser: string | null };
// temper's own, when it lost its place on the card.
export type PlaceQuestion = { handoff: null; askedOf: 'architect'; questions: Questions };
// temper's own, for the Engineer whose memory was full.
export type TaskToSplit = { full: MemoryFull; task: number; askedOf: 'tech-lead' };
export type Open = OpenQuestion | PlaceQuestion | TaskToSplit;
export type Talk = RoundAtWork & { open: Open | null; kept: KeptAnswers | null };

const NEW_ROUND: RoundAtWork = { asker: null, replies: [], soFar: null, isCutOff: false };
const NOTHING_SAID: State = { waiting: [], goingOn: NEW_ROUND, askedAbout: [], kept: null };

export function talkIn(events: readonly CardEvent[]): Talk {
  const { waiting, goingOn, kept } = stateIn(events);
  return { ...goingOn, open: waiting.at(-1)?.question ?? null, kept };
}

// Oldest first, each with the question that it waits for.
export function unfinishedRounds(
  events: readonly CardEvent[],
): { answers: readonly Answer[]; question: Open | null }[] {
  const { waiting, goingOn, kept } = stateIn(events);
  return [
    { answers: kept?.answers ?? [], question: null },
    ...waiting.map(({ question, asking }) => ({ answers: answersIn(asking), question })),
    { answers: answersIn(goingOn), question: null },
  ];
}

function answersIn({ replies }: RoundAtWork): Answer[] {
  return replies.flatMap((reply) => ('reason' in reply ? [] : [reply]));
}

export function isLookOpen({ open }: Talk): boolean {
  return open !== null && 'handoff' in open && open.handoff === null;
}

export function rolesThatWait(events: readonly CardEvent[]): Role[] {
  return waitingRoles(stateIn(events));
}

function waitingRoles({ waiting }: State): Role[] {
  return waiting.flatMap(({ question }) => askerOf(question) ?? []);
}

// Null when temper asks where the card is, as no role waits for that.
function askerOf(question: Open): Role | null {
  return 'full' in question ? question.full.worker.role : (question.handoff?.role ?? null);
}

export function withoutOpenLook(events: readonly CardEvent[]): readonly CardEvent[] {
  const isLooking = stateIn(events).waiting.some(({ question }) => 'handoff' in question && question.handoff === null);
  if (!isLooking) return events;
  const lostAt = events.findLastIndex(({ kind }) => kind === 'place-unclear');
  return events.slice(0, lostAt);
}

function stateIn(events: readonly CardEvent[]): State {
  return events.reduce<State>(stateAfter, NOTHING_SAID);
}

// `round` is that of the expert.
export function questionNote(question: Open, expert: Expert, round: number): Note {
  if ('full' in question) {
    const { full, task, askedOf } = question;
    return { from: 'watcher', to: askedOf, about: full.worker, ...factsOf(full), task };
  }
  if (question.handoff === null) {
    const about: About = { role: null, task: 'card', round };
    return { from: 'watcher', to: expert, about, reason: 'question', questions: question.questions };
  }
  const { role, task, round: askedIn, questions } = question.handoff;
  const about: About = { role, task, round: askedIn };
  return { from: role, to: expert, about, reason: 'question', questions: atLeastOne(questions) };
}

function factsOf({ soFar: { startCommit }, tip, tokens }: MemoryFull) {
  const commits: ReviewRange | null = startCommit === tip ? null : `${startCommit}..${tip}`;
  return { reason: 'memory-full', tokens, commits } as const;
}

export function wordOfUser(answers: readonly { id: string; text: string }[]): CardEvent {
  if (answers.length === 0) return { kind: 'retried' };
  const answer = answers.map(({ text }) => text).join('\n\n');
  return { kind: 'user-answered', answer, comments: answers.map(({ id }) => id) };
}

export function answersFor(next: Worker, { asker, replies, kept }: Talk): (Answered | MemoryFullNote)[] {
  const { role, task, round } = next;
  if (asker !== null && !(asker.role === role && asker.task === task && asker.round === round)) {
    throw new Error(`${roleAtWork(asker)} got an answer, but the next step is for another: ${roleAtWork(next)}`);
  }
  const header = { to: role, about: { role, task, round } };
  const all = kept?.judge === role ? [...kept.answers, ...replies] : replies;
  return all.map((reply) => {
    if ('reason' in reply) return { ...reply, ...header };
    const { from, questions, answer, notes } = reply;
    return { reason: 'answered', from, questions, answer, notes, ...header };
  });
}

function stateAfter(state: State, event: CardEvent): State {
  switch (event.kind) {
    case 'asked':
      return afterQuestion(state, event);
    case 'answered':
      return afterExpert(state, event.handoff);
    case 'memory-full':
      return afterFullMemory(state, event);
    case 'user-answered':
      return { ...afterUser(state, event.answer), askedAbout: [] };
    case 'retried':
      return afterUser(state, null);
    case 'claude-back':
      return { ...state, goingOn: withWordOfUser(state.goingOn, null) };
    case 'place-unclear':
      return afterLostPlace(state, event.what);
    // Whoever worked on the piece, or waited for an answer about it, has nothing to go on with. The same holds for whoever
    // worked or waited before the user took `docs-only` off.
    case 'built-as':
    case 'piece-dropped':
      return NOTHING_SAID;
    // Stands before the first round.
    case 'fix-did-not-help':
      return state;
    default:
      return afterWork(state, event);
  }
}

function afterWork(state: State, event: WorkEvent): State {
  switch (event.kind) {
    case 'stopped':
      return { ...state, goingOn: afterStop(state.goingOn, event.soFar) };
    // temper's own steps and the user's moves end no role's round: the Check gets its answer after the clear-out.
    case 'base-merged':
    case 'scratch-cleared':
    case 'others-committed':
    case 'split-made':
    case 'piece-moved':
      return state;
    case 'round':
    case 'gate-in-doubt':
      return afterRound(state, event.handoff);
    // What the user asks for starts the count of questions again.
    case 'commented':
      return { ...state, goingOn: NEW_ROUND, askedAbout: [] };
    case 'landing-failed':
      return { ...state, goingOn: NEW_ROUND, kept: keptThrough(state) };
    case 'ready-to-merge':
      return { ...state, goingOn: NEW_ROUND };
  }
}

// The base is merged only right before QA or the Check. When nobody asked, the answer is taken for the Check, which
// has the last word.
function keptThrough({ goingOn, kept }: State): KeptAnswers | null {
  const answers = answersIn(goingOn).filter(({ answer }) => answer !== null);
  if (answers.length === 0) return kept;
  const judge = goingOn.asker?.role ?? 'check';
  return { judge, answers: kept?.judge === judge ? [...kept.answers, ...answers] : answers };
}

function afterStop(atWork: RoundAtWork, stoppedIn: RoundSoFar | null): RoundAtWork {
  const isCutOff = stoppedIn !== null && stoppedIn.sessions.length > 0;
  return { ...atWork, soFar: stoppedIn ?? atWork.soFar, isCutOff };
}

function afterQuestion(state: State, { handoff, soFar }: Extract<CardEvent, { kind: 'asked' }>): State {
  const { waiting, goingOn, askedAbout } = state;
  const { role, task, round } = handoff;
  mustBeAtWork(state, role, 'asked a question');
  const whyUser = whyNoExpert(state, handoff);
  const askedOf = whyUser === null ? whoAnswers(handoff) : 'user';
  const asking = { asker: { role, task, round }, replies: goingOn.replies, soFar, isCutOff: false };
  return {
    ...state,
    waiting: [...waiting, { question: { handoff, askedOf, whyUser }, asking }],
    goingOn: NEW_ROUND,
    askedAbout: [...askedAbout, task],
  };
}

function mustBeAtWork({ waiting }: State, role: Role, did: string): void {
  const expected = waiting.at(-1)?.question.askedOf ?? role;
  if (expected !== role) throw new Error(`the role ${role} ${did}, but temper was waiting for: ${expected}`);
}

function afterFullMemory(state: State, full: MemoryFull): State {
  const { waiting, goingOn } = state;
  const { worker, soFar, next } = full;
  mustBeAtWork(state, worker.role, 'filled its memory');
  if (next === 'fresh') {
    return { ...state, goingOn: { ...goingOn, soFar, isCutOff: false, replies: [...goingOn.replies, factsOf(full)] } };
  }
  if (worker.task === 'card')
    throw new Error(`${roleAtWork(worker)} is on no task of the plan, so there is none to split`);
  const question: TaskToSplit = { full, task: worker.task, askedOf: 'tech-lead' };
  const asking = { asker: worker, replies: goingOn.replies, soFar, isCutOff: false };
  return { ...state, waiting: [...waiting, { question, asking }], goingOn: NEW_ROUND };
}

// The look can take the Architect's next round number, so no round that waits is held to the number it asked in.
function afterLostPlace(state: State, what: string): State {
  const { waiting, goingOn } = state;
  const ask = `temper could not tell where this card is. ${what}. What of that step is finished, and what is not?`;
  const question: PlaceQuestion = { handoff: null, askedOf: 'architect', questions: [ask] };
  const all = [...waiting, { question, asking: goingOn }];
  return {
    ...state,
    waiting: all.map((one) => ({ ...one, asking: { ...one.asking, asker: null } })),
    goingOn: NEW_ROUND,
  };
}

function whyNoExpert(state: State, { role, task, to }: QuestionHandoff): string | null {
  if (to === 'user') return null;
  const roles: Party[] = waitingRoles(state);
  if (roles.length >= MOST_HOPS) return `${roles.length} roles are already waiting for an answer`;
  if ([...roles, role].includes(to)) return `${partyInWords(to)} is itself waiting for an answer`;
  const asked = state.askedAbout.filter((about) => about === task).length;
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
  const kept = state.kept?.judge === role ? null : state.kept;
  if (open === undefined) return { ...state, goingOn: NEW_ROUND, kept };
  throw new Error(`the role ${role} ended its round, but temper was waiting for: ${open.question.askedOf}`);
}

function afterExpert(state: State, handoff: DoneHandoff): State {
  const open = state.waiting.at(-1);
  if (open?.question.askedOf !== handoff.role) {
    throw new Error(`the role ${handoff.role} gave an answer, but no question was open for it`);
  }
  return closeNewest(state, open, { from: handoff.role, ...answerIn(handoff) });
}

// A question for an expert stays open when that expert stopped: what the user says then is for the expert. What the user
// says or puts right must be able to help, so the tries of the role that goes on start again.
function afterUser(state: State, answer: string | null): State {
  const open = state.waiting.at(-1);
  if (open?.question.askedOf === 'user') return closeNewest(state, open, { from: 'user', answer, notes: null });
  const { soFar } = state.goingOn;
  const withNewTries = { ...state.goingOn, soFar: soFar === null ? null : { ...soFar, failedTries: [] } };
  return { ...state, goingOn: withWordOfUser(withNewTries, answer) };
}

// Without an answer it only tells the role that it was cut off, if it was.
function withWordOfUser(atWork: RoundAtWork, answer: string | null): RoundAtWork {
  if (answer === null && !atWork.isCutOff) return atWork;
  const reply: Reply = { from: 'user', askedBy: null, questions: null, answer, notes: null };
  return { ...atWork, replies: [...atWork.replies, reply] };
}

function closeNewest(state: State, { question, asking }: Waiting, said: Omit<Said, 'questions'>): State {
  const reply: Answer = { ...said, askedBy: askerOf(question), questions: questionsOf(question) };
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

function questionsOf(question: Open): Questions | null {
  if ('full' in question) return null;
  return question.handoff === null ? question.questions : atLeastOne(question.handoff.questions);
}

function atLeastOne([first, ...rest]: readonly string[]): Questions {
  if (first === undefined) throw new Error('a report that asks a question must have one');
  return [first, ...rest];
}
