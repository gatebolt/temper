import type { Card } from '../board.ts';
import { numberInPrLine } from '../pr-line.ts';
import { prStore } from '../prs.ts';
import { answeredByTeam } from '../team/core/decisions/comment-round.ts';
import { askedOn, commentTicketText, forOneTicket } from '../team/core/project/comment-ticket.ts';
import { ticketsBelow } from '../team/core/project/tree.ts';
import { newComments } from '../team/core/pull-request/new-comments.ts';
import type { PrComment } from '../team/core/types.ts';
import { makeCardOnce, mayBeHalfMade, type WantedCard } from '../team/made-cards.ts';
import { redactedComments } from '../team/pull-request-replies.ts';
import { placeOf } from '../team/restored-card.ts';
import { COLUMN, treeOf } from '../workflow.ts';
import { redactedCardLink } from './card-link.ts';
import { sayStage, stageOf, threadOn } from './comment-replies.ts';
import { onCard, unlessItFails } from './forbidden.ts';
import { conversationOf } from './pr-comments.ts';
import { projectBranchOf } from './project-branch.ts';
import { isProjectToFollow } from './project-upkeep.ts';
import { listAgain, refresh } from './sub-tickets.ts';
import { firstLine } from './text.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

// Of one Initiative in this poll. `lastPullRequest`: the one that was read. `failures`: why comments can be unread, or
// without a ticket.
type Dealing = { lastPullRequest: number | null; failures: string[] };
export type DealtWith = ReadonlyMap<string, Readonly<Dealing>>;
type OnProject = { o: CycleOptions; m: Memo; ctx: Ctx; initiative: Card; dealing: Dealing };
// `cardId`: the Initiative for the last pull request, and the ticket for a small one. `updatedAt`: when GitHub has said
// it already.
type PullToRead = { cardId: string; number: number; url: string; updatedAt?: string };

// What people write on the last pull request of a project, and on its small ones that are merged, becomes tickets of the
// project. An open small one has a team that reads its comments. Gives how far it came, by the id of the Initiative.
export async function commentsToTickets(o: CycleOptions, m: Memo, ctx: Ctx): Promise<DealtWith> {
  const dealtWith = new Map<string, Dealing>();
  const prs = prStore(o.paths.prs);
  for (const initiative of ctx.cards.filter((card) => isProjectToFollow(card, ctx.cards))) {
    if (o.signal?.aborted) break;
    const last = prs.get(initiative.id);
    const dealing: Dealing = { lastPullRequest: last?.number ?? null, failures: [] };
    await readProject({ o, m, ctx, initiative, dealing }, last);
    dealtWith.set(initiative.id, dealing);
  }
  return dealtWith;
}

async function readProject(on: OnProject, last: PullToRead | null): Promise<void> {
  const small = finishedPulls(on);
  const pulls = [...(last === null ? [] : [last]), ...small];
  // Before anything is asked of GitHub: nothing else finishes them.
  await finishHalfMade(on, new Set(pulls.map(({ number }) => number)));
  if (last !== null) await readOrSayWhyNot(on, last);
  if (small.length === 0) return;
  await dealWith(on, 'the merged pull requests of this project could not be listed', async () => {
    for (const pull of mergedOnes(on, small)) await readOrSayWhyNot(on, pull);
  });
}

const readOrSayWhyNot = (on: OnProject, pull: PullToRead): Promise<void> =>
  dealWith(on, `the comments on ${pull.url} could not be read or made into a ticket`, () => readPull(on, pull));

// On its own, so that one that fails doesn't keep the others from their turn.
const apart = ({ o }: OnProject, card: Card, work: () => Promise<void>): Promise<boolean> =>
  onCard(o, card.ticket, () => unlessItFails(o, card, work));

