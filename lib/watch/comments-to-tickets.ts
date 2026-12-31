import type { Card } from '../board.ts';
import { numberInPrLine } from '../pr-line.ts';
import { prStore } from '../prs.ts';
import { askedOn, commentTicketText, forOneTicket } from '../team/core/project/comment-ticket.ts';
import { ticketsBelow } from '../team/core/project/tree.ts';
import { namedInReplies } from '../team/core/pull-request/new-comments.ts';
import { isByTemper } from '../team/core/pull-request/reply-mark.ts';
import type { PrComment } from '../team/core/types.ts';
import { makeCardOnce, mayBeHalfMade, type WantedCard } from '../team/made-cards.ts';
import { redactedComments } from '../team/pull-request-replies.ts';
import { placeOf } from '../team/restored-card.ts';
import { COLUMN, treeOf } from '../workflow.ts';
import { sayStage, stageOf, threadOn } from './comment-replies.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import { conversationOf } from './pr-comments.ts';
import { projectBranchOf } from './project-branch.ts';
import { isProjectToFollow } from './project-upkeep.ts';
import { listAgain, refresh } from './sub-tickets.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

type OnProject = { o: CycleOptions; m: Memo; ctx: Ctx; initiative: Card };
// `cardId`: the Initiative for the last pull request, and the ticket for a small one. `updatedAt`: when GitHub has said
// it already.
type PullToRead = { cardId: string; number: number; url: string; updatedAt?: string };

// What people write on the last pull request of a project, and on its small ones that are merged, becomes tickets of the
// project. An open small one has a team that reads its comments.
export async function commentsToTickets(o: CycleOptions, m: Memo, ctx: Ctx): Promise<void> {
  for (const initiative of ctx.cards.filter((card) => isProjectToFollow(card, ctx.cards))) {
    if (o.signal?.aborted) return;
    await readProject({ o, m, ctx, initiative });
  }
}

// Each part is on its own, so that one that fails doesn't keep the others from their turn.
async function readProject(on: OnProject): Promise<void> {
  const last = prStore(on.o.paths.prs).get(on.initiative.id);
  const small = finishedPulls(on);
  const pulls = [...(last === null ? [] : [last]), ...small];
  // Before anything is asked of GitHub: nothing else finishes them.
  await finishHalfMade(on, new Set(pulls.map(({ number }) => number)));
  if (last !== null) await apart(on, on.initiative, () => readPull(on, last));
  if (small.length === 0) return;
  await apart(on, on.initiative, async () => {
    for (const pull of mergedOnes(on, small)) await apart(on, on.initiative, () => readPull(on, pull));
  });
}

const apart = ({ o }: OnProject, card: Card, work: () => Promise<void>): Promise<boolean> =>
  onCard(o, card.ticket, () => unlessItFails(o, card, work));

function finishedPulls({ ctx, initiative }: OnProject): PullToRead[] {
  const { repo } = ctx.host;
  const done = ticketsBelow(initiative, ctx.cards).filter(({ column }) => column === COLUMN.done);
  return done.flatMap((card) => {
    const number = numberInPrLine(card, repo);
    return number === null ? [] : [{ cardId: card.id, number, url: `https://github.com/${repo}/pull/${number}` }];
  });
}

function mergedOnes({ o, ctx, initiative }: OnProject, small: readonly PullToRead[]): PullToRead[] {
  const branch = projectBranchOf(o, ctx, initiative);
  if (branch === null) return [];
  const merged = ctx.host.conversation.mergedInto(branch);
  return small.flatMap((pull) => {
    const updatedAt = merged.get(pull.number);
    return updatedAt === undefined ? [] : [{ ...pull, updatedAt }];
  });
}

