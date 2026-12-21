import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Options } from './types.ts';

// A file a crash cut short is set aside as <file>.corrupt and said once; the watcher carries on from `fallback`.
export function readJson<T>(o: Options, file: string, fallback: T): T {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    renameSync(file, `${file}.corrupt`);
    o.post(
      `watch: note — ${path.relative(o.paths.state, file)} was unreadable (${(err as Error).message.split('\n')[0]}); ` +
        `kept as ${path.basename(file)}.corrupt and started afresh`,
    );
    return fallback;
  }
}
// Written whole or not at all: a crash mid-write leaves the old file.
export function writeJson(file: string, value: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(temp, file);
}
