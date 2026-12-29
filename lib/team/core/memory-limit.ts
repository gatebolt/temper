export const DEFAULT_LIMIT = 200_000;
export const LOWEST_LIMIT = 100_000;
const WARNING_SHARE = 0.6;

export function isLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= LOWEST_LIMIT;
}

export function limitInUse(setting: number | null): number {
  return setting ?? DEFAULT_LIMIT;
}

export function warnsAt(limit: number): number {
  return Math.round(limit * WARNING_SHARE);
}

export function percentOf(limit: number, tokens: number): number {
  return Math.round((tokens / limit) * 100);
}
