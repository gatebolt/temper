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

const isText = (v: unknown) => v === undefined || v === null || typeof v === 'string';
const isCount = (v: unknown) => typeof v === 'number' && Number.isFinite(v);

// Null unless the line is a record the rows can be made from.
export function readSession(line: string): SessionRecord | null {
  try {
    const v = JSON.parse(line);
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
    const { tokens } = v;
    const isTokens =
      tokens === undefined ||
      (tokens !== null &&
        typeof tokens === 'object' &&
        !Array.isArray(tokens) &&
        (Object.values(tokens) as ({ in?: unknown; out?: unknown } | null)[]).every((t) => t && isCount(t.in) && isCount(t.out)));
    const isValid =
      typeof v.at === 'string' &&
      !Number.isNaN(Date.parse(v.at)) &&
      typeof v.ticket === 'string' &&
      typeof v.outcome === 'string' &&
      isCount(v.minutes) &&
      (v.costUsd === undefined || v.costUsd === null || isCount(v.costUsd)) &&
      isTokens &&
      [v.type, v.repo, v.session, v.temper].every(isText);
    return isValid ? v : null;
  } catch {
    return null;
  }
}
