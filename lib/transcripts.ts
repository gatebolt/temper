import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { redact } from './events.ts';
import { promptTokensOf, type ModelTokens, type Usage } from './relay.ts';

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
  requireRegular(from);
  copyFileSync(from, to);
  const subagents = [...subagentFiles(from), ...subagentMetaFiles(from)];
  if (subagents.length) {
    const subDir = path.join(dir, sessionId, 'subagents');
    mkdirSync(subDir, { recursive: true, mode: 0o700 });
    for (const file of subagents) copyFileSync(file, path.join(subDir, path.basename(file)));
  }
  return to;
}

// A card session runs as the same user, so a transcript could be a FIFO or a link to /dev/zero: only regular files are read.
function isRegular(file: string) {
  try { return lstatSync(file).isFile(); } catch { return false; }
}
export function requireRegular(file: string) {
  if (!isRegular(file)) throw new Error(`${file} is not a regular file`);
}

const SUBAGENT_LOG = /^agent-.*\.jsonl$/;

// The subagents' transcripts sit beside the main one, in <session id>/subagents/.
function subagentFiles(file: string) {
  return subagentEntries(file, SUBAGENT_LOG);
}

// For a reader that must miss none: a log that is not a regular file is listed, and only a missing folder means none.
export function everySubagentFile(file: string) {
  try {
    return namedIn(subagentsDir(file), SUBAGENT_LOG);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

// Each agent's .meta.json is what makes it an agent to readTree, so the kept copy carries them too.
function subagentMetaFiles(file: string) {
  return subagentEntries(file, /^agent-.*\.meta\.json$/);
}

function subagentEntries(file: string, pattern: RegExp) {
  const dir = subagentsDir(file);
  if (!existsSync(dir)) return [];
  return namedIn(dir, pattern).filter(isRegular);
}

function subagentsDir(file: string) {
  return path.join(path.dirname(file), path.basename(file, '.jsonl'), 'subagents');
}

function namedIn(dir: string, pattern: RegExp) {
  return readdirSync(dir).filter((name) => pattern.test(name)).sort().map((name) => path.join(dir, name));
}

type Counts = { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number; output_tokens?: number };

// Tokens per model from a session's transcripts, subagents included. A message is written once per content block,
// so each message id counts once, by its last copy. Null when nothing counted.
export function transcriptUsage(file: string): Usage | null {
  if (!existsSync(file)) return null;
  requireRegular(file);
  const last = new Map<string, { model: string; usage: Counts }>();
  for (const name of [file, ...subagentFiles(file)]) {
    let text: string;
    try { text = readFileSync(name, 'utf8'); } catch (err) {
      if (name === file) throw err;
      continue;
    }
    for (const line of text.split('\n')) {
      let event: { type?: string; message?: { id?: unknown; model?: unknown; usage?: Counts } } | null;
      try { event = JSON.parse(line); } catch { continue; }
      const message = event?.type === 'assistant' ? event.message : undefined;
      if (typeof message?.id !== 'string' || typeof message.model !== 'string' || !message.usage || typeof message.usage !== 'object') continue;
      last.set(message.id, { model: message.model, usage: message.usage });
    }
  }
  if (!last.size) return null;
  const models: ModelTokens = {};
  let input = 0;
  let output = 0;
  const n = (v: unknown) => (Number.isFinite(v) ? (v as number) : 0);
  for (const { model, usage: u } of last.values()) {
    const tokensIn = promptTokensOf(u) ?? 0;
    const tokensOut = n(u.output_tokens);
    const entry = (models[model] ??= { in: 0, out: 0 });
    entry.in += tokensIn;
    entry.out += tokensOut;
    input += tokensIn;
    output += tokensOut;
  }
  return { input_tokens: input, output_tokens: output, cost_usd: null, models };
}

export function sessionUsage(home: string, sessionId: string, env: NodeJS.ProcessEnv): Usage | null {
  const file = findTranscript(home, sessionId, env);
  return file ? transcriptUsage(file) : null;
}

// A transcript is JSONL: a secret holding a quote, a backslash or a control character is stored escaped.
export const withJsonForms = (secrets: string[]) => secrets.filter(Boolean)
  .flatMap((s) => [s, JSON.stringify(s).slice(1, -1)]).filter((s, i, all) => all.indexOf(s) === i);

// The most bytes one upload part may hold under `limit`, leaving room for the multipart request around it.
export const partSize = (limit: number) => Math.max(limit - HEADROOM, Math.ceil(limit / 2));

// The gzipped, redacted transcript in parts that each fit under Kaneo's upload limit; joined, they gunzip whole.
export function uploadParts({ file, secrets, limit = UPLOAD_LIMIT }: { file: string; secrets: string[]; limit?: number }) {
  const text = redact(readFileSync(file, 'utf8'), withJsonForms(secrets), '[redacted]');
  return gzipParts(path.basename(file), text, limit);
}

export function gzipParts(name: string, content: string | Buffer, limit: number): { name: string; bytes: Buffer }[] {
  const bytes = gzipSync(content);
  const size = partSize(limit);
  const chunks: Buffer[] = [];
  for (let at = 0; at < bytes.length; at += size) chunks.push(bytes.subarray(at, at + size));
  if (chunks.length === 1) return [{ name: `${name}.gz`, bytes: chunks[0] }];
  return chunks.map((chunk, i) => ({ name: `${name}.part${i + 1}of${chunks.length}.gz`, bytes: chunk }));
}
