import { existsSync, readFileSync, rmSync } from 'node:fs';
import { clearTreeCache, sessionBytes } from '../agent-tree.ts';
import type { Board, Card } from '../board.ts';
import { redact } from '../events.ts';
import { buildRecord, recordParts } from '../session-record.ts';
import {
  findTranscript,
  gzipParts,
  keepTranscript,
  partSize,
  requireRegular,
  uploadParts,
  withJsonForms,
} from '../transcripts.ts';
import { firstLine } from '../watch/text.ts';
import type { Options } from '../watch/types.ts';
import { committedFilesIn } from './card-branch.ts';
import { sourceCopiesDir } from './core/card-files.ts';
import type { Link } from './core/ticket/story.ts';
import { roleSessionFiles, type RoleOrder } from './role-command.ts';

export type SessionFiles = {
  attachStartMessage(session: { sessionId: string; startMessage: string }): Promise<Link[]>;
  attachHistory(order: RoleOrder): Promise<Link[]>;
  deleteLocalCopies(sessionId: string): void;
};

type Upload = { name: string; bytes: Buffer; contentType: string };
type Batch = { waiting: Upload[]; links: Link[] };
type Session = { options: Options; order: RoleOrder };

const GZIP = 'application/gzip';
const MARKDOWN = 'text/markdown';
const PLAIN_TEXT = 'text/plain';
const ANY_BYTES = 'application/octet-stream';
const MEGABYTE = 1024 * 1024;

export function sessionFiles(options: Options, board: Board, card: Card): SessionFiles {
  const startMessages = new Map<string, Batch>();
  const histories = new Map<string, Batch>();

  async function attachOnce(batches: Map<string, Batch>, sessionId: string, read: () => Upload[]): Promise<Link[]> {
    const batch = batches.get(sessionId) ?? { waiting: read(), links: [] };
    batches.set(sessionId, batch);
    while (batch.waiting.length > 0) {
      const [next] = batch.waiting;
      const { url } = await board.upload(card.id, next);
      batch.links.push({ name: next.name, url });
      batch.waiting.shift();
    }
    return [...batch.links];
  }

  return {
    attachStartMessage: ({ sessionId, startMessage }) =>
      attachOnce(startMessages, sessionId, () =>
        redactedUploads(options, `${sessionId}.start-message.md`, Buffer.from(startMessage), MARKDOWN),
      ),
    attachHistory: (order) =>
      attachOnce(histories, order.invocation.sessionId, () => historyUploads({ options, order })),
    deleteLocalCopies(sessionId) {
      const { stderr, snapshots } = roleSessionFiles(options, sessionId);
      for (const file of [stderr, snapshots]) rmSync(file, { force: true });
    },
  };
}

function historyUploads(session: Session): Upload[] {
  const sources = session.order.invocation.role === 'researcher' ? sourceUploads(session) : [];
  return [...logUploads(session), ...stderrUploads(session), ...sources];
}

function logUploads(session: Session): Upload[] {
  const { options, order } = session;
  const { sessionId, ticket } = order.invocation;
  const from = findTranscript(options.env.HOME ?? options.home, sessionId, options.env);
  if (from === null) {
    note(session, `session ${sessionId} left no log to attach`);
    return [];
  }
  return uploadsOrNote(session, 'log', () => {
    const file = keepTranscript({ from, stateDir: options.paths.state, ticket, sessionId });
    const rawLog = uploadParts({ file, secrets: options.secrets(), limit: options.limits.uploadLimitBytes });
    return [
      ...uploadsOrNote(session, 'readable log', () => readableLogUploads(options, file)),
      ...rawLog.map((part) => ({ ...part, contentType: GZIP })),
    ];
  });
}

function readableLogUploads({ limits, now, secrets }: Options, file: string): Upload[] {
  const bytes = sessionBytes(file);
  if (bytes > limits.treeLimitBytes) throw new Error(`it is too large to read (${Math.round(bytes / MEGABYTE)} MB)`);
  try {
    const parts = recordParts(buildRecord(file, { now: now() }), {
      secrets: secrets(),
      limit: limits.uploadLimitBytes,
    });
    return parts.map((part) => ({ ...part, contentType: MARKDOWN }));
  } finally {
    clearTreeCache();
  }
}

function stderrUploads(session: Session): Upload[] {
  const { options, order } = session;
  const { sessionId } = order.invocation;
  const { stderr } = roleSessionFiles(options, sessionId);
  if (!existsSync(stderr)) return [];
  return uploadsOrNote(session, 'stderr', () => {
    requireRegular(stderr);
    const bytes = readFileSync(stderr);
    return bytes.length === 0 ? [] : redactedUploads(options, `${sessionId}.stderr.log`, bytes, PLAIN_TEXT);
  });
}

function sourceUploads(session: Session): Upload[] {
  const { options, order } = session;
  const folder = sourceCopiesDir(order.invocation.slug);
  return committedFilesIn(order.worktree, 'HEAD', folder).flatMap(({ path, bytes }) => {
    const name = path.slice(folder.length);
    if (bytes.length > 0) return redactedUploads(options, name, bytes, ANY_BYTES);
    note(session, `the source copy ${name} is empty, so it is not attached`);
    return [];
  });
}

function redactedUploads(options: Options, name: string, content: Buffer, contentType: string): Upload[] {
  const { uploadLimitBytes } = options.limits;
  const forms = withJsonForms(options.secrets());
  const bytes = redactBytes(content, forms);
  const safeName = redact(name, forms);
  if (bytes.length <= partSize(uploadLimitBytes)) return [{ name: safeName, bytes, contentType }];
  return gzipParts(safeName, bytes, uploadLimitBytes).map((part) => ({ ...part, contentType: GZIP }));
}

// Latin-1 gives every byte its own character, so a file that is not text comes back unchanged.
function redactBytes(bytes: Buffer, secrets: string[]): Buffer {
  const secretsAsLatin1 = secrets.map((secret) => Buffer.from(secret).toString('latin1'));
  return Buffer.from(redact(bytes.toString('latin1'), secretsAsLatin1), 'latin1');
}

function uploadsOrNote(session: Session, what: string, read: () => Upload[]): Upload[] {
  try {
    return read();
  } catch (err) {
    note(session, `the ${what} of session ${session.order.invocation.sessionId} is not attached: ${firstLine(err)}`);
    return [];
  }
}

function note({ options, order }: Session, text: string): void {
  const { ticket, role } = order.invocation;
  options.post(`${ticket} ${role}: note — ${redact(text, withJsonForms(options.secrets()))}`);
}
