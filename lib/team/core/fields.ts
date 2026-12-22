import type { Fields } from './types.ts';

export function itemsOf(value: Fields[string] | undefined): string[] {
  return value === undefined ? [] : [value].flat();
}
