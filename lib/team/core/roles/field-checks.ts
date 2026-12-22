import type { BlockingFinding, Fields, Finding, KeyRule, Role, TextFormat } from '../types.ts';

const WHOLE_NUMBER_ABOVE_ZERO = /^[1-9]\d*$/;

export const BLOCKING_VERDICT = 'blocking';
export const VERDICT: KeyRule = {
  key: 'verdict',
  shape: 'value',
  required: true,
  choices: ['clean', BLOCKING_VERDICT],
};

const DECIDERS: readonly Role[] = ['architect', 'tech-lead'];

export function askWhen(key: string, value: string): KeyRule {
  return { key: 'ask', shape: 'value', required: false, requiredWhen: { key, values: [value] }, choices: DECIDERS };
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
  if (fields.verdict === BLOCKING_VERDICT)
    return blocking.length > 0 ? null : 'verdict: blocking needs at least one blocking finding';
  return blocking.length === 0 ? null : `verdict: clean has no blocking findings, but ${blocking[0].id} is blocking`;
}

export function positiveCountProblem(fields: Fields, key: string): string | null {
  const value = fields[key];
  if (typeof value !== 'string' || WHOLE_NUMBER_ABOVE_ZERO.test(value)) return null;
  return `${key}: a whole number above 0: ${value}`;
}
