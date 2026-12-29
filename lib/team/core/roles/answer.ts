import type { KeyRule, Note } from '../types.ts';

export const ANSWER: KeyRule = { key: 'answer', shape: 'value', required: true };

// The report ends the round as an answer, and not as a step or a decision of its own.
export function endsAsAnswer(note: Note | null): boolean {
  return note?.reason === 'question' || note?.reason === 'memory-full';
}

export function isAnswered(note: Note | null): boolean {
  return endsAsAnswer(note) || note?.reason === 'decision-needed';
}

export function isQuestionAboutCard(note: Note | null): boolean {
  return note?.reason === 'question' && note.about.task === 'card';
}

// temper itself asks one thing only: where the card is, after it lost its place.
export function isAboutPlace(note: Note | null): boolean {
  return note?.reason === 'question' && note.from === 'watcher';
}

export function withAnswer(workKeys: readonly KeyRule[], note: Note | null): readonly KeyRule[] {
  if (!isAnswered(note)) return workKeys;
  return [ANSWER, ...workKeys.map(optionalUnlessConditional)];
}

function optionalUnlessConditional(rule: KeyRule): KeyRule {
  return rule.required === true ? { ...rule, required: false } : rule;
}
