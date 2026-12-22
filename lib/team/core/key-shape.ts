import type { KeyRule } from './types.ts';

export function shapeOf({ key, shape }: KeyRule): string {
  const asValue = `"${key}: <value>"`;
  const asList = `"${key}:" then "- <item>" lines`;
  if (shape === 'value') return asValue;
  return shape === 'list' ? asList : `${asValue} or ${asList}`;
}

export function missingProblem(rule: KeyRule): string {
  return `${rule.key} is missing, expected ${shapeOf(rule)}`;
}
