import type { KeyRule } from './types.ts';

export function shapeOf({ key, shape }: KeyRule, item?: string): string {
  const asValue = `"${key}: ${item ?? '<value>'}"`;
  const asList = `"${key}:" then "- ${item ?? '<item>'}" lines`;
  if (shape === 'value') return asValue;
  return shape === 'list' ? asList : `${asValue} or ${asList}`;
}

export function missingProblem(rule: KeyRule): string {
  return `${rule.key} is missing, expected ${shapeOf(rule)}`;
}
