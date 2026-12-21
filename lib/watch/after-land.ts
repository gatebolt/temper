// What follows a land for the team: the card's worktree goes, a project branch takes in main, and the Epic or
// Initiative the land completed is told so, as an event the Flow lead decides on (QA L2 or L3).
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Card } from '../board.ts';
import { removeWorktree, scratchGit, userIdentity } from '../land.ts';
import type { LandResult } from '../land.ts';
import { distrustedConfig, gitHead, isolatedGitEnv, ticketBranches } from '../safe-git.ts';
import type { Event } from '../team/types.ts';
import { COLUMN, topOf, treeOf } from '../workflow.ts';
import { type CycleOptions, type Ctx, type Memo, firstLine } from './options.ts';
import { redact } from '../events.ts';
import { prStore } from '../prs.ts';
import { addLanding } from '../team/pending.ts';

export type Landing = { cardId: string; event: Event };

const isDone = (c: Card) => c.column === COLUMN.done;

const isWork = (c: Card) => c.type !== 'epic' && c.type !== 'initiative';

// Every Epic above the card, nearest first.
function epicsAbove(card: Card, cards: Card[]) {
  const out: Card[] = [];
  for (let up = cards.find((c) => c.id === card.parentId); up?.type === 'epic' && !out.includes(up); ) {
    out.push(up);
    up = cards.find((c) => c.id === up?.parentId);
  }
  return out;
}

// The Epics and the Initiative a land completed, with the cards as the board shows them after it. An Epic is
// complete when all the work under it is Done, nested Epics included.
export function landedEvents(cards: Card[], landed: Card): Landing[] {
  const card = cards.find((c) => c.id === landed.id);
  if (!card || !isDone(card)) return [];
  const epics = epicsAbove(card, cards).filter((e) => treeOf(e, cards).filter(isWork).every(isDone));
  const top = topOf(card, cards);
  const initiativeDone = top.type === 'initiative' && treeOf(top, cards).filter(isWork).every(isDone);
  const epicDone = epics.length > 0;
  const out: Landing[] = epics.map((e) => ({ cardId: e.id, event: { kind: 'landed', epicDone, initiativeDone: false } }));
  if (initiativeDone) out.push({ cardId: top.id, event: { kind: 'landed', epicDone, initiativeDone } });
  return out;
}

const unmerged = (dir: string) => {
  const { out, cut } = gitHead(dir, ['ls-files', '--unmerged', '-z'], isolatedGitEnv());
  return Boolean(out || cut);
};

// GitHub's main merged into the project branch, in a scratch clone of the land's own kind, and pushed. A conflict
// leaves the branch as it was, and gives the files that conflict.
export function mergeMain(o: CycleOptions, ctx: Ctx, branch: string): 'merged' | 'up-to-date' | string[] {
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
      const files = sg(['diff', '--name-only', '--diff-filter=U']).split('\n').filter(Boolean);
      sg(['merge', '--abort']);
      return files;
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

// Into the state folder at once: the land is done, and what it leads to must outlive a restart.
const queueOn = (o: CycleOptions, ctx: Ctx) => (l: Landing) => addLanding(o, { projectId: ctx.projectId, ...l });

// Main into the project branch; a conflict is a main-conflict on the Initiative, which files a Bug for it.
function takeInMain(o: CycleOptions, m: Memo, ctx: Ctx, initiative: Card, branch: string, who: string) {
  try {
    const merged = mergeMain(o, ctx, branch);
    if (merged === 'merged') o.post(`${who} land: main — merged ${ctx.main} into ${branch}`);
    if (!Array.isArray(merged)) return;
    o.post(`${who} land: main — ${ctx.main} conflicts with ${branch} in ${merged.join(', ')}`);
    queueOn(o, ctx)({ cardId: initiative.id, event: { kind: 'main-conflict', files: merged } });
  } catch (err) {
    o.post(`${who} watch: note — merging ${ctx.main} into ${branch} failed: ${firstLine(err)}`);
  }
}

// After a land that went through: the events it leads to are queued on the memo for the Flow lead's next tick. A
// project card's land also puts its project's PR back on CI, as the land pushed what fixes it.
export async function afterLand(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, target: string, result: LandResult) {
  if (!result.ok) return;
  removeWorktrees(o, ctx, card);
  const cards = await ctx.board.listCards();
  const top = topOf(cards.find((c) => c.id === card.id) ?? card, cards);
  if (target !== ctx.main && card.type !== 'initiative' && top.type === 'initiative') {
    takeInMain(o, m, ctx, top, target, card.ticket);
    const prs = prStore(o.paths.prs);
    if (prs.get(top.id)?.phase === 'fixing') prs.update(top.id, { phase: 'ci', noneSeen: 0 });
  }
  for (const l of landedEvents(cards, card)) queueOn(o, ctx)(l);
}

// A land the gates or git refused, on a card still In Progress: the reason goes to decide as Path B.
export function landFailed(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, reason: string) {
  const line = redact(reason.split('\n')[0], o.secrets());
  queueOn(o, ctx)({ cardId: card.id, event: { kind: 'land-failed', reason: line } });
}

const LOG_LINES = 30;

// The failed CI run's last lines on the branch, redacted.
function failedLog(o: CycleOptions, ctx: Ctx, branch: string) {
  let log: string;
  try {
    log = ctx.host.failedLog(branch).split('\n').slice(-LOG_LINES).join('\n');
  } catch (err) {
    log = `(the failed run's log could not be read: ${firstLine(err)})`;
  }
  return redact(log, o.secrets());
}

// A project PR that upkeep finds red or conflicting with main: each is a Bug card on the Initiative, not a session.
export function projectPrTrouble(o: CycleOptions, m: Memo, ctx: Ctx, initiative: Card, branch: string, did: string) {
  if (did === 'conflict') return takeInMain(o, m, ctx, initiative, branch, initiative.ticket);
  if (did !== 'fix') return;
  queueOn(o, ctx)({ cardId: initiative.id, event: { kind: 'project-ci-red', log: failedLog(o, ctx, branch) } });
}

// A card's own PR that conflicts with main: the Flow lead routes it to the Engineer's `Conflict:` round.
export function conflictOn(o: CycleOptions, ctx: Ctx, card: Card) {
  queueOn(o, ctx)({ cardId: card.id, event: { kind: 'landing-conflict' } });
}

// A card's own PR that upkeep finds red: a ci-red on the card, which the Flow lead routes to a fix round.
export function ciRed(o: CycleOptions, ctx: Ctx, card: Card, branch: string) {
  queueOn(o, ctx)({ cardId: card.id, event: { kind: 'ci-red', log: failedLog(o, ctx, branch) } });
}
