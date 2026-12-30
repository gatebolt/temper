export const DASH = '[—–]';

const LEADING_DOT_SLASH = /^\.\//;
const ENDS_SENTENCE = /[.?!]$/;

export function repoPath(path: string): string {
  return path.replace(LEADING_DOT_SLASH, '');
}

export const LOCATION = '[^\\s:]+:\\d+';

export const SESSION_ID = '[\\da-f]{8}(?:-[\\da-f]{4}){3}-[\\da-f]{12}';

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

// The later lines of an item are indented, so that they stay in it whatever they start with.
export function listLines(key: string, items: readonly string[]): string[] {
  return [`${key}:`, ...items.map((item) => `- ${item.replaceAll('\n', '\n  ')}`)];
}

export function valueOrListLines(key: string, values: readonly string[]): string[] {
  return values.length === 1 ? [`${key}: ${values[0]}`] : listLines(key, values);
}

export function minutesInWords(minutes: number): string {
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

export function asSentence(text: string): string {
  return ENDS_SENTENCE.test(text) ? text : `${text}.`;
}
