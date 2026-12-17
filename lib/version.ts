import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const versionText = (version: string | null | undefined) => version ?? 'unknown';

export function readVersion(pluginDir: string): string | null {
  try {
    const { version } = JSON.parse(readFileSync(join(pluginDir, '.claude-plugin', 'plugin.json'), 'utf8'));
    return typeof version === 'string' ? version : null;
  } catch {
    return null;
  }
}

// Anything is newer than what can't be read as a version.
export function isNewer(version: string, than: string) {
  const [a, b] = [version, than].map((v) => /^(\d+)\.(\d+)\.(\d+)/.exec(v)?.slice(1).map(Number));
  if (!a || !b) return Boolean(a);
  const n = a.findIndex((part, i) => part !== b[i]);
  // 0.18.0 comes after 0.18.0-rc.1.
  return n < 0 ? than.includes('-') && !version.includes('-') : a[n] > b[n];
}
