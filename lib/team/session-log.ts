import { readFileSync } from 'node:fs';
import { findTranscript, requireRegular, subagentFiles } from '../transcripts.ts';
import { readLoggedCommands, type SessionLog } from './core/logged-commands.ts';

const readText = (file: string) => readFileSync(file, 'utf8');

export function readSessionLog(home: string, sessionId: string, env: NodeJS.ProcessEnv): SessionLog {
  const file = findTranscript(home, sessionId, env);
  if (file === null) throw new Error(`no log for session ${sessionId}`);
  requireRegular(file);
  return readLoggedCommands({ session: readText(file), helpers: subagentFiles(file).map(readText) });
}
