import { isTemperComment, movedTo } from '../board.ts';
import type { Card, Comment } from '../board.ts';
import { COLUMN } from '../workflow.ts';
import type { Ctx, Options } from './types.ts';
import { loadBoardState, saveBoardState } from './card-state.ts';

export const sortByCreated = (comments: Comment[]) =>
  [...comments].sort((a, b) => (Date.parse(a.createdAt as string) || 0) - (Date.parse(b.createdAt as string) || 0));
const quoted = (text: string) =>
  text
    .split('\n')
    .map((l) => `> ${l}`)
    .join('\n');

// Done-card comments after "Moved to Done" are follow-ups; one known Done card is re-read per cycle to spare the
// rate limit.
export async function followUps(o: Options, ctx: Ctx) {
  const state = loadBoardState(o, ctx);
  const handled = new Set(state.handledComments ?? []);
  const known = new Set(state.doneCards ?? []);
  const { toRead, nextCursor } = doneCardsToRead(ctx, known, state.scanCursor ?? 0);
  const save = () =>
    saveBoardState(o, ctx, {
      ...loadBoardState(o, ctx),
      handledComments: [...handled],
      doneCards: [...known],
      scanCursor: nextCursor,
    });

  for (const card of toRead) {
    const comments = sortByCreated(await ctx.board.comments(card));
    if (!known.has(card.id)) {
      handleUpToDone(comments, handled);
      known.add(card.id);
      save();
    }
    for (const c of comments) {
      const text = followUpText(c, handled);
      if (!text) continue;
      await makeFollowUp(ctx, card, text);
      handled.add(c.id);
      ctx.dirty = true;
      save();
    }
  }
  save();
}

// Every Done card new to the board, and one known Done card in turn.
function doneCardsToRead(ctx: Ctx, known: Set<string>, cursor: number) {
  const done = ctx.cards.filter((c) => c.column === COLUMN.done && c.type !== null && c.type !== 'initiative');
  const fresh = done.filter((c) => !known.has(c.id));
  const old = done.filter((c) => known.has(c.id));
  return {
    toRead: [...fresh, ...(old.length ? [old[cursor % old.length]] : [])],
    nextCursor: old.length ? (cursor + 1) % old.length : 0,
  };
}

// The comments of a card new to the scan, up to its last move to Done, are its build, not follow-ups.
function handleUpToDone(comments: Comment[], handled: Set<string>) {
  const doneAt = comments.findLastIndex((c) => movedTo(c.content) === COLUMN.done);
  for (const c of doneAt >= 0 ? comments.slice(0, doneAt) : comments) handled.add(c.id);
}

// A person's comment not yet followed up, or null.
function followUpText(c: Comment, handled: Set<string>) {
  const text = String(c.content ?? '').trim();
  return handled.has(c.id) || isTemperComment(text) || !text ? null : text;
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
