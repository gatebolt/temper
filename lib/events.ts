import { mkdirSync, appendFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { statePaths } from './paths.ts';

export function redact(text: unknown, secrets: string[] = [], replacement = '***') {
  let out = String(text);
  for (const secret of secrets) if (secret) out = out.split(secret).join(replacement);
  return out;
}

export const eventLogPath = (home = os.homedir()) => statePaths(home).events;

// One log for every board: a card's line starts with its ticket, as in `KAN-3 build: …`.
export function appendEvent(
  line: string,
  { home = os.homedir(), secrets = [], now = () => new Date() }: { home?: string; secrets?: string[]; now?: () => Date } = {},
) {
  const file = eventLogPath(home);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, `${now().toISOString()} ${redact(line, secrets)}\n`);
}
