import type { KeyRule, Note } from '../types.ts';

export const ANSWER: KeyRule = { key: 'answer', shape: 'value', required: true };

export function isQuestion(note: Note | null): boolean {
  return note?.reason === 'question';
}

export function withAnswer(workKeys: readonly KeyRule[], note: Note | null): readonly KeyRule[] {
  if (!isQuestion(note)) return workKeys;
  return [ANSWER, ...workKeys.map(optionalUnlessConditional)];
}

function optionalUnlessConditional(rule: KeyRule): KeyRule {
  return rule.required === true ? { ...rule, required: false } : rule;
}
