import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { clearTreeCache, sessionBytes } from '../agent-tree.ts';
import { redact } from '../events.ts';
import { buildRecord, recordParts } from '../session-record.ts';
import {
  everySubagentFile,
  findTranscript,
  gzipParts,
  keepTranscript,
  partSize,
  requireRegular,
  uploadParts,
  withJsonForms,
} from '../transcripts.ts';
import type { Options } from '../watch/types.ts';
import { committedFile, committedFilesIn } from './card-branch.ts';
import type { RoleOrder } from './card-types.ts';
import { researchNotesDir, screenshotsDir, sourceCopiesDir } from './core/card-files.ts';
import { fileName, isPathInRepo } from './core/paths.ts';
import { roleSessionFiles } from './role-command.ts';
import { reasonOf } from './session-result.ts';
import { readInside } from './worktree-safety.ts';

export type UploadPart = { name: string; bytes: Buffer; contentType: string };
export type LocalFile = { name: string; keptAt: string | null; read: () => UploadPart[] };

const GZIP = 'application/gzip';
const MARKDOWN = 'text/markdown';
const PLAIN_TEXT = 'text/plain';
const ANY_BYTES = 'application/octet-stream';
// A Researcher chooses the names, and one could be that of a session's log.
const SOURCE_PREFIX = 'source-';
const MEGABYTE = 1024 * 1024;

export function startMessageFile(options: Options, sessionId: string, startMessage: string): LocalFile {
  const name = `${sessionId}.start-message.md`;
  return {
    name,
    keptAt: roleSessionFiles(options, sessionId).startMessage,
    read: () => redactedParts(options, name, Buffer.from(startMessage), MARKDOWN),
  };
}

export function historyFiles(options: Options, order: RoleOrder, named: readonly string[]): LocalFile[] {
  const { sessionId } = order.invocation;
  return [
    ...logFiles(options, order.invocation),
    ...stderrFiles(options, sessionId),
    ...workFiles(options, order, named),
  ];
}

function workFiles(options: Options, order: RoleOrder, named: readonly string[]): LocalFile[] {
  switch (order.invocation.role) {
    case 'researcher':
      return [...sourceFiles(options, order), ...notesFiles(options, order, named)];
    case 'architect':
      return named.map((file) => projectDesignFile(options, order, file));
    default:
      return screenshotFiles(options, order, named);
  }
}

function projectDesignFile(options: Options, { worktree }: RoleOrder, file: string): LocalFile {
  const name = 'project-design.md';
  const read = () => {
    const text = committedFile(worktree, 'HEAD', file);
    if (text === null) throw new Error('it is not committed');
    return redactedParts(options, name, Buffer.from(text), MARKDOWN);
  };
  return { name, keptAt: path.join(worktree, file), read };
}

export function keepLog(options: Options, { ticket, sessionId }: { ticket: string; sessionId: string }): string | null {
  let claudesCopy: string | null;
  try {
    claudesCopy = claudesCopyOf(options, sessionId);
  } catch (err) {
    const reason = reasonOf(err, options);
    options.post(`${ticket} watch: note — the log of session ${sessionId} cannot be looked for: ${reason}`);
    return null;
  }
  return claudesCopy === null ? null : keptOrClaudesCopy(options, ticket, sessionId, claudesCopy);
}

function claudesCopyOf(options: Options, sessionId: string): string | null {
  return findTranscript(options.env.HOME ?? options.home, sessionId, options.env);
}

export function logFiles(options: Options, { sessionId, ticket }: { sessionId: string; ticket: string }): LocalFile[] {
  const name = `${sessionId}.jsonl`;
  let claudesCopy: string | null;
  try {
    claudesCopy = claudesCopyOf(options, sessionId);
  } catch (err) {
    return [unreadable(name, null, err)];
  }
  if (claudesCopy === null) return [unreadable(name, null, new Error('the session left no log'))];
  const log = keptOrClaudesCopy(options, ticket, sessionId, claudesCopy);
  return [
    { name: `${sessionId}.log.md`, keptAt: log, read: () => readableLogParts(options, log) },
    { name, keptAt: log, read: () => rawLogParts(options, log) },
    ...subagentLogFiles(options, sessionId, { claudesCopy, log }),
  ];
}

function keptOrClaudesCopy(options: Options, ticket: string, sessionId: string, claudesCopy: string): string {
  try {
    return keepTranscript({ from: claudesCopy, stateDir: options.paths.state, ticket, sessionId });
  } catch (err) {
    const reason = reasonOf(err, options);
    options.post(`${ticket} watch: note — the log of session ${sessionId} is not kept on the VM: ${reason}`);
    return claudesCopy;
  }
}

