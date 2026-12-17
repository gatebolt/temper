import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { redact } from './events.ts';

export const UPLOAD_LIMIT = 10 * 1024 * 1024;
// Room under Kaneo's limit for anything it counts beyond the bytes themselves; a limit too small for that room
// (only in tests) is halved instead.
const HEADROOM = 64 * 1024;

// Claude Code keeps a session's transcript at <config>/projects/<encoded cwd>/<session id>.jsonl.
export function findTranscript(home: string, sessionId: string, env: NodeJS.ProcessEnv = process.env) {
  const projects = path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'projects');
  if (!existsSync(projects)) return null;
  for (const dir of readdirSync(projects)) {
    const file = path.join(projects, dir, `${sessionId}.jsonl`);
    if (existsSync(file)) return file;
  }
  return null;
}

export function keepTranscript({ from, stateDir, ticket, sessionId }: {
  from: string; stateDir: string; ticket: string; sessionId: string;
}) {
  const dir = path.join(stateDir, 'transcripts', ticket);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const to = path.join(dir, `${sessionId}.jsonl`);
  copyFileSync(from, to);
  return to;
}

// A transcript is JSONL: a secret holding a quote, a backslash or a control character is stored escaped.
const withJsonForms = (secrets: string[]) => secrets.filter(Boolean)
  .flatMap((s) => [s, JSON.stringify(s).slice(1, -1)]).filter((s, i, all) => all.indexOf(s) === i);

// The gzipped, redacted transcript in parts that each fit under Kaneo's upload limit; joined, they gunzip whole.
export function uploadParts({ file, secrets, limit = UPLOAD_LIMIT }: { file: string; secrets: string[]; limit?: number }) {
  const id = path.basename(file, '.jsonl');
  const bytes = gzipSync(redact(readFileSync(file, 'utf8'), withJsonForms(secrets), '[redacted]'));
  const size = Math.max(limit - HEADROOM, Math.ceil(limit / 2));
  const chunks: Buffer[] = [];
  for (let at = 0; at < bytes.length; at += size) chunks.push(bytes.subarray(at, at + size));
  if (chunks.length === 1) return [{ name: `${id}.jsonl.gz`, bytes: chunks[0] }];
  return chunks.map((chunk, i) => ({ name: `${id}.jsonl.part${i + 1}of${chunks.length}.gz`, bytes: chunk }));
}