async function finishHalfMade(on: OnProject, numbers: ReadonlySet<number>): Promise<void> {
  const { m, ctx } = on;
  const isOfProject = ({ description }: Card) => numbers.has(askedOn(description)?.pullRequest ?? NaN);
  const halfMade = ctx.cards.filter(
    (card) => mayBeHalfMade(card) && !m.wholeCommentTickets.has(card.id) && isOfProject(card),
  );
  for (const ticket of halfMade) {
    await apart(on, ticket, () => makeWhole(on, { ...ticket, isIt: ({ id }) => id === ticket.id }));
  }
}

async function makeWhole(
  { m, ctx, initiative }: OnProject,
  { title, description, isIt }: Pick<WantedCard, 'title' | 'description' | 'isIt'>,
): Promise<void> {
  ctx.dirty = true;
  // It doesn't bring the last QA card back: only what is understood as a change does that, see `testLateTickets`.
  const waits = { blocks: null, reopensDone: false };
  const { id } = await makeCardOnce(ctx.board, {
    title,
    description,
    isIt,
    type: 'improvement',
    parent: initiative,
    ...waits,
  });
  m.wholeCommentTickets.add(id);
  await refresh(ctx);
}

async function readPull(on: OnProject, pull: PullToRead): Promise<void> {
  const { o, m, ctx, initiative } = on;
  const conversation = conversationOf(on, pull, pull.updatedAt);
  const thread = threadOn(ctx.host, pull.number);
  if (!conversation.isReadAlready) {
    const comments = forOneTicket(redactedComments(await withoutTicket(on, pull, thread.comments()), o));
    // Not noted as read after a ticket, as there can be more comments than fit on one.
    if (comments === null) conversation.noteAsRead();
    else await makeTicket(on, pull, comments);
  }
  const inProject = treeOf(initiative, ctx.cards);
  for (const ticket of ctx.cards.filter(({ description }) => askedOn(description)?.pullRequest === pull.number)) {
    // What becomes of one that the user took out of the project is not about this pull request.
    await sayStage({ o, m, ctx, thread }, ticket, inProject.includes(ticket) ? stageOf(ticket) : 'made');
  }
}

async function withoutTicket(on: OnProject, pull: PullToRead, all: readonly PrComment[]): Promise<PrComment[]> {
  const { ctx, initiative } = on;
  const told = namedInReplies(all);
  const byPeople = all.filter(({ id, text }) => !isByTemper(text) && !told.has(id));
  const isOnCard = ({ id }: PrComment) => ctx.cards.some((card) => isMadeOf(card, pull, [id]));
  if (byPeople.every(isOnCard)) return [];
  await listAgain(ctx);
  const fresh = byPeople.filter((comment) => !isOnCard(comment));
  if (fresh.length === 0 || pull.cardId === initiative.id) return fresh;
  const taken = await takenByTeam(on, pull);
  return fresh.filter(({ id }) => !taken.includes(id));
}

function isMadeOf({ description }: Card, { number }: PullToRead, ids: readonly string[]): boolean {
  const asked = askedOn(description);
  return asked?.pullRequest === number && ids.some((id) => asked.ids.includes(id));
}

// Before the merge. The reply that says so can be lost with it.
async function takenByTeam({ o, ctx }: OnProject, { cardId }: PullToRead): Promise<readonly string[]> {
  const card = ctx.cards.find(({ id }) => id === cardId);
  if (card === undefined) return [];
  const events = placeOf(o, card, await ctx.board.comments(card))?.events ?? [];
  return events.flatMap((event) => (event.kind === 'commented' ? event.comments : []));
}

async function makeTicket(
  on: OnProject,
  pull: PullToRead,
  comments: readonly [PrComment, ...PrComment[]],
): Promise<void> {
  const { o, initiative } = on;
  const ids = comments.map(({ id }) => id);
  await makeWhole(on, { ...commentTicketText(pull, comments), isIt: (card) => isMadeOf(card, pull, ids) });
  o.post(`${initiative.ticket} watch: a ticket is made of what was written on ${pull.url} (${ids.join(', ')})`);
}
