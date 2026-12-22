export const DASH = '[—–]';

const LEADING_DOT_SLASH = /^\.\//;

export function repoPath(path: string): string {
  return path.replace(LEADING_DOT_SLASH, '');
}

export const LOCATION = '[^\\s:]+:\\d+';

export function fileOfLocation(location: string): string {
  return repoPath(location.slice(0, location.lastIndexOf(':')));
}

export function eitherOf(values: readonly (string | number)[]): string {
  return values.join(', ').replace(/, (?=[^,]*$)/, ' or ');
}

export function listLines(key: string, items: readonly string[]): string[] {
  return items.length === 0 ? [] : [`${key}:`, ...items.map((item) => `- ${item}`)];
}

export function valueOrListLines(key: string, values: readonly string[]): string[] {
  return values.length === 1 ? [`${key}: ${values[0]}`] : listLines(key, values);
}
