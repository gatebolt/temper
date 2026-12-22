import type { KeyRule, Note } from '../types.ts';

export const ANSWER: KeyRule = { key: 'answer', shape: 'value', required: true };

export function needsAnswer(note: Note | null): boolean {
  return note?.reason === 'question' || note?.reason === 'decision-needed';
}

export function withAnswer(workKeys: readonly KeyRule[], note: Note | null): readonly KeyRule[] {
  return needsAnswer(note) ? [...workKeys.map((rule) => ({ ...rule, required: false })), ANSWER] : workKeys;
}
