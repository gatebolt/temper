// QA's screenshots (spec story 41): uploaded to the card its session checked and linked in its role comment. Only
// files inside the card worktree's .scratch/<slug>/shots/ go up; any other path is refused and said once. A failed
// upload is noted, never fatal.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Board, Card } from '../board.ts';
import { worktreeOf } from './branch.ts';
import { handoffFor } from './handoff.ts';
import type { CardFacts, Event } from './types.ts';

type Ended = Extract<Event, { kind: 'session-ended' }>;
type Where = { clone: string; board: Pick<Board, 'upload'> };

const IMAGE: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
};

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

// The screenshot's real path when it is a file inside the shots folder, else null.
function inside(shots: string | null, worktree: string, given: string): string | null {
  const file = real(path.resolve(worktree, given));
  if (!shots || !file || !file.startsWith(shots + path.sep)) return null;
  try {
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

// The paths a QA handoff lists; `none — <why>` lists none.
function listed(facts: Pick<CardFacts, 'handoffs'>, sessionId: string): string[] {
  const h = handoffFor(facts.handoffs, sessionId);
  if (h?.role !== 'qa') return [];
  return [h.fields.screenshots ?? []].flat().filter((s) => s.trim() && !/^none\b/i.test(s.trim()));
}

async function send(where: Where, card: Pick<Card, 'id'>, file: string) {
  const name = path.basename(file);
  const contentType = IMAGE[path.extname(file).toLowerCase()];
  const sent = { name, bytes: readFileSync(file), ...(contentType ? { contentType } : {}) };
  return (await where.board.upload(card.id, sent)).url;
}

// The session's end with its screenshots' lines added to its comment's notes; the event as it was when there are none.
export async function withShots(
  where: Where,
  card: Pick<Card, 'id' | 'ticket'>,
  facts: Pick<CardFacts, 'handoffs' | 'slug'>,
  event: Ended,
): Promise<Ended> {
  const given = listed(facts, event.sessionId);
  if (!given.length) return event;
  const worktree = worktreeOf(where.clone, card.ticket, facts.slug);
  const shots = real(path.join(worktree, '.scratch', facts.slug, 'shots'));
  const links: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  for (const p of given) {
    const file = inside(shots, worktree, p);
    if (!file) refused.push(p);
    else
      await send(where, card, file).then(
        (url) => links.push(`[${path.basename(file)}](${url})`),
        (err: Error) => failed.push(`Screenshot ${path.basename(file)} not uploaded: ${err.message.split('\n')[0]}`),
      );
  }
  const lines = [
    ...(links.length ? [`Screenshots: ${links.join(', ')}`] : []),
    ...(refused.length
      ? [`Screenshots refused (missing, or outside .scratch/${facts.slug}/shots/): ${refused.join(', ')}`]
      : []),
    ...failed,
  ];
  return { ...event, ran: { ...event.ran, notes: [...(event.ran.notes ?? []), ...lines] } };
}
