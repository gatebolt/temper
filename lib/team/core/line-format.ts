export const DASH = '[—–]';

const LEADING_DOT_SLASH = /^\.\//;

export function repoPath(path: string): string {
  return path.replace(LEADING_DOT_SLASH, '');
}

export const LOCATION = '[^\\s:]+:\\d+';

export function fileOfLocation(location: string): string {
  return repoPath(location.slice(0, location.lastIndexOf(':')));
}

export function lineOfLocation(location: string): number {
  return Number(location.slice(location.lastIndexOf(':') + 1));
}

export function eitherOf(values: readonly string[]): string {
  const last = values.at(-1) ?? '';
  return values.length < 2 ? last : `${values.slice(0, -1).join(', ')} or ${last}`;
}

export function listLines(key: string, items: readonly string[]): string[] {
  return [`${key}:`, ...items.map((item) => `- ${item}`)];
}

export function valueOrListLines(key: string, values: readonly string[]): string[] {
  return values.length === 1 ? [`${key}: ${values[0]}`] : listLines(key, values);
}
