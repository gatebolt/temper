import { itemsOf } from '../fields.ts';
import type { Fields } from '../types.ts';

const WHOLE_NUMBER_ABOVE_ZERO = /^[1-9]\d*$/;
const PATH_IN_REPO = /^[^\s/]\S*$/;

export function positiveCountProblem(fields: Fields, key: string): string | null {
  const value = itemsOf(fields[key]).join(' ');
  return WHOLE_NUMBER_ABOVE_ZERO.test(value) ? null : `${key}: a whole number above 0: ${value}`;
}

export function repoPathProblem(fields: Fields, key: string): string | null {
  const value = itemsOf(fields[key]).join(' ');
  return PATH_IN_REPO.test(value) ? null : `${key}: a path inside the repo, with no spaces: ${value}`;
}
