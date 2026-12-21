// What follows a land for the team: the card's worktree goes, a project branch takes in main, and the Epic or
// Initiative the land completed is told so, as an event the Flow lead decides on (QA L2 or L3). These replace the
// old wrap-up session.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Card } from '../board.ts';
import { removeWorktree, scratchGit, userIdentity } from '../land.ts';
import type { LandResult } from '../land.ts';
import { distrustedConfig, gitHead, isolatedGitEnv, ticketBranches } from '../safe-git.ts';
import type { Event } from '../team/types.ts';
import { COLUMN, topOf, treeOf } from '../workflow.ts';
import { type CycleOptions, type Ctx, type Memo, firstLine } from './options.ts';

export type Landing = { cardId: string; event: Event };

const isDone = (c: Card) => c.column === COLUMN.done;

// The Epic and the Initiative a land completed, with the cards as the board shows them after it.
export function landedEvents(cards: Card[], landed: Card): Landing[] {
  const card = cards.find((c) => c.id === landed.id);
  if (!card || !isDone(card)) return [];
  const parent = cards.find((c) => c.id === card.parentId);
  const epicDone = parent?.type === 'epic' && cards.filter((c) => c.parentId === parent.id).every(isDone);
  const top = topOf(card, cards);
  const work = treeOf(top, cards).filter((c) => c.type !== 'epic' && c.type !== 'initiative');
  const initiativeDone = top.type === 'initiative' && work.every(isDone);
  const out: Landing[] = [];
  if (epicDone) out.push({ cardId: (parent as Card).id, event: { kind: 'landed', epicDone, initiativeDone: false } });
  if (initiativeDone) out.push({ cardId: top.id, event: { kind: 'landed', epicDone, initiativeDone } });
  return out;
}

const unmerged = (dir: string) => {
  const { out, cut } = gitHead(dir, ['ls-files', '--unmerged', '-z'], isolatedGitEnv());
  return Boolean(out || cut);
};

// GitHub's main merged into the project branch, in a scratch clone of the land's own kind, and pushed. A conflict
// leaves the branch as it was.
export function mergeMain(o: CycleOptions, ctx: Ctx, branch: string): 'merged' | 'up-to-date' | 'conflict' {
  const landDir = o.paths.land;
  mkdirSync(landDir, { recursive: true });
  const dir = mkdtempSync(path.join(landDir, 'main-into-'));
  try {
    const identity = userIdentity(ctx.clone);
    const sg = (args: string[]) => scratchGit(dir, args, identity);
    sg(['init', '-q']);
    sg(['remote', 'add', 'origin', ctx.host.remote]);
    ctx.host.fetch();
    ctx.host.fetchInto(dir);
    sg(['checkout', '-q', '-b', branch, `refs/remotes/origin/${branch}`]);
    const before = sg(['rev-parse', 'HEAD']);
    try {
      sg(['merge', '-q', '--no-edit', '--no-verify', `refs/remotes/origin/${ctx.main}`]);
    } catch (err) {
      if (!unmerged(dir)) throw err;
      sg(['merge', '--abort']);
      return 'conflict';
    }
    const after = sg(['rev-parse', 'HEAD']);
    if (after === before) return 'up-to-date';
    ctx.host.push(ctx.host.take(dir, branch), branch);
    ctx.host.fetch();
    const risky = distrustedConfig(ctx.clone, ctx.host.remote);
    if (risky) throw new Error(`clone ${risky}; remove it`);
    ctx.host.fetchInto(ctx.clone);
    return 'merged';
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// A landed ticket keeps its branch for its PR's fix rounds, but not its worktree: a later round makes it again.
function removeWorktrees(o: CycleOptions, ctx: Ctx, card: Card) {
  const step = (name: string, what: string) => o.post(`${card.ticket} land: ${name} — ${what}`);
  for (const branch of ticketBranches(ctx.clone, card.ticket)) removeWorktree({ clone: ctx.clone, host: ctx.host, step }, branch);
}

// After a land that went through: the events it leads to are queued on the memo for the Flow lead's next tick.
export async function afterLand(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, target: string, result: LandResult) {
  if (!result.ok) return;
  removeWorktrees(o, ctx, card);
  const queue = (l: Landing) => m.landings.push({ projectId: ctx.projectId, ...l });
  if (target !== ctx.main && card.type !== 'initiative') {
    try {
      const merged = mergeMain(o, ctx, target);
      if (merged === 'merged') o.post(`${card.ticket} land: main — merged ${ctx.main} into ${target}`);
      if (merged === 'conflict') {
        o.post(`${card.ticket} land: main — ${ctx.main} conflicts with ${target}`);
        queue({ cardId: card.id, event: { kind: 'landing-conflict' } });
      }
    } catch (err) {
      o.post(`${card.ticket} watch: note — merging ${ctx.main} into ${target} failed: ${firstLine(err)}`);
    }
  }
  for (const l of landedEvents(await ctx.board.listCards(), card)) queue(l);
}
