import { lstatSync, readFileSync } from 'node:fs';
import { findTranscript, subagentFiles } from '../transcripts.ts';
import { readLoggedCommands, type SessionLog } from './core/logged-commands.ts';

export function readSessionLog(
  home: string,
  sessionId: string,
  env: NodeJS.ProcessEnv,
): SessionLog | { unreadable: string } {
  try {
    const file = findTranscript(home, sessionId, env);
    if (file === null) return { unreadable: `no log for session ${sessionId} in Claude Code's projects folder` };
    if (!lstatSync(file).isFile()) return { unreadable: `${file} is not a regular file` };
    // A helper's log that can't be read fails the whole read: a command left out would be held against the role.
    return readLoggedCommands({
      session: readFileSync(file, 'utf8'),
      helpers: subagentFiles(file).map((helper) => readFileSync(helper, 'utf8')),
    });
  } catch (err) {
    return { unreadable: `the session's log couldn't be read: ${err instanceof Error ? err.message : String(err)}` };
  }
}
