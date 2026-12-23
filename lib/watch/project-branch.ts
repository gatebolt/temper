import type { Card } from '../board.ts';
import { cloneRefusal, distrustedConfig, runGit } from '../safe-git.ts';
import { COLUMN, isTicket, topOf } from '../workflow.ts';
import type { Ctx, CycleOptions } from './types.ts';

export const slugOf = (title: string, fallback: string) =>
  String(title)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '') || fallback;

// The project branch on GitHub, as the host's mirror last fetched it, or null: never the clone's refs, which a card
// can write. It is found by its ticket, so renaming the Initiative keeps it.
export function projectBranchOf(o: CycleOptions, ctx: Ctx, initiative: Card) {
  const prefix = `project/${initiative.ticket}-`.toLowerCase();
  const found = runGit([
    '--git-dir',
    ctx.host.mirror,
    'for-each-ref',
    '--format=%(refname:lstrip=3)',
    'refs/remotes/origin/project/',
  ])
    .trim()
    .split('\n')
    .filter((b) => b.toLowerCase().startsWith(prefix))
    .sort();
  if (found.length > 1) {
    o.noteOnce(
      `watch: note — ${initiative.ticket} has several project branches on ${ctx.host.repo}: ` +
        `${found.join(', ')}; using ${found[0]}`,
    );
  }
  return found[0] ?? null;
}

// Made from GitHub's <main> and pushed when the project's first card starts.
function ensureProjectBranch(o: CycleOptions, ctx: Ctx, initiative: Card) {
  const have = projectBranchOf(o, ctx, initiative);
  if (have) return have;
  const branch = `project/${initiative.ticket}-${slugOf(initiative.title, 'project')}`;
  ctx.host.createBranch(ctx.main, branch);
  ctx.host.fetch();
  // A card session may have put a command in the clone's config since openClone checked it.
  const risky = distrustedConfig(ctx.clone, ctx.host.remote);
  if (risky) throw new Error(cloneRefusal(risky));
  ctx.host.fetchInto(ctx.clone);
  o.post(`${initiative.ticket} watch: project branch — ${branch} from ${ctx.main}`);
  return branch;
}

// Where a card lands and branches from: main for a ticket, or its Initiative's project branch. A card under a Done
// Initiative (a gap found after its project PR merged) is a ticket: its project branch gets no PR again.
export function baseOf(o: CycleOptions, ctx: Ctx, card: Card): string {
  if (card.type === 'initiative') return ensureProjectBranch(o, ctx, card);
  if (isTicket(card)) return ctx.main;
  const top = topOf(card, ctx.cards);
  return top.type === 'initiative' && top.column !== COLUMN.done ? ensureProjectBranch(o, ctx, top) : ctx.main;
}
