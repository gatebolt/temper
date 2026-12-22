import assert from 'node:assert/strict';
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
} from '../../lib/team/core/decisions/types.ts';
import type { Handoff } from '../../lib/team/core/types.ts';
import { card, COUNTERS, done } from './team-cards.ts';
import { ENGINEER_PLAN, SETTINGS, startedIn } from './team-walk.ts';

export const CLAIMED: Event = { kind: 'claimed' };
export const MOVED_TO_READY: Event = { kind: 'moved-to-ready' };
export const PARKED: Event = { kind: 'parked' };
export const CLOSED: Event = { kind: 'closed' };
export const UNKNOWN_EVENT: Event = JSON.parse('{"kind":"exploded"}');
export function answered(answer: string, createdAt = '2026-12-22T11:00:00Z'): EventOf<'answered'> {
  return { kind: 'answered', answer, createdAt };
}

export const ENGINEER = { ...ENGINEER_PLAN, sessionId: 's-engineer' };
export const ENGINEER_RUNNING: Counters = { ...COUNTERS, running: ENGINEER };
export const ENGINEER_DONE = { ...done('engineer', 1, 1), sessionId: ENGINEER.sessionId };
export const STUCK: Handoff = {
  ...ENGINEER_DONE,
  kind: 'stuck',
  command: 'pnpm test',
  error: 'no database',
  commit: null,
};
export const QUESTION: Handoff = { ...ENGINEER_DONE, kind: 'question', to: 'architect', questions: ['Which file?'] };

export function kinds({ actions }: { actions: readonly Action[] }): Action['kind'][] {
  return actions.map(({ kind }) => kind);
}

export function textOf({ actions }: { actions: readonly Action[] }, kind: 'block' | 'comment'): string {
  const found = actions.find((action) => action.kind === kind);
  return found !== undefined && 'text' in found ? found.text : '';
}

export function decided(event: Event, changes: Partial<CardFacts> = {}, counters: Counters = NEW_CARD): Decision {
  return decide(card(changes), counters, event, SETTINGS);
}

export function sessionOf(decision: Decision): Session {
  const session = startedIn(decision);
  assert.ok(session !== undefined);
  return session;
}

export function assertWaits(decision: Decision, counters: Counters, reason: RegExp): void {
  assert.deepEqual(kinds(decision), ['wait']);
  assert.match(JSON.stringify(decision.actions), reason);
  assert.deepEqual(decision.counters, counters);
}

export function assertBlocks(decision: Decision, text: RegExp): void {
  assert.equal(startedIn(decision), undefined);
  assert.match(textOf(decision, 'block'), text);
}
