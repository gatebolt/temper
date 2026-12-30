import type { Card } from '../board.ts';
import { withTrailers } from '../conventional.ts';
import { HostError } from '../githost/host-error.ts';
import { commitOf, hasTwoParents, isInBranch } from '../githost/mirror.ts';
import { askMain, gatesOnCommit, withItsError } from '../main-gates.ts';
import { Aborted } from '../scratch-gates.ts';
import { withDetails } from '../team/core/decisions/stops.ts';
import { isMainCardOf, mainCardText, mainMarker, markerIn, type WhyApart } from '../team/core/project/made-cards.ts';
import { qaCardOf } from '../team/core/project/tree.ts';
import { makeCardOnce, type WantedCard } from '../team/made-cards.ts';
import { mergeCommits } from '../team/mirror-git.ts';
import { redactedAll } from '../team/session-result.ts';
import { COLUMN, isInPausedTree } from '../workflow.ts';
import { besideLanding } from './beside-landing.ts';
import { redactedCardLink } from './card-link.ts';
import { isFollowed } from './card-speaker.ts';
import { gateRunner } from './gate-runner.ts';
import { refresh } from './sub-tickets.ts';
import type { Ctx, CycleOptions, Memo } from './types.ts';

export type CannotGoOn = { kind: 'cannot'; happened: string; toPutRight: string };
// 'has-ticket': an open Chore brings it in.
export type MainIn = { kind: 'in' | 'brought-in' | 'next-poll' | 'has-ticket' } | CannotGoOn;
type OnBranch = { o: CycleOptions; m: Memo; ctx: Ctx; initiative: Card; branch: string };
type Together = { kind: 'green' } | { kind: 'red'; gate: string } | CannotGoOn;

export const isProjectToFollow = (card: Card, cards: Card[]): boolean =>
  card.type === 'initiative' && isFollowed(card) && !isInPausedTree(card, cards);

// Brings main's newest commit into the project branch, once the gates pass on the two together. While the project is
// being built, only after something new came into its branch: each time costs a run of the gates here, and of the checks
// on each open pull request.
export async function bringMainIn(on: OnBranch, isOver: boolean): Promise<MainIn> {
  const { m, ctx, initiative, branch } = on;
  const { host, main } = ctx;
  // GitHub can have merged a ticket since the poll began.
  host.fetch();
  const { mirror } = host;
  if (isInBranch(mirror, main, branch)) return { kind: 'in' };
  const chore = ctx.cards.find((card) => isMainCardOf(initiative.ticket, card) && card.column !== COLUMN.done);
  if (chore !== undefined) return finishChore(on, chore);
  const hasNothingNew = hasTwoParents(mirror, branch) || isInBranch(mirror, branch, main);
  if (!isOver && hasNothingNew) return { kind: 'in' };
  const sides = { mine: commitOf(mirror, branch), newest: commitOf(mirror, main) };
  const commits = `${sides.mine} ${sides.newest}`;
  const before = m.mainNotIn.get(initiative.id);
  if (before?.commits === commits) return before.why;
  const answer = await mergeMain(on, sides);
  if (answer.kind === 'cannot') m.mainNotIn.set(initiative.id, { commits, why: answer });
  return answer;
}

export function pushRefused(branch: string, err: HostError): CannotGoOn {
  return {
    kind: 'cannot',
    happened: withDetails(`GitHub refused a push to ${branch}`, [err.message]),
    toPutRight: `Allow temper's token to push to \`${branch}\` on GitHub`,
  };
}

async function mergeMain(on: OnBranch, sides: { mine: string; newest: string }): Promise<MainIn> {
  const { o, m, ctx, initiative } = on;
  const { ticket } = initiative;
  const message = withTrailers(`chore(${ticket}): merge ${ctx.main}`, { card: ticket, sessions: [] });
  const merge = mergeCommits(ctx, sides, message);
  if ('conflicts' in merge) return makeChore(on, sides.newest, { kind: 'conflict', files: merge.conflicts });
  let together;
  try {
    together = await besideLanding(o, m, () => gatesTogether(on, merge.commit));
  } catch (err) {
    if (err instanceof Aborted) return { kind: 'next-poll' };
    throw err;
  }
  // The gates can run for long, and the user may have paused the project or taken it back.
  await refresh(ctx);
  const newest = ctx.cards.find(({ id }) => id === initiative.id);
  if (newest === undefined || !isProjectToFollow(newest, ctx.cards)) return { kind: 'next-poll' };
  switch (together.kind) {
    case 'green':
      return pushMerge(on, merge.commit);
    case 'red':
      return makeChore(on, sides.newest, { kind: 'gate', gate: together.gate });
    case 'cannot':
      return together;
  }
}

