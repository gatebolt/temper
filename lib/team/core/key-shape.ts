import { eitherOf } from './line-parts.ts';
import type { KeyCondition, KeyRule } from './types.ts';

export function shapeOf({ key, shape, valueFormat, itemFormat }: KeyRule, proofItem?: string): string {
  const asValue = `"${key}: ${proofItem ?? valueFormat?.shape ?? '<value>'}"`;
  const asList = `"${key}:" then "- ${proofItem ?? itemFormat?.shape ?? '<item>'}" lines`;
  if (shape === 'value') return asValue;
  return shape === 'list' ? asList : `${asValue} or ${asList}`;
}

export function missingProblem(rule: KeyRule): string {
  const when = typeof rule.required === 'boolean' ? '' : `, ${whenText(rule.required)}`;
  return `${rule.key} is missing, expected ${shapeOf(rule)}${choicesText(rule)}${when}`;
}

export function choicesText({ choices }: KeyRule): string {
  return choices === undefined ? '' : `, ${oneOf(choices)}`;
}

export function oneOf(choices: readonly string[]): string {
  return `one of ${choices.join(', ')}`;
}

export function whenText({ key, values }: KeyCondition): string {
  return `when ${key} is ${eitherOf(values)}`;
}
