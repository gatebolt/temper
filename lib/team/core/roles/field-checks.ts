import type { Fields } from '../types.ts';

const WHOLE_NUMBER_ABOVE_ZERO = /^[1-9]\d*$/;

export function positiveCountProblem(fields: Fields, key: string): string | null {
  const value = fields[key];
  if (typeof value !== 'string') return `${key}: expected "${key}: <value>"`;
  return WHOLE_NUMBER_ABOVE_ZERO.test(value) ? null : `${key}: a whole number above 0: ${value}`;
}
