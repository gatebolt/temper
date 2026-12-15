import { mkdirSync, appendFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function redact(text, secrets = []) {
  let out = String(text);
  for (const secret of secrets) if (secret) out = out.split(secret).join('***');
  return out;
}

export function eventLogPath(projectId, home = os.homedir()) {
  return path.join(home, '.claude', 'temper-auto', projectId, 'events.log');
}

export function appendEvent(projectId, line, { home, secrets = [], now = () => new Date() } = {}) {
  const file = eventLogPath(projectId, home);
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, `${now().toISOString()} ${redact(line, secrets)}\n`);
}
