import type { KeyRule, Note } from '../types.ts';

export type NoteToAnswer = Extract<Note, { reason: 'question' | 'decision-needed' }>;

export const ANSWER: KeyRule = { key: 'answer', shape: 'value', required: true };

export function needsAnswer(note: Note | null): note is NoteToAnswer {
  return note?.reason === 'question' || note?.reason === 'decision-needed';
}

function optionalBesideAnswer(rule: KeyRule): KeyRule {
  return rule.required === true ? { ...rule, required: false } : rule;
}

export function withAnswer(workKeys: readonly KeyRule[], note: Note | null): readonly KeyRule[] {
  return needsAnswer(note) ? [...workKeys.map(optionalBesideAnswer), ANSWER] : workKeys;
}
