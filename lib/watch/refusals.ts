import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';
import { PLATFORM_REFUSAL } from '../preflight.cjs';

// The bot login can't be used: the watcher says why, waits, and stops rather than act as anyone else.
export class WatchRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WatchRefused';
  }
}

// Claude Code is away for a moment while it updates itself. Without it no card can run, so after this long the watcher
// stops instead of Blocking every card in turn.
export const LONGEST_WITHOUT_CLAUDE_MS = 10 * 60_000;
export class ClaudeMissing extends Error {
  declare detail: string;
  constructor(detail: string) {
    super('claude not found');
    this.name = 'ClaudeMissing';
    this.detail = detail;
  }
}

export const missingClaude = (command: string, code: unknown): ClaudeMissing | null =>
  code === 'ENOENT' || code === 'EACCES' ? new ClaudeMissing(`${command}: ${code}`) : null;

export class VersionChanged extends Error {
  declare from: string;
  declare to: string;
  constructor(from: string, to: string) {
    super(`installed version changed from ${from} to ${to}`);
    this.name = 'VersionChanged';
    this.from = from;
    this.to = to;
  }
}

const executable = (file: string) => {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

// An executable file, never a shell alias: the session is spawned without a shell.
export function resolveClaude(given?: string, env: NodeJS.ProcessEnv = process.env) {
  if (given !== undefined) {
    if (!path.isAbsolute(given) || !executable(given)) throw new ClaudeMissing(`${given} is not an executable file`);
    return given;
  }
  for (const dir of (env.PATH ?? '').split(':').filter(Boolean)) {
    const file = path.join(dir, 'claude');
    if (path.isAbsolute(file) && executable(file)) return file;
  }
  throw new ClaudeMissing('no claude on PATH');
}

export const UNSANDBOXED_WARNING = 'watch: warning — cards run unsandboxed: run the watcher only on a dedicated VM';
export class MacosRefused extends Error {
  constructor() {
    super(PLATFORM_REFUSAL);
    this.name = 'MacosRefused';
  }
}
