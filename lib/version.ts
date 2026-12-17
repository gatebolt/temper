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
