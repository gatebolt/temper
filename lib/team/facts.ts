// What the Flow lead knows of a card at one moment, read from the board, git and the watcher's own state. The card's
// branch is read in the clone by its ref, never by git inside the card's worktree; GitHub's main is read in the
// watcher's mirror, which no card session can write.
import type { Card } from '../board.ts';
import { prStore } from '../prs.ts';
import { runGitAsync } from '../safe-git.ts';
import { loadCardState } from '../watch/card-state.ts';
import { baseOf } from '../watch/landing.ts';
import { type CycleOptions, type Ctx, firstLine } from '../watch/options.ts';
import type { Limits } from '../watch/settings.ts';
import { COLUMN, topOf } from '../workflow.ts';
import { cardBranch } from './branch.ts';
import { startedSessions } from './counters-store.ts';
import { parseHandoff } from './handoff.ts';
import { parsePlan } from './plan.ts';
import { changeRequests } from './pr-feedback.ts';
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
// missing ref is an error. Asked once per board read: the boards are read again each cycle.
const qaFileAsked = new WeakMap<Ctx, Promise<boolean>>();
function qaFileOnMain(ctx: Ctx) {
  const ref = `refs/remotes/origin/${ctx.main}`;
  let asked = qaFileAsked.get(ctx);
  if (!asked) {
    asked = git(['--git-dir', ctx.host.mirror, 'ls-tree', '--name-only', ref, '--', QA_FILE]).then(
      (out) => out.trim() !== '',
    );
    qaFileAsked.set(ctx, asked);
  }
  return asked;
}

const SOURCE = /the QA file comes from card\s+#?([A-Za-z][A-Za-z0-9]*-\d+|\d+)/i;

// The card the project's Initiative says writes the QA file (`the QA file comes from card #3` or `… card KAN-3`), and
// whether it is Done; null when the card is in no project or its Initiative names none.
export function qaFileSource(card: Card, cards: Card[]): CardFacts['qaFileFrom'] {
  const top = topOf(card, cards);
  const named = top.type === 'initiative' ? SOURCE.exec(top.description ?? '')?.[1] : undefined;
  if (!named) return null;
  const source = cards.find((c) =>
    /^\d+$/.test(named) ? c.number === Number(named) : c.ticket.toUpperCase() === named.toUpperCase(),
  );
  return { ticket: source?.ticket ?? named, done: source?.column === COLUMN.done };
}

type Scratch = { plan: CardFacts['plan']; handoffs: Handoff[] };
type Read = { plan: CardFacts['plan']; files: { file: string; parsed: ReturnType<typeof parseHandoff> }[] };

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

// The plan and the handoffs, parsed, as committed under `dir` up to the branch's tip.
async function readFiles(ctx: Ctx, tip: string, dir: string): Promise<Read> {
  const files = await written(ctx, tip, dir);
  const show = (file: string) => git(['-C', ctx.clone, 'cat-file', 'blob', `${files.get(file)}:${file}`]);
  let plan: CardFacts['plan'] = null;
  if (files.has(`${dir}plan.md`)) {
    const parsed = parsePlan(await show(`${dir}plan.md`));
    plan = 'error' in parsed ? parsed : parsed.tasks;
  }
  const read: Read['files'] = [];
  for (const file of [...files.keys()].filter((f) => f.startsWith(`${dir}handoffs/`)).sort())
    read.push({ file, parsed: parseHandoff(file, await show(file)) });
  return { plan, files: read };
}

// What a branch has committed never changes at one tip: it is read again only once the tip moves.
const readAt = new Map<string, { tip: string; read: Read }>();

// The plan and the committed handoffs under .scratch/<slug>/ on the card's branch.
async function readScratch(o: CycleOptions, ctx: Ctx, ticket: string, ref: string, slug: string): Promise<Scratch> {
  const dir = `.scratch/${slug}/`;
  const tip = (await git(['-C', ctx.clone, 'rev-parse', '--verify', `${ref}^{commit}`])).trim();
  const key = [ctx.clone, ref, dir].join('\0');
  const known = readAt.get(key);
  const { plan, files } = known?.tip === tip ? known.read : await readFiles(ctx, tip, dir);
  readAt.set(key, { tip, read: { plan, files } });
  const handoffs: Handoff[] = [];
  const trusted = startedFor(o, ctx, ticket);
  for (const { file, parsed } of files) {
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

// The user's login, or null while gh can't say: the review check is then skipped, said once per failure streak.
const viewerFailing = new Set<string>();
function viewerOf(o: CycleOptions, ctx: Ctx): string | null {
  try {
    const login = ctx.host.viewer();
    viewerFailing.delete(ctx.host.repo);
    return login;
  } catch (err) {
    if (!viewerFailing.has(ctx.host.repo))
      o.post(`watch: note — PR review check skipped on ${ctx.host.repo}: gh can't say who you are (${firstLine(err)})`);
    viewerFailing.add(ctx.host.repo);
    return null;
  }
}

// The feedback on the card's PR that asks for a change while it waits on review (pr-feedback.ts), else null.
function changesRequested(o: CycleOptions, ctx: Ctx, card: Card): CardFacts['prChangesRequested'] {
  const rec = prStore(o.paths.prs).get(card.id);
  if (rec?.phase !== 'review') return null;
  const viewer = viewerOf(o, ctx);
  if (viewer === null) return null;
  const { host } = ctx;
  const n = rec.number;
  return changeRequests({
    reviews: host.reviews(n),
    comments: host.comments(n),
    viewer,
    pushedAt: host.pushedAt(n),
    canWrite: (login) => host.canWrite(login),
  });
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
    qaFileFrom: qaFileSource(card, ctx.cards),
    ...scratch,
    dependsOnBlocked: dependsOnBlocked(ctx, card),
    prChangesRequested: changesRequested(o, ctx, card),
    costUsd: loadCardState(o, card).costUsd ?? 0,
    costLimitUsd: settings.cardCostLimitUsd,
    openBugs: openBugs(ctx, card),
  };
}
