import type { BlockingFinding, Fields, Finding, KeyRule, TextFormat } from '../types.ts';

const WHOLE_NUMBER_ABOVE_ZERO = /^[1-9]\d*$/;

export const VERDICT: KeyRule = { key: 'verdict', shape: 'value', required: true, choices: ['clean', 'blocking'] };

export function askWhen(key: string, value: string): KeyRule {
  return { key: 'ask', shape: 'value', required: { key, values: [value] }, choices: ['architect', 'tech-lead'] };
}

const SHA: TextFormat = { shape: '<sha>', pattern: /^[0-9a-f]{7,40}$/ };

export const COMMIT: KeyRule = {
  key: 'commit',
  shape: 'value-or-list',
  required: true,
  valueFormat: SHA,
  itemFormat: SHA,
};

export function blockingIn(findings: readonly Finding[]): BlockingFinding[] {
  return findings.filter((finding) => finding.severity === 'blocking');
}

export function verdictProblem(fields: Fields, blocking: readonly BlockingFinding[]): string | null {
  if (fields.verdict === 'blocking')
    return blocking.length > 0 ? null : 'verdict: blocking needs at least one blocking finding';
  return blocking.length === 0 ? null : `verdict: clean has no blocking findings, but ${blocking[0].id} is blocking`;
}

export function positiveCountProblem(fields: Fields, key: string): string | null {
  const value = fields[key];
  if (typeof value !== 'string') return `${key}: expected "${key}: <value>"`;
  return WHOLE_NUMBER_ABOVE_ZERO.test(value) ? null : `${key}: a whole number above 0: ${value}`;
}
