import type { Transcript } from '../session-comment.ts';
import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import { clearTreeCache, sessionBytes } from '../agent-tree.ts';
import { buildRecord, recordParts, redactRecord } from '../session-record.ts';
import type { SessionRecord } from '../session-record.ts';
import { findTranscript, keepTranscript, uploadParts, withJsonForms } from '../transcripts.ts';
import { firstLine } from './text.ts';
import type { CardRun, Ctx, Options } from './types.ts';

const READABLE_TYPE = 'text/markdown';

type Kept = { file?: string; note?: string } | null;

// The VM's copy of the session's transcript, kept for ever: its path, a note why there is none, or null for none.
export function keepSessionTranscript(o: Options, card: Card, run: CardRun): Kept {
  const from = findTranscript(o.env.HOME ?? o.home, run.sessionId, o.env);
  if (!from) return null;
  try {
    return { file: keepTranscript({ from, stateDir: o.paths.state, ticket: card.ticket, sessionId: run.sessionId }) };
  } catch (err) {
    o.post(`${card.ticket} watch: note — transcript not kept: ${firstLine(err)}`);
    return { note: `not kept — ${firstLine(err)}; Claude's copy is at ${from}` };
  }
}

// Uploaded redacted to the card, in parts if need be, then the readable record beside it. A failure is only noted:
// the transcript never holds up a card, and the readable record never holds up the raw one.
export async function uploadTranscript(
  o: Options,
  ctx: Ctx,
  card: Card,
  kept: Kept,
  readable: Readable,
): Promise<Transcript | null> {
  if (!kept?.file) return kept as Transcript | null;
  const links: { name: string; url: string }[] = [];
  try {
    const parts = uploadParts({ file: kept.file, secrets: o.secrets(), limit: o.limits.uploadLimitBytes });
    for (const part of parts) links.push({ name: part.name, url: (await ctx.board.upload(card.id, part)).url });
  } catch (err) {
    const reason = redact(firstLine(err), o.secrets());
    o.post(`${card.ticket} watch: note — transcript not uploaded: ${reason}`);
    return { note: `not uploaded — ${reason}; kept on the VM at ${kept.file}` };
  }
  const why = await uploadReadable(o, ctx, card, readable, links);
  if (!why) return { links };
  o.post(`${card.ticket} watch: note — readable record not attached: ${why}`);
  return { links, readable: why };
}

// Adds the readable parts' links to `links`; returns why they are not all there, or null.
async function uploadReadable(
  o: Options,
  ctx: Ctx,
  card: Card,
  readable: Readable,
  links: { name: string; url: string }[],
): Promise<string | null> {
  if (!readable) return null;
  if ('note' in readable) return readable.note;
  try {
    const parts = recordParts(readable.record, { secrets: o.secrets(), limit: o.limits.uploadLimitBytes });
    for (const part of parts) {
      links.push({
        name: part.name,
        url: (await ctx.board.upload(card.id, { ...part, contentType: READABLE_TYPE })).url,
      });
    }
    return null;
  } catch (err) {
    return redact(firstLine(err), o.secrets());
  }
}

// Why a session is too large to `what`, or null.
export function tooLarge(o: Options, file: string, what: 'draw' | 'read'): string | null {
  const bytes = sessionBytes(file);
  return bytes > o.limits.treeLimitBytes
    ? `session too large to ${what} (${Math.round(bytes / 1024 / 1024)} MB)`
    : null;
}

type Readable = { record: SessionRecord } | { note: string } | null;

// The readable record of the kept copy, redacted before its summary is cut for the comment, or null with none kept.
// Never throws: a record that can't be built is a note.
export function sessionRecord(o: Options, kept: Kept): Readable {
  if (!kept?.file) return null;
  try {
    const large = tooLarge(o, kept.file, 'read');
    if (large) return { note: large };
    const forms = withJsonForms(o.secrets());
    return {
      record: redactRecord(buildRecord(kept.file, { now: o.now() }), (text) => redact(text, forms, '[redacted]')),
    };
  } catch (err) {
    return { note: redact(firstLine(err), o.secrets()) };
  } finally {
    clearTreeCache();
  }
}
