import { decide } from '../../lib/team/core/decisions/decide.ts';
import {
  NEW_CARD,
  type Action,
  type CardFacts,
  type Counters,
  type Decision,
  type Event,
  type EventOf,
  type Session,
  type SessionPlan,
  type TeamSettings,
  type Waiting,
} from '../../lib/team/core/decisions/types.ts';
import { handoffName } from '../../lib/team/core/handoff-name.ts';
import { readHandoff } from '../../lib/team/core/handoff.ts';
import { aboutText, expectedAbout, headerLine, replyTo } from '../../lib/team/core/header.ts';
import type { PlanTask } from '../../lib/team/core/plan.ts';
import { ROLE_SPECS } from '../../lib/team/core/role-table.ts';
import type { CardType, Handoff, HandoffFacts, Role } from '../../lib/team/core/types.ts';
import { card, COUNTERS } from './team-cards.ts';

export const SETTINGS: TeamSettings = { questionsPerTask: 3, questionsPerCard: 3, quietMinutes: 15 };
export const ENGINEER_PLAN: SessionPlan = {
  role: 'engineer',
  task: 1,
  round: 1,
  model: 'Haiku',
  reason: 'Task 1 is next in the plan.',
  note: null,
  restarts: [],
  reviewRange: null,
};
export const ENGINEER_WAITING: Waiting = {
  session: ENGINEER_PLAN,
  because: 'the update',
  restartAs: 'retry',
  openQuestions: [],
  savedCommit: null,
};
export const WAITING: Counters = { ...COUNTERS, waiting: [ENGINEER_WAITING] };

const SESSION_COST_USD = 0.5;

const MOST_STEPS = 40;
export const ONE_TASK: readonly PlanTask[] = [
  { n: 1, name: 'Write the CSV', model: 'Haiku', reason: 'one file', files: ['lib/csv.ts'], criteria: ['C1', 'C2'] },
];

// What each role writes, in the order it runs. A role with nothing left here writes its clean example.
type Script = {
  facts?: Partial<CardFacts>;
  plan?: CardFacts['plan'];
  handoffs?: Partial<Record<Role, readonly string[]>>;
};
type Walk = { roles: Role[]; sessions: Session[]; decisions: Decision[]; facts: CardFacts; last: Decision };

export function walk(
  type: CardType,
  { facts: changes = {}, plan = ONE_TASK, handoffs: written = {} }: Script = {},
): Walk {
  let facts = card({ type, plan: null, headCommit: 'head0', freshSessionId: 's1', ...changes });
  const sessions: Session[] = [];
  const decisions: Decision[] = [];
  let event: Event = { kind: 'claimed' };
  while (decisions.length < MOST_STEPS) {
    const last = decide(facts, decisions.at(-1)?.counters ?? NEW_CARD, event, SETTINGS);
    decisions.push(last);
    facts = { ...facts, labels: labelsAfter(facts.labels, last.actions), handoffs: handoffsAfter(facts, event) };
    const session = startedIn(last);
    if (session !== undefined) {
      const texts = written[session.role] ?? [];
      const text = texts[sessions.filter(({ role }) => role === session.role).length];
      sessions.push(session);
      event = endOf(session, handoffOf(session, text ?? cleanText(session.role, type), type));
      facts = afterSession(facts, session, sessions.length);
      if (session.role === 'tech-lead') facts = { ...facts, plan };
    } else if (last.actions.some(({ kind }) => kind === 'merge-base')) {
      event = { kind: 'base-merged' };
      facts = { ...facts, headCommit: `${facts.headCommit}-merged` };
    } else return { roles: sessions.map(({ role }) => role), sessions, decisions, facts, last };
  }
  throw new Error(`the card did not come to an end in ${MOST_STEPS} steps`);
}

export function startedIn({ actions }: Decision): Session | undefined {
  return actions.find((action) => action.kind === 'start')?.session;
}

export function endOf({ sessionId }: Session, result: EventOf<'session-ended'>['result']): EventOf<'session-ended'> {
  return {
    kind: 'session-ended',
    sessionId,
    end: { kind: 'finished' },
    result,
    savedCommit: null,
    costUsd: SESSION_COST_USD,
  };
}

export function exampleText(role: Role, example: number): string {
  return ROLE_SPECS[role].examples[example].text;
}

export function handoffOf(
  session: Session,
  text: string,
  cardType: CardType,
  exampleFacts: HandoffFacts = factsOfExample(session.role, text),
): Handoff {
  const { note, reviewRange } = session;
  const facts = { ...exampleFacts, cardType, note, reviewRange };
  const handoff = readHandoff(handoffName(session), addressed(session, text, cardType), facts);
  if ('refused' in handoff) throw new Error(handoff.refused);
  return handoff;
}

function factsOfExample(role: Role, text: string): HandoffFacts {
  const { examples } = ROLE_SPECS[role];
  return (examples.find((example) => example.text === text) ?? examples[0]).facts;
}

// An example names its own card's work, so its header and range are made this session's.
function addressed(session: Session, text: string, cardType: CardType): string {
  const { role, note, reviewRange } = session;
  return text
    .replace(/^to: .*$/m, headerLine('to', replyTo(role, { cardType, note })))
    .replace(/^about: .*$/m, headerLine('about', aboutText(expectedAbout(session, note))))
    .replace(/^diff: .*$/m, `diff: ${String(reviewRange)}`);
}

function cleanText(role: Role, cardType: CardType): string {
  if (role === 'engineer') return exampleText(role, cardType === 'chore' ? 1 : 0);
  if (role === 'reviewer') return exampleText(role, 1).replace(/^previous:\n(?:- .*\n)+/m, '');
  if (role === 'tech-writer') return exampleText(role, 1);
  return role === 'qa' ? passedQaText() : exampleText(role, 0);
}

function passedQaText(): string {
  return exampleText('qa', 0)
    .replace('result: fail', 'result: pass')
    .replace(/^summary: .*$/m, 'summary: Tried the export as a user, and both criteria pass.')
    .replace(/^- C2 fail .*$/m, '- C2 pass — a field with a comma stays in one column')
    .replace(/^screenshots:\n(?:- .*\n)+/m, 'screenshots: none\n');
}

function afterSession(facts: CardFacts, { role }: Session, ended: number): CardFacts {
  return {
    ...facts,
    headCommit: role === 'engineer' ? `head${ended}` : facts.headCommit,
    costUsd: ended * SESSION_COST_USD,
    freshSessionId: `s${ended + 1}`,
  };
}

export function handoffsAfter({ handoffs }: CardFacts, event: Event): CardFacts['handoffs'] {
  if (event.kind !== 'session-ended' || event.result === null || !('kind' in event.result)) return handoffs;
  return event.result.kind === 'done' ? [...handoffs, event.result] : handoffs;
}

export function labelsAfter(labels: readonly string[], actions: readonly Action[]): string[] {
  return actions.reduce<string[]>(
    (kept, action) => {
      if (action.kind === 'label') return [...kept, action.name];
      return action.kind === 'unlabel' ? kept.filter((label) => label !== action.name) : kept;
    },
    [...labels],
  );
}
