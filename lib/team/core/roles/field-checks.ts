import { itemsOf } from '../handoff-lines.ts';
import type { Fields } from '../types.ts';

const WHOLE_NUMBER_ABOVE_ZERO = /^[1-9]\d*$/;
const COMMIT_SHA = /^[0-9a-f]{7,40}$/;

export function commitProblem(fields: Fields): string | null {
  const bad = itemsOf(fields.commit).find((sha) => !COMMIT_SHA.test(sha));
  return bad === undefined ? null : `commit: a sha is 7 to 40 lowercase hex characters: ${bad}`;
}

export function positiveCountProblem(fields: Fields, key: string): string | null {
  const value = fields[key];
  if (typeof value !== 'string') return `${key}: expected "${key}: <value>"`;
  return WHOLE_NUMBER_ABOVE_ZERO.test(value) ? null : `${key}: a whole number above 0: ${value}`;
}
