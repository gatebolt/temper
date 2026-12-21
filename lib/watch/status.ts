import type { Card } from '../board.ts';
import { prStore } from '../prs.ts';
import { COLUMN, LABEL, buildQueue } from '../workflow.ts';
import {
  type CurrentCard, type Options, type Ctx, type Memo, type StatusFile, readJson, writeJson,
} from './options.ts';

// A landed ticket stays In Progress while its PR waits on CI (or a human): only a fix brings it back to a session,
// so to the pick it is In Review. A PR left to the user ('blocked') or being fixed doesn't hold its card back.
export function asPicked(o: Options, cards: Card[]) {
  const waiting = new Set(prStore(o.paths.prs).all().filter((r) => ['ci', 'review'].includes(r.phase))
    .map((r) => r.cardId));
  const onPr = (c: Card) => waiting.has(c.id) && c.column === COLUMN.inProgress;
  return cards.map((c) => (onPr(c) ? { ...c, column: COLUMN.inReview } : c));
}

const queueOf = (o: Options, ctx: Ctx, current: string | undefined) =>
  buildQueue(asPicked(o, ctx.cards)).map((c) => c.ticket).filter((t) => t !== current);

const botIdentity = (m: Memo) => {
  const user = m.started ? m.keys?.botUser() : null;
  return user ? { name: user.name, email: user.email } : null;
};

// What status.json says of the boards. Until this watcher has read them, what the last one wrote stands.
function boardLists(o: Options, m: Memo): Pick<StatusFile, 'queue' | 'prs' | 'blocked' | 'paused'> {
  const ctxs = m.ctxs;
  if (!ctxs) {
    const saved = readJson<Partial<StatusFile> | null>(o, o.paths.status, null);
    return { queue: saved?.queue ?? [], prs: saved?.prs ?? [], blocked: saved?.blocked ?? [],
      paused: saved?.paused ?? [] };
  }
  const tickets = new Map(ctxs.flatMap((c) => c.cards.map((card) => [card.id, card.ticket])));
  const all = ctxs.flatMap((c) => c.cards);
  return {
    queue: ctxs.flatMap((c) => queueOf(o, c, m.current?.ticket)),
    prs: prStore(o.paths.prs).all().map((r) => ({ ticket: tickets.get(r.cardId) ?? null, url: r.url, phase: r.phase })),
    blocked: all.filter((c) => c.column === COLUMN.blocked).map((c) => c.ticket),
    paused: all.filter((c) => c.labels.includes(LABEL.paused)).map((c) => c.ticket),
  };
}

export function writeStatus(o: Options, m: Memo) {
  writeJson(o.paths.status, {
    updatedAt: new Date(o.now()).toISOString(),
    lastPollAt: m.lastPollAt,
    session: m.roleSession,
    droppedWrites: m.droppedWrites,
    version: m.version,
    current: m.current,
    ...boardLists(o, m),
    watcherPaused: m.watcherPaused,
    kaneoRequestsLastMinute: m.keys?.client().recentRequests() ?? 0,
    actingAs: botIdentity(m),
    skipped: [...m.skipped.values()],
  } satisfies StatusFile);
}

export function setCurrent(o: Options, m: Memo, current: CurrentCard | null) {
  m.current = current;
  writeStatus(o, m);
}
