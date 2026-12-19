import { appendFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redact } from './events.ts';
import { statePaths } from './paths.ts';
import type { ModelTokens } from './relay.ts';

export type SessionRecord = {
  at: string; repo: string; ticket: string; type: string | null; session: string; temper: string | null;
  minutes: number; outcome: string; tokens: ModelTokens; costUsd: number | null;
};

// One line per card session, beside events.log; never rotated.
export function appendSession(record: SessionRecord, { home = os.homedir(), secrets = [] }: { home?: string; secrets?: string[] } = {}) {
  const file = statePaths(home).sessions;
  mkdirSync(path.dirname(file), { recursive: true });
  // Each string is redacted before it is quoted, so a secret holding a quote or backslash is still found.
  const clean = (value: unknown): unknown => (typeof value === 'string' ? redact(value, secrets)
    : Array.isArray(value) ? value.map(clean)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [redact(k, secrets), clean(v)]))
    : value);
  appendFileSync(file, `${JSON.stringify(clean(record))}\n`);
}

export function readSession(line: string): SessionRecord | null {
  try {
    const value = JSON.parse(line);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
    return typeof value.ticket === 'string' && typeof value.at === 'string' ? value : null;
  } catch {
    return null;
  }
}
