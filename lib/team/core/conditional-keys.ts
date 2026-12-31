import { eitherOf } from './line-format.ts';
import type { Fields, KeyAbsence, KeyCondition, KeyRule } from './types.ts';

export function shapeOf({ key, shape, valueFormat, itemFormat }: KeyRule, proofItem?: string): string {
  const asValue = `"${key}: ${proofItem ?? valueFormat?.shape ?? '<value>'}"`;
  const asList = `"${key}:" then "- ${proofItem ?? itemFormat?.shape ?? '<item>'}" lines`;
  if (shape === 'value') return asValue;
  return shape === 'list' ? asList : `${asValue} or ${asList}`;
}

export function isMet({ key, values }: KeyCondition, fields: Fields): boolean {
  const value = fields[key];
  return typeof value === 'string' && values.includes(value);
}

export function whenText({ key, values }: KeyCondition): string {
  return `when ${key} is ${eitherOf(values)}`;
}

export function isRequired(required: KeyRule['required'], fields: Fields): boolean {
  if (typeof required === 'boolean') return required;
  if ('unlessGiven' in required) return required.unlessGiven.every((key) => fields[key] === undefined);
  return isMet(required, fields);
}

export function requiredWhenText(required: KeyCondition | KeyAbsence): string {
  if (!('unlessGiven' in required)) return whenText(required);
  const { unlessGiven, items } = required;
  const unless = `unless you give ${eitherOf(unlessGiven)}`;
  return items === undefined ? unless : `for ${items.join(' and ')}, ${unless}`;
}

export function choicesText(choices: readonly string[]): string {
  return `one of ${choices.join('|')}`;
}

export function missingProblem(rule: KeyRule): string {
  const parts = [`${rule.key} is missing, expected ${shapeOf(rule)}`];
  if (rule.choices !== undefined) parts.push(choicesText(rule.choices));
  if (typeof rule.required !== 'boolean') parts.push(requiredWhenText(rule.required));
  return parts.join(', ');
}
