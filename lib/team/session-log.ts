import { readFileSync } from 'node:fs';
import { everySubagentFile, findTranscript, requireRegular } from '../transcripts.ts';
import { readLoggedCommands, type SessionLog } from './core/logged-commands.ts';

function readRegular(file: string): string {
  requireRegular(file);
  return readFileSync(file, 'utf8');
}

export function readSessionLog(home: string, sessionId: string, env: NodeJS.ProcessEnv): SessionLog {
  const file = findTranscript(home, sessionId, env);
  if (file === null) throw new Error(`no log for session ${sessionId}`);
  return readLoggedCommands({ session: readRegular(file), helpers: everySubagentFile(file).map(readRegular) });
}
