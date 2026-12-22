export const DASH = '[—–]';

const LEADING_DOT_SLASH = /^\.\//;

export function repoPath(path: string): string {
  return path.replace(LEADING_DOT_SLASH, '');
}

export const LOCATION = '[^\\s:]+:\\d+';

export function fileOfLocation(location: string): string {
  return repoPath(location.slice(0, location.lastIndexOf(':')));
}

export function fileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}