async function gatesTogether({ o, ctx, initiative, branch }: OnBranch, commit: string): Promise<Together> {
  const { host, main } = ctx;
  const cannot = (why: string, reason: string): CannotGoOn => ({
    kind: 'cannot',
    happened: withDetails(`temper cannot bring ${main} into this project, as ${why}`, [reason]),
    toPutRight: `Put the gates right on ${main}`,
  });
  const runner = gateRunner(o, { card: initiative, host, signal: o.signal });
  const result = await gatesOnCommit(runner, commit, `${main} with ${branch}`);
  if (result.kind === 'green') return result;
  if (result.kind === 'not-run') return cannot('the gates could not run', result.reason);
  const { gate } = result;
  const answer = await askMain(runner, main, [gate.command], () => {});
  if (answer.kind === 'card-only') return { kind: 'red', gate: withItsError(gate) };
  if (answer.kind === 'could-not-run') return cannot(`the gates could not run on ${main}`, answer.why);
  return cannot(`a gate fails on ${main} too`, answer.gate);
}

// Never forced, so it fails when somebody else pushed first.
function pushMerge({ o, ctx, initiative, branch }: OnBranch, commit: string): MainIn {
  const { host, main } = ctx;
  try {
    host.push(commit, branch);
  } catch (err) {
    if (err instanceof HostError && err.kind === 'rejected') return { kind: 'next-poll' };
    if (err instanceof HostError && err.kind === 'declined') return pushRefused(branch, err);
    throw err;
  }
  host.fetch();
  o.post(`${initiative.ticket} watch: merged ${main} into ${branch}`);
  return { kind: 'brought-in' };
}

async function makeChore(on: OnBranch, mainCommit: string, why: WhyApart): Promise<MainIn> {
  const { o, ctx, initiative, branch } = on;
  const { cards, main } = ctx;
  const { ticket } = initiative;
  const isForCommit = (card: Card) => markerIn(card.description) === mainMarker(ticket, mainCommit);
  const done = cards.find((card) => isForCommit(card) && card.column === COLUMN.done);
  if (done !== undefined) {
    const what = `${redactedCardLink(o, ctx, done)} is Done, but ${main} still does not go into this project`;
    const happened = withDetails(what, why.kind === 'conflict' ? why.files : [why.gate]);
    return { kind: 'cannot', happened, toPutRight: `Merge ${main} into \`${branch}\`, and push it` };
  }
  const text = mainCardText(redactedAll({ initiative: ticket, main, branch, mainCommit, why }, o));
  // Whatever its commit, one that is open is for the same trouble: main can move before it is found again.
  const isIt = (card: Card) => isForCommit(card) || (isMainCardOf(ticket, card) && card.column !== COLUMN.done);
  const chore = await makeCardOnce(ctx.board, wantedChore(on, { ...text, isIt }));
  ctx.dirty = true;
  o.post(`${ticket} watch: ${main} and ${branch} don't go together — ${chore.ticket} settles it`);
  return { kind: 'has-ticket' };
}

// Kaneo may have failed while it was made.
async function finishChore(on: OnBranch, chore: Card): Promise<MainIn> {
  const isFinished = chore.type !== null && chore.parentId !== null && chore.column !== COLUMN.backlog;
  if (!isFinished) {
    await makeCardOnce(on.ctx.board, wantedChore(on, { ...chore, isIt: ({ id }) => id === chore.id }));
    on.ctx.dirty = true;
  }
  return { kind: 'has-ticket' };
}

function wantedChore(
  { ctx, initiative }: OnBranch,
  { title, description, isIt }: Pick<WantedCard, 'title' | 'description' | 'isIt'>,
): WantedCard {
  const blocks = qaCardOf(initiative, ctx.cards);
  return { title, description, isIt, type: 'chore', parent: initiative, blocks, column: COLUMN.ready };
}
