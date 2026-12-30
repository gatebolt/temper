import { HostError } from '../githost/host-error.ts';
import { prStore, type PrRecord } from '../prs.ts';
import { isToldOf, withWaiting } from '../team/core/pull-request/new-comments.ts';
import { seenReply, type Start } from '../team/core/pull-request/replies.ts';
import type { PrComment } from '../team/core/types.ts';
import { draftAgain } from '../team/take-up.ts';
import { mayStartRole } from '../team/waiting-for-claude.ts';
import { readPause } from '../vm/pause.ts';
import { ticketBeingBuilt } from './building.ts';
import { isFollowed } from './card-speaker.ts';
import { firstLine } from './text.ts';
import type { Ctx, CycleOptions, Memo, Options } from './types.ts';

// Never holds up the team: what GitHub does not take waits for the next poll.
export function answerSeenComments(o: CycleOptions, m: Memo, ctx: Ctx, { cardId, url }: PrRecord): void {
  const comments = m.seenComments.get(cardId);
  if (comments === undefined) return;
  // Upkeep has just dropped the record if the pull request has ended.
  const rec = prStore(o.paths.prs).get(cardId);
  if (rec === null) {
    m.seenComments.delete(cardId);
    return;
  }
  if (!ctx.cards.some((card) => card.id === cardId && isFollowed(card))) return;
  try {
    sayTheyAreRead(o, m, ctx, rec, comments);
    m.seenComments.delete(cardId);
  } catch (err) {
    o.noteOnce(`watch: note — ${url} does not say yet that temper read the new comments: ${firstLine(err)}`);
  }
}

function sayTheyAreRead(o: CycleOptions, m: Memo, ctx: Ctx, rec: PrRecord, comments: readonly PrComment[]): void {
  const { conversation } = ctx.host;
  const all = withWaiting(conversation.comments(rec.number), m.prReplies.get(rec.cardId) ?? []);
  const untold = comments.filter(({ id }) => !isToldOf(all, [id]));
  if (untold.length === 0) return;
  makeDraft(o, ctx, rec);
  conversation.post(rec.number, seenReply(untold, whenItStarts(o, m, rec.cardId)).text);
}

// When GitHub refuses it for good, the comments are answered all the same.
function makeDraft(o: CycleOptions, ctx: Ctx, rec: PrRecord): void {
  try {
    draftAgain(ctx.host, rec);
  } catch (err) {
    if (!(err instanceof HostError) || err.kind !== 'refused') throw err;
    o.noteOnce(`watch: note — ${rec.url} could not be made a draft again: ${firstLine(err)}`);
  }
}

export function whenItStarts(o: Options, m: Memo, cardId: string): Start {
  const ticket = ticketBeingBuilt(m);
  if (ticket !== null) return m.build?.card.id === cardId ? { kind: 'now' } : { kind: 'after', ticket };
  return { kind: isNextToStart(o, m, cardId) ? 'now' : 'later' };
}

function isNextToStart({ home }: Options, m: Memo, cardId: string): boolean {
  const isTemperReady = m.safetyNetProblem === null && m.claudeMissingSince === null && readPause(home) === null;
  // Not there yet when Kaneo refused the move of the card.
  const isOnlyOneToGoOn = m.saidToGoOn.has(cardId) && m.saidToGoOn.size === 1;
  return m.build === null && mayStartRole(m) && isTemperReady && isOnlyOneToGoOn;
}
