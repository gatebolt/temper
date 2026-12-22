import assert from 'node:assert/strict';
import { decide } from '../../lib/team/core/decisions/decide.ts';
import type { CardFacts, Counters, Decision, Event, EventOf, Session } from '../../lib/team/core/decisions/types.ts';
import { noteText } from '../../lib/team/core/note.ts';
import type { Fields, Finding, Handoff, PreviousAnswer, QuestionHandoff } from '../../lib/team/core/types.ts';
import { SUMMARY } from './handoff-text.ts';
import { card, COUNTERS, done, failedQa } from './team-cards.ts';
import { CLAIMED, sessionOf } from './team-decision.ts';
import { endOf, handoffsAfter, SETTINGS } from './team-walk.ts';

export type Scene = { facts: CardFacts; last: Decision };
type Written = (session: Session) => Handoff | null;

export function openScene(changes: Partial<CardFacts>, counters: Counters = COUNTERS, event: Event = CLAIMED): Scene {
  return play({ facts: card(changes), last: { actions: [{ kind: 'wait', reason: 'new' }], counters } }, event);
}

export function play({ facts, last }: Scene, event: Event): Scene {
  const decision = decide(facts, last.counters, event, SETTINGS);
  const freshSessionId = `${facts.freshSessionId}+`;
  return { facts: { ...facts, handoffs: handoffsAfter(facts, event), freshSessionId }, last: decision };
}

export function change(scene: Scene, changes: Partial<CardFacts>): Scene {
  return { ...scene, facts: { ...scene.facts, ...changes } };
}

export function finish(scene: Scene, written: Written, end: Partial<EventOf<'session-ended'>> = {}): Scene {
  const session = sessionOf(scene.last);
  return play(scene, { ...endOf(session, written(session)), ...end });
}

export function finishRunning(scene: Scene, written: Written, end: Partial<EventOf<'session-ended'>> = {}): Scene {
  const { running } = scene.last.counters;
  assert.ok(running !== null);
  return play(scene, { ...endOf(running, written(running)), ...end });
}

export function crash(scene: Scene): Scene {
  return finish(scene, () => null, { end: { kind: 'died', error: 'killed' } });
}

export function asks(to: QuestionHandoff['to'], ...questions: string[]): Written {
  return ({ role, task, round, sessionId }) => {
    return { role, task, round, sessionId, summary: SUMMARY, kind: 'question', to, questions };
  };
}

export function writesNothing(): null {
  return null;
}

export function getsStuck({ role, task, round, sessionId }: Session): Handoff {
  const stuck = { command: 'pnpm test', error: 'no database', commit: null };
  return { role, task, round, sessionId, summary: SUMMARY, kind: 'stuck', ...stuck };
}

export function reports(path: 'A' | 'B' | 'C', cause: string, fields: Fields = {}): Written {
  return writes({ path, affects: 'this card', cause, evidence: ['src/token.ts:12 — it is there'], ...fields });
}

export function looks(look: 'yes' | 'no' | 'stuck', cause: string): Written {
  const seen: Fields = look === 'stuck' ? { look } : { look: 'working', progress: look };
  return writes({ ...seen, cause, evidence: ['ps -p 4121 — 98% CPU'] });
}

export function writes(
  fields?: Fields,
  findings: readonly Finding[] = [],
  previous: readonly PreviousAnswer[] = [],
): Written {
  return ({ role, task, round, sessionId }) => ({
    ...done(role, task, round, fields, findings, previous),
    sessionId,
  });
}

export function finds(findings: readonly Finding[], previous: readonly PreviousAnswer[] = []): Written {
  return writes(undefined, findings, previous);
}

export function failsQa(failures: { product: boolean; docs: boolean }): Written {
  return ({ round, sessionId }) => ({ ...failedQa(round, failures), sessionId });
}

export function answers(answer: string): Written {
  return writes({ answer });
}

export function readBy({ last }: Scene): string[] {
  const { note, restarts } = sessionOf(last);
  return noteText(note, restarts).split('\n');
}

export function workerIn({ last }: Scene): string {
  const { role, task, round } = sessionOf(last);
  return `${role} ${task} r${round}`;
}