// `failure`: what the user is told when it goes on failing. The same at every poll, as only equal failures count together.
async function dealWith(
  on: OnProject,
  failure: string,
  work: () => Promise<void>,
  card = on.initiative,
): Promise<void> {
  await apart(on, card, async () => {
    try {
      await work();
    } catch (err) {
      on.dealing.failures.push(`${failure}: ${firstLine(err)}`);
      throw err;
    }
  });
}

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
  const { o, m, ctx } = on;
  const isOfProject = ({ description }: Card) => {
    const asked = askedOn(description);
    return asked !== null && numbers.has(asked.pullRequest);
  };
  const halfMade = ctx.cards.filter(
    (card) => mayBeHalfMade(card) && !m.wholeCommentTickets.has(card.id) && isOfProject(card),
  );
  for (const ticket of halfMade) {
    const failure = `${redactedCardLink(o, ctx, ticket)} could not be finished`;
    await dealWith(on, failure, () => makeWhole(on, { ...ticket, isIt: ({ id }) => id === ticket.id }), ticket);
  }
}

async function makeWhole(
  { m, ctx, initiative }: OnProject,
  { title, description, isIt }: Pick<WantedCard, 'title' | 'description' | 'isIt'>,
): Promise<void> {
  ctx.dirty = true;
  const { id } = await makeCardOnce(ctx.board, {
    title,
    description,
    isIt,
    type: 'improvement',
    parent: initiative,
    // It doesn't bring the last QA card back: only what is understood as a change does that, see `testLateTickets`.
    blocks: null,
    reopensDone: null,
  });
  m.wholeCommentTickets.add(id);
  await refresh(ctx);
}

async function readPull(on: OnProject, pull: PullToRead): Promise<void> {
  const { o, ctx, initiative } = on;
  const isMerged = pull.cardId !== initiative.id; // a small one that is open is not read here
  const conversation = conversationOf(on, pull, pull.updatedAt);
  const thread = threadOn(ctx.host, pull.number, isMerged);
  if (!conversation.isReadAlready) {
    const comments = forOneTicket(redactedComments(await withoutTicket(on, pull, thread.comments()), o));
    // Not noted as read after a ticket, as there can be more comments than fit on one.
    if (comments === null) conversation.noteAsRead();
    else await makeTicket(on, pull, comments);
  }
  const inProject = treeOf(initiative, ctx.cards);
  for (const ticket of ctx.cards.filter(({ description }) => askedOn(description)?.pullRequest === pull.number)) {
    // What becomes of one that the user took out of the project is not about this pull request.
    const stage = inProject.includes(ticket) ? stageOf(ticket) : 'made';
    await apart(on, ticket, () => sayStage({ ...on, thread }, ticket, stage));
  }
}

async function withoutTicket(on: OnProject, pull: PullToRead, all: readonly PrComment[]): Promise<PrComment[]> {
  const { ctx, initiative } = on;
  const unanswered = newComments(all, []);
  const isOnCard = ({ id }: PrComment) => ctx.cards.some((card) => isMadeOf(card, pull, [id]));
  if (unanswered.every(isOnCard)) return [];
  await listAgain(ctx);
  const fresh = unanswered.filter((comment) => !isOnCard(comment));
  if (fresh.length === 0 || pull.cardId === initiative.id) return fresh;
  const answered = await answeredBeforeMerge(on, pull);
  return fresh.filter(({ id }) => !answered.includes(id));
}

function isMadeOf({ description }: Card, { number }: PullToRead, ids: readonly string[]): boolean {
  const asked = askedOn(description);
  return asked?.pullRequest === number && ids.some((id) => asked.ids.includes(id));
}

// The reply that says so can be lost with the merge.
async function answeredBeforeMerge({ o, ctx }: OnProject, { cardId }: PullToRead): Promise<readonly string[]> {
  const card = ctx.cards.find(({ id }) => id === cardId);
  if (card === undefined) return [];
  return answeredByTeam(placeOf(o, card, await ctx.board.comments(card))?.events ?? []);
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
