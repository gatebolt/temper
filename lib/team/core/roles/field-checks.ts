import { itemsOf } from '../handoff-lines.ts';
import type { BlockingFinding, Fields, Finding, KeyRule } from '../types.ts';

const WHOLE_NUMBER_ABOVE_ZERO = /^[1-9]\d*$/;
const COMMIT_SHA = /^[0-9a-f]{7,40}$/;

export const VERDICT: KeyRule = { key: 'verdict', shape: 'value', required: true, choices: ['clean', 'blocking'] };

export const COMMIT: KeyRule = { key: 'commit', shape: 'value-or-list', required: true };

export function blockingIn(findings: readonly Finding[]): BlockingFinding[] {
  return findings.filter((finding) => finding.severity === 'blocking');
}

export function verdictProblem(fields: Fields, blocking: readonly BlockingFinding[]): string | null {
  if (fields.verdict === 'blocking')
    return blocking.length > 0 ? null : 'verdict: blocking needs at least one blocking finding';
  return blocking.length === 0 ? null : `verdict: clean has no blocking findings, but ${blocking[0].id} is blocking`;
}

export function commitProblem(fields: Fields): string | null {
  const bad = itemsOf(fields.commit).find((sha) => !COMMIT_SHA.test(sha));
  return bad === undefined ? null : `commit: a sha is 7 to 40 lowercase hex characters: ${bad}`;
}

export function positiveCountProblem(fields: Fields, key: string): string | null {
  const value = fields[key];
  if (typeof value !== 'string') return `${key}: expected "${key}: <value>"`;
  return WHOLE_NUMBER_ABOVE_ZERO.test(value) ? null : `${key}: a whole number above 0: ${value}`;
}
