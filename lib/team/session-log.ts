import { lstatSync, readFileSync } from 'node:fs';
import { findTranscript, subagentFiles } from '../transcripts.ts';
import { readLoggedCommands, type SessionLog } from './core/logged-commands.ts';

type Unreadable = { unreadable: string };

class CannotRead extends Error {}

function reading<T>(what: string, read: () => T): T {
  try {
    return read();
  } catch (err) {
    throw new CannotRead(`${what} couldn't be read: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const textOf = (file: string) => reading(file, () => readFileSync(file, 'utf8'));

function helperFilesOf(file: string): string[] {
  const folder = file.replace(/\.jsonl$/, '/subagents');
  return reading(folder, () => subagentFiles(file));
}

function readFiles(file: string): SessionLog | Unreadable {
  if (!reading(file, () => lstatSync(file)).isFile()) return { unreadable: `${file} is not a regular file` };
  // A helper's log that can't be read fails the whole read: a command left out would be held against the role.
  const read = readLoggedCommands({ session: textOf(file), helpers: helperFilesOf(file).map(textOf) });
  return 'unreadable' in read ? { unreadable: `${file}: ${read.unreadable}` } : read;
}

export function readSessionLog(home: string, sessionId: string, env: NodeJS.ProcessEnv): SessionLog | Unreadable {
  try {
    const file = reading("Claude Code's projects folder", () => findTranscript(home, sessionId, env));
    if (file === null) return { unreadable: `no log for session ${sessionId} in Claude Code's projects folder` };
    return readFiles(file);
  } catch (err) {
    if (err instanceof CannotRead) return { unreadable: err.message };
    throw err;
  }
}
