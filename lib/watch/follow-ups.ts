import { isTemperComment, movedTo } from '../board.ts';
import type { Card, Comment } from '../board.ts';
import { COLUMN, epicRollUp, firstStarted } from '../workflow.ts';
import { type Options, type Ctx } from './options.ts';
import { loadBoardState, saveBoardState } from './card-state.ts';
import { sortByCreated, quoted } from './landing.ts';

type Seen = { handled: Set<string>; known: Set<string> };

// Every Done card not seen before, and one already known, chosen by the scan cursor.
function cardsToRead(cards: Card[], known: Set<string>, cursor: number) {
  const done = cards.filter((c) => c.column === COLUMN.done && c.type !== null && c.type !== 'initiative');
  const fresh = done.filter((c) => !known.has(c.id));
  const old = done.filter((c) => known.has(c.id));
  return { toRead: [...fresh, ...(old.length ? [old[cursor % old.length]] : [])], oldCount: old.length };
}

// A card seen for the first time: what was said before it went to Done is not a follow-up.
function markEarlierHandled(card: Card, comments: Comment[], seen: Seen) {
  const doneAt = comments.findLastIndex((c) => movedTo(c.content) === COLUMN.done);
  for (const c of doneAt >= 0 ? comments.slice(0, doneAt) : comments) seen.handled.add(c.id);
  seen.known.add(card.id);
}

async function makeFollowUp(ctx: Ctx, card: Card, text: string) {
  const gist = text.split('\n')[0].slice(0, 60);
  const made = await ctx.board.createCard({
    type: 'improvement',
    title: `Follow-up to ${card.ticket}: ${gist}`,
    description: `From a comment on ${card.ticket} (${card.title}):\n\n${quoted(text)}`,
    column: COLUMN.backlog,
  });
  await ctx.board.link(card.id, made.id, 'blocks');
}

// Done-card comments after "Moved to Done" are follow-ups; one known Done card is re-read per cycle to spare the
// rate limit.
export async function followUps(o: Options, ctx: Ctx) {
  const state = loadBoardState(o, ctx);
  const seen: Seen = { handled: new Set(state.handledComments ?? []), known: new Set(state.doneCards ?? []) };
  const cursor = state.scanCursor ?? 0;
  const { toRead, oldCount } = cardsToRead(ctx.cards, seen.known, cursor);
  const save = () => saveBoardState(o, ctx, {
    ...loadBoardState(o, ctx), handledComments: [...seen.handled], doneCards: [...seen.known],
    scanCursor: oldCount ? (cursor + 1) % oldCount : 0,
  });

  for (const card of toRead) {
    const comments = sortByCreated(await ctx.board.comments(card));
    if (!seen.known.has(card.id)) {
      markEarlierHandled(card, comments, seen);
      save();
    }
    for (const c of comments) {
      const text = String(c.content ?? '').trim();
      if (seen.handled.has(c.id) || isTemperComment(text) || !text) continue;
      await makeFollowUp(ctx, card, text);
      seen.handled.add(c.id);
      ctx.dirty = true;
      save();
    }
  }
  save();
}

// Land rolls an epic up to Testing after its last story; this catches Spikes and hand moves.
export async function rollUps(ctx: Ctx) {
  for (const epic of ctx.cards.filter((c) => c.type === 'epic')) {
    const children = ctx.cards.filter((c) => c.parentId === epic.id);
    const to = epicRollUp(epic, children);
    if (!to) continue;
    ctx.dirty = true;
    if (to === COLUMN.testing) await ctx.board.moveCard(epic.id, COLUMN.testing, 'Every child card is Done');
    else if (to === COLUMN.done) {
      await ctx.board.moveCard(epic.id, COLUMN.done, 'Every child card is Done; one child, so no whole-flow cycle');
    } else await ctx.board.moveCard(epic.id, to, `Rolled up: #${(firstStarted(children) as Card).number} has started`);
  }
}
