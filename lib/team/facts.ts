// What the Flow lead knows of a card at one moment, read from the board, git and the watcher's own state. The card's
// branch is read in the clone by its ref, never by git inside the card's worktree; GitHub's main is read in the
// watcher's mirror, which no card session can write.
import type { Card } from '../board.ts';
import type { PrReview } from '../githost/github.ts';
import { prStore } from '../prs.ts';
import { runGitAsync } from '../safe-git.ts';
import { loadCardState } from '../watch/card-state.ts';
import { baseOf } from '../watch/landing.ts';
import type { CycleOptions, Ctx } from '../watch/options.ts';
import type { Limits } from '../watch/settings.ts';
import { COLUMN } from '../workflow.ts';
import { cardBranch } from './branch.ts';
import { startedSessions } from './counters-store.ts';
import { parseHandoff } from './handoff.ts';
import { parsePlan } from './plan.ts';
import type { CardFacts, CardType, Handoff } from './types.ts';

const QA_FILE = '.claude/skills/qa/SKILL.md';
const CARD_TYPES: CardType[] = ['story', 'improvement', 'bug', 'chore', 'spike', 'epic', 'initiative'];

const git = (args: string[]) => runGitAsync(args);

function typeOf(card: Card): CardType {
  const type = CARD_TYPES.find((t) => t === card.type);
  if (!type) throw new Error(`${card.ticket} has no card type the team knows (${card.type ?? 'none'})`);
  return type;
}

const pointsOf = (labels: string[]) => {
  const n = labels.map((l) => /^points:(\d+)$/.exec(l)?.[1]).find(Boolean);
  return n === undefined ? null : Number(n);
};

// Whether GitHub's main, as the mirror last fetched it, has the repo's QA skill. A missing file lists nothing; a
// missing ref is an error.
async function qaFileOnMain(ctx: Ctx) {
  const ref = `refs/remotes/origin/${ctx.main}`;
  return (await git(['--git-dir', ctx.host.mirror, 'ls-tree', '--name-only', ref, '--', QA_FILE])).trim() !== '';
}

type Scratch = { plan: CardFacts['plan']; handoffs: Handoff[] };

// Each file ever written under .scratch/<slug>/ on the branch, with the commit that last wrote it, newest first. A
// land removes .scratch in its own commit, so the branch's history, not its tip, holds every handoff.
async function written(ctx: Ctx, ref: string, dir: string): Promise<Map<string, string>> {
  const log = await git(['-C', ctx.clone, 'log', '--format=%x00%H', '--name-only', '--diff-filter=AM', ref, '--', dir]);
  const files = new Map<string, string>();
  for (const chunk of log.split('\0').filter((c) => c.trim())) {
    const [sha, ...names] = chunk.split('\n').map((l) => l.trim());
    for (const name of names.filter(Boolean)) if (!files.has(name)) files.set(name, sha);
  }
  return files;
}

// A handoff counts only from a session the Flow lead started for its exact task, role and round: one a session wrote
// for another step (an engineer's own "review") or by a session no one started is ignored, and said once.
function startedFor(o: CycleOptions, ctx: Ctx, ticket: string) {
  const started = startedSessions(o, ctx, ticket);
  return (h: Handoff) =>
    started.some((s) => s.sessionId === h.sessionId && s.role === h.role && s.task === h.task && s.round === h.round);
}

// The plan and the committed handoffs under .scratch/<slug>/ on the card's branch.
async function readScratch(o: CycleOptions, ctx: Ctx, ticket: string, ref: string, slug: string): Promise<Scratch> {
  const dir = `.scratch/${slug}/`;
  const files = await written(ctx, ref, dir);
  const show = (file: string) => git(['-C', ctx.clone, 'cat-file', 'blob', `${files.get(file)}:${file}`]);
  let plan: CardFacts['plan'] = null;
  if (files.has(`${dir}plan.md`)) {
    const parsed = parsePlan(await show(`${dir}plan.md`));
    plan = 'error' in parsed ? parsed : parsed.tasks;
  }
  const handoffs: Handoff[] = [];
  const trusted = startedFor(o, ctx, ticket);
  for (const file of [...files.keys()].filter((f) => f.startsWith(`${dir}handoffs/`)).sort()) {
    const parsed = parseHandoff(file, await show(file));
    if ('error' in parsed) o.noteOnce(`${ticket} watch: note — skipped handoff ${file}: ${parsed.error}`);
    else if (!trusted(parsed))
      o.noteOnce(`${ticket} watch: note — ignored handoff ${file}: no session the watcher started wrote it`);
    else handoffs.push(parsed);
  }
  return { plan, handoffs };
}

// The open Bug cards that block this card, by title: decide makes no second one while one is open.
const openBugs = (ctx: Ctx, card: Card) =>
  ctx.cards
    .filter((c) => c.type === 'bug' && c.column !== COLUMN.done && card.blockedBy.includes(c.id))
    .map((c) => c.title);

const dependsOnBlocked = (ctx: Ctx, card: Card) =>
  card.blockedBy.some((id) => ctx.cards.find((c) => c.id === id)?.column === COLUMN.blocked);

// A reviewer's verdict is their latest approval, change request or dismissal; a comment changes none. Only the user's
// own reviews count (the account the watcher's gh acts as): anyone else's text would become an engineer's
// instructions.
const VERDICTS = new Set(['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED']);
function currentChangeRequests(reviews: PrReview[], user: string) {
  const latest = [...reviews].reverse().find((r) => r.login === user && VERDICTS.has(r.state));
  return latest?.state === 'CHANGES_REQUESTED' ? [{ id: latest.id, text: latest.body }] : [];
}

// The user's change request still standing on the card's PR while it waits on review, else null.
function changesRequested(o: CycleOptions, ctx: Ctx, card: Card): CardFacts['prChangesRequested'] {
  const rec = prStore(o.paths.prs).get(card.id);
  if (rec?.phase !== 'review') return null;
  return currentChangeRequests(ctx.host.reviews(rec.number), ctx.host.viewer());
}

export async function gatherFacts(
  o: CycleOptions,
  ctx: Ctx,
  card: Card,
  settings: Pick<Limits, 'cardCostLimitUsd'>,
): Promise<CardFacts> {
  const { branch, slug, exists } = cardBranch(ctx.clone, card);
  const scratch = exists
    ? await readScratch(o, ctx, card.ticket, `refs/heads/${branch}`, slug)
    : { plan: null, handoffs: [] };
  return {
    ticket: card.ticket,
    type: typeOf(card),
    column: card.column,
    labels: card.labels,
    points: pointsOf(card.labels),
    slug,
    base: baseOf(o, ctx, card),
    qaFileOnMain: await qaFileOnMain(ctx),
    ...scratch,
    dependsOnBlocked: dependsOnBlocked(ctx, card),
    prChangesRequested: changesRequested(o, ctx, card),
    costUsd: loadCardState(o, card).costUsd ?? 0,
    costLimitUsd: settings.cardCostLimitUsd,
    openBugs: openBugs(ctx, card),
  };
}
