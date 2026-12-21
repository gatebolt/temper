// A role session's record on its card (TEMPER-88): the transcript kept on the VM, uploaded redacted, with the
// readable record beside it. A failure is only noted: the record never holds up a card.
import { clearTreeCache, sessionBytes } from '../agent-tree.ts';
import type { Card } from '../board.ts';
import { redact } from '../events.ts';
import { buildRecord, recordParts, redactRecord } from '../session-record.ts';
import { findTranscript, keepTranscript, uploadParts, withJsonForms } from '../transcripts.ts';
import { type Ctx, type Options, firstLine } from '../watch/options.ts';

const READABLE_TYPE = 'text/markdown';

type Links = { name: string; url: string }[];
// links: what was uploaded; readable: why the readable record is not among them.
export type Kept = { links?: Links; readable?: string };

function keep(o: Options, card: Card, sessionId: string): string | null {
  const from = findTranscript(o.env.HOME ?? o.home, sessionId, o.env);
  if (!from) return null;
  try {
    return keepTranscript({ from, stateDir: o.paths.state, ticket: card.ticket, sessionId });
  } catch (err) {
    o.post(`${card.ticket} watch: note — transcript not kept: ${firstLine(err)}`);
    return null;
  }
}

// Adds the readable parts' links to `links`; returns why they are not all there, or null.
async function uploadReadable(o: Options, ctx: Ctx, card: Card, file: string, links: Links): Promise<string | null> {
  try {
    const bytes = sessionBytes(file);
    if (bytes > o.limits.treeLimitBytes) return `session too large to read (${Math.round(bytes / 1024 / 1024)} MB)`;
    const forms = withJsonForms(o.secrets());
    const record = redactRecord(buildRecord(file, { now: o.now() }), (text) => redact(text, forms, '[redacted]'));
    for (const part of recordParts(record, { secrets: o.secrets(), limit: o.limits.uploadLimitBytes })) {
      links.push({
        name: part.name,
        url: (await ctx.board.upload(card.id, { ...part, contentType: READABLE_TYPE })).url,
      });
    }
    return null;
  } catch (err) {
    return redact(firstLine(err), o.secrets());
  } finally {
    clearTreeCache();
  }
}

export async function keepRecord(o: Options, ctx: Ctx, card: Card, session: { sessionId: string }): Promise<Kept> {
  const file = keep(o, card, session.sessionId);
  if (!file) return {};
  const links: Links = [];
  try {
    for (const part of uploadParts({ file, secrets: o.secrets(), limit: o.limits.uploadLimitBytes })) {
      links.push({ name: part.name, url: (await ctx.board.upload(card.id, part)).url });
    }
  } catch (err) {
    o.post(`${card.ticket} watch: note — transcript not uploaded: ${redact(firstLine(err), o.secrets())}`);
    return {};
  }
  const why = await uploadReadable(o, ctx, card, file, links);
  if (!why) return { links };
  o.post(`${card.ticket} watch: note — readable record not attached: ${why}`);
  return { links, readable: why };
}
