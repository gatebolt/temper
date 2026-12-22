import assert from 'node:assert/strict';
import { readHandoff } from '../../lib/team/core/handoff.ts';
import { STORY_FACTS } from '../../lib/team/core/roles/example-facts.ts';
import type { HandoffFacts } from '../../lib/team/core/types.ts';
import { handoffText } from './handoff-text.ts';

export const facts: HandoffFacts = { ...STORY_FACTS, designFiles: null, changedFiles: [] };

export type Read = ReturnType<typeof readHandoff>;

export function read(role: string, lines: readonly string[], changes: Partial<HandoffFacts> = {}): Read {
  return readHandoff(`card.${role}.r1.s1.md`, handoffText({ from: role }, lines), { ...facts, ...changes });
}

export function assertRefused(result: Read, role: string, reason: string): void {
  assert.deepEqual(result, { refused: `${role} handoff: ${reason}` });
}