function subagentLogFiles(
  options: Options,
  sessionId: string,
  { claudesCopy, log }: { claudesCopy: string; log: string },
): LocalFile[] {
  const folderBeside = (file: string) => path.join(path.dirname(file), sessionId, 'subagents');
  try {
    return everySubagentFile(claudesCopy).map((original) => {
      const copy = path.join(folderBeside(log), path.basename(original));
      const file = existsSync(copy) ? copy : original;
      const read = () => rawLogParts(options, file).map((part) => ({ ...part, name: `${sessionId}.${part.name}` }));
      return { name: `${sessionId}.${path.basename(file)}`, keptAt: file, read };
    });
  } catch (err) {
    return [unreadable(`${sessionId}.subagents`, folderBeside(claudesCopy), err)];
  }
}

function unreadable(name: string, keptAt: string | null, why: unknown): LocalFile {
  return {
    name,
    keptAt,
    read: () => {
      throw why;
    },
  };
}

function rawLogParts({ secrets, limits }: Options, file: string): UploadPart[] {
  requireRegular(file);
  return asGzip(uploadParts({ file, secrets: secrets(), limit: limits.uploadLimitBytes }));
}

function readableLogParts({ limits, now, secrets }: Options, file: string): UploadPart[] {
  requireRegular(file);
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

function stderrFiles(options: Options, sessionId: string): LocalFile[] {
  const { stderr } = roleSessionFiles(options, sessionId);
  const found = lstatSync(stderr, { throwIfNoEntry: false });
  if (found === undefined || (found.isFile() && found.size === 0)) return [];
  const name = `${sessionId}.stderr.log`;
  const read = () => {
    requireRegular(stderr);
    return redactedParts(options, name, readFileSync(stderr), PLAIN_TEXT);
  };
  return [{ name, keptAt: stderr, read }];
}

function sourceFiles(options: Options, { invocation, worktree }: RoleOrder): LocalFile[] {
  const folder = sourceCopiesDir(invocation.slug);
  return committedFilesIn(worktree, 'HEAD', folder).map((file) => {
    const name = sourceName(options, file.path.slice(folder.length));
    return {
      name,
      keptAt: path.join(worktree, file.path),
      read: () => redactedParts(options, name, file.bytes, ANY_BYTES),
    };
  });
}

function notesFiles(options: Options, { invocation, worktree }: RoleOrder, notes: readonly string[]): LocalFile[] {
  return notes.map((file) => {
    const shownPath = redact(file, withJsonForms(options.secrets()));
    const name = `${SOURCE_PREFIX}${fileName(shownPath)}`;
    const read = () => redactedParts(options, name, committedNotes(worktree, invocation.slug, file), ANY_BYTES);
    return { name, keptAt: path.join(worktree, shownPath), read };
  });
}

function committedNotes(worktree: string, slug: string, file: string): Buffer {
  const folder = researchNotesDir(slug);
  if (!isPathInRepo(file) || !file.startsWith(folder)) throw new Error(`it is not in ${folder}`);
  const committed = committedFilesIn(worktree, 'HEAD', file).find((found) => found.path === file);
  if (committed === undefined) throw new Error('it is not committed');
  return committed.bytes;
}

function sourceName(options: Options, name: string): string {
  return `${SOURCE_PREFIX}${redact(name, withJsonForms(options.secrets()))}`;
}

function screenshotFiles(
  options: Options,
  { invocation, worktree }: RoleOrder,
  screenshots: readonly string[],
): LocalFile[] {
  const folder = screenshotsDir(invocation.slug);
  const { uploadLimitBytes } = options.limits;
  return [...new Set(screenshots)].map((file) => {
    const name = redact(file.slice(folder.length), withJsonForms(options.secrets()));
    return {
      name,
      keptAt: path.join(worktree, file),
      read: () => redactedParts(options, name, readInside(worktree, file, uploadLimitBytes), ANY_BYTES),
    };
  });
}

function redactedParts(options: Options, name: string, content: Buffer, contentType: string): UploadPart[] {
  if (content.length === 0) throw new Error('it is empty');
  const { uploadLimitBytes } = options.limits;
  const bytes = redactBytes(content, withJsonForms(options.secrets()));
  if (bytes.length <= partSize(uploadLimitBytes)) return [{ name, bytes, contentType }];
  return asGzip(gzipParts(name, bytes, uploadLimitBytes));
}

const asGzip = (parts: { name: string; bytes: Buffer }[]): UploadPart[] =>
  parts.map((part) => ({ ...part, contentType: GZIP }));

// Latin-1 gives every byte its own character, so a file that is not text comes back unchanged.
function redactBytes(bytes: Buffer, secrets: string[]): Buffer {
  const secretsAsLatin1 = secrets.map((secret) => Buffer.from(secret).toString('latin1'));
  return Buffer.from(redact(bytes.toString('latin1'), secretsAsLatin1), 'latin1');
}
