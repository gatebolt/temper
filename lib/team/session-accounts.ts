import type { Card } from '../board.ts';
import { appendSession } from '../session-log.ts';
import { cardFile, loadCardState } from '../watch/card-state.ts';
import { writeJson } from '../watch/json-file.ts';
import type { CardState, Options } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import type { SessionEnded } from './role-session.ts';
import { reasonOf } from './session-result.ts';

type EndedSession = { sessionId: string; repo: string; temper: string | null; outcome: string; ended: SessionEnded };

// Read as a card at work: one in Ready would start its budget afresh.
export const budgetOf = (o: Options, card: Card): CardState => loadCardState(o, { ...card, column: COLUMN.inProgress });

export function addSession(o: Options, card: Card, sessionId: string): void {
  const state = budgetOf(o, card);
  if (state.sessions.includes(sessionId)) return;
  writeJson(cardFile(o, card.ticket), { ...state, sessions: [...state.sessions, sessionId] });
}

// The last session of a card is that of its role, which goes on.
export function addSessionBeside(o: Options, card: Card, sessionId: string): void {
  const state = budgetOf(o, card);
  const { sessions } = state;
  writeJson(cardFile(o, card.ticket), {
    ...state,
    sessions: [...sessions.slice(0, -1), sessionId, ...sessions.slice(-1)],
  });
}

export function accountFor(o: Options, card: Card, session: EndedSession): void {
  o.post(`${card.ticket} watch: role ended — ${session.outcome}, ${costInWords(session.ended.usage)}`);
  try {
    addToBudget(o, card, session.ended);
    logSession(o, card, session);
  } catch (err) {
    o.post(`${card.ticket} watch: note — a session's cost or log line not written: ${reasonOf(err, o)}`);
  }
}

function costInWords(usage: SessionEnded['usage']): string {
  return typeof usage?.cost_usd === 'number' ? `$${usage.cost_usd.toFixed(2)}` : 'cost unknown';
}

function addToBudget(o: Options, card: Card, { usage }: SessionEnded): void {
  const state = budgetOf(o, card);
  writeJson(cardFile(o, card.ticket), {
    ...state,
    tokens: {
      input: state.tokens.input + (usage?.input_tokens ?? 0),
      output: state.tokens.output + (usage?.output_tokens ?? 0),
    },
    costUsd: (state.costUsd ?? 0) + (usage?.cost_usd ?? 0),
  });
}

function logSession(o: Options, card: Card, { sessionId, repo, temper, outcome, ended }: EndedSession): void {
  const { usage, startedAt, endedAt } = ended;
  const record = {
    at: new Date(endedAt).toISOString(),
    repo,
    ticket: card.ticket,
    type: card.type,
    session: sessionId,
    temper,
    minutes: Math.round((endedAt - startedAt) / 60_000),
    outcome,
    tokens: usage?.models ?? {},
    costUsd: usage?.cost_usd ?? null,
  };
  appendSession(record, { home: o.home, secrets: o.secrets() });
}
