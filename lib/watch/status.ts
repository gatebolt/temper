import type { Card } from '../board.ts';
import { buildQueue } from '../build-queue.ts';
import { isNoLongerTeamsDraft, prStore } from '../prs.ts';
import { COLUMN, LABEL } from '../workflow.ts';
import { LONGEST_WITHOUT_CLAUDE_MS } from './refusals.ts';
import { loadBoardState } from './card-state.ts';
import type { Ctx, CurrentCard, Memo, Options, StatusFile } from './types.ts';
import { readJson, writeJson } from './json-file.ts';

// A ticket stays In Progress while its PR waits on CI, on a human, or on upkeep that has still to settle it: nothing
// of it is left to build, so to the pick it is In Review. In Ready, upkeep follows it again.
export function asPicked(o: Options, m: Memo, cards: Card[]) {
  const records = new Map(
    prStore(o.paths.prs)
      .all()
      .map((r) => [r.cardId, r]),
  );
  const onPr = ({ id, column }: Card) => {
    const rec = records.get(id);
    if (rec === undefined) return false;
    if (column === COLUMN.ready) return isNoLongerTeamsDraft(rec);
    return column === COLUMN.inProgress && (isNoLongerTeamsDraft(rec) || rec.failure !== undefined);
  };
  return cards.map((c) => (onPr(c) || isToTakeUp(o, m, c) ? { ...c, column: COLUMN.inReview } : c));
}

// A card that temper knows, in Ready: the next poll moves it to In Progress, where it goes on.
export function isToTakeUp(o: Options, m: Memo, card: Card): boolean {
  const { id, column } = card;
  if (column !== COLUMN.ready) return false;
  // Landing takes its label off first.
  return m.stoppedCards.has(id) || (m.finishedCards.has(id) && !isWithLandingOrUpkeep(o, card));
}

export function isWithLandingOrUpkeep(o: Options, { id, labels }: Card): boolean {
  const pullRequest = prStore(o.paths.prs).get(id);
  return labels.includes(LABEL.readyToLand) || (pullRequest !== null && isNoLongerTeamsDraft(pullRequest));
}

const queueOf = (o: Options, m: Memo, ctx: Ctx, current: string | undefined) =>
  buildQueue(asPicked(o, m, ctx.cards))
    .map((c) => c.ticket)
    .filter((t) => t !== current);

const botIdentity = (m: Memo) => {
  const user = m.started ? m.keys?.botUser() : null;
  return user ? { name: user.name, email: user.email } : null;
};

// What status.json says of the boards. Until this watcher has read them, what the last one wrote stands.
function boardLists(o: Options, m: Memo): Pick<StatusFile, 'queue' | 'prs' | 'blocked' | 'paused' | 'waitsForUser'> {
  const ctxs = m.ctxs;
  if (!ctxs) {
    const saved = readJson<Partial<StatusFile> | null>(o, o.paths.status, null);
    return {
      queue: saved?.queue ?? [],
      prs: saved?.prs ?? [],
      blocked: saved?.blocked ?? [],
      paused: saved?.paused ?? [],
      waitsForUser: null,
    };
  }
  const tickets = new Map(ctxs.flatMap((c) => c.cards.map((card) => [card.id, card.ticket])));
  const all = ctxs.flatMap((c) => c.cards);
  return {
    queue: ctxs.flatMap((c) => queueOf(o, m, c, currentCard(m)?.ticket)),
    prs: prStore(o.paths.prs)
      .all()
      .map((r) => ({ ticket: tickets.get(r.cardId) ?? null, url: r.url, phase: r.phase })),
    blocked: all.filter((c) => c.column === COLUMN.blocked).map((c) => c.ticket),
    paused: all.filter((c) => c.labels.includes(LABEL.paused)).map((c) => c.ticket),
    waitsForUser: m.isEachBoardLookedAt ? ctxs.flatMap((ctx) => waitsForUser(o, ctx)) : null,
  };
}

// Without the Initiatives that are only Blocked because of their cards.
function waitsForUser(o: Options, ctx: Ctx): NonNullable<StatusFile['waitsForUser']> {
  const { blockedByRule = [], waysOn = {} } = loadBoardState(o, ctx);
  return ctx.cards
    .filter(({ id, column }) => column === COLUMN.blocked && !blockedByRule.includes(id))
    .map(({ id, ticket }) => ({ ticket, needs: waysOn[id] ?? null }));
}

// What temper is at: a card that lands goes before the one being built, which waits for it.
const currentCard = (m: Memo) => m.current ?? m.build?.current() ?? null;

function waitsFor({ claudeMissingSince, claudeHold, build }: Memo): StatusFile['waitsFor'] {
  if (claudeMissingSince !== null) {
    const until = new Date(claudeMissingSince + LONGEST_WITHOUT_CLAUDE_MS).toISOString();
    return { what: 'claude-missing', until, ticket: null };
  }
  if (claudeHold !== null) return { what: claudeHold.why, until: null, ticket: claudeHold.ticket };
  return build?.waitsFor() ?? null;
}

export function writeStatus(o: Options, m: Memo) {
  writeJson(o.paths.status, {
    updatedAt: new Date(o.now()).toISOString(),
    version: m.version,
    current: currentCard(m),
    ...boardLists(o, m),
    watcherPaused: m.watcherPaused,
    kaneoRequestsLastMinute: m.keys?.client().recentRequests() ?? 0,
    actingAs: botIdentity(m),
    waitsFor: waitsFor(m),
    skipped: [...m.skipped.values()],
  } satisfies StatusFile);
}

export function setCurrent(o: Options, m: Memo, current: CurrentCard | null) {
  m.current = current;
  writeStatus(o, m);
}
