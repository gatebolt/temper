import type { Card } from '../board.ts';
import { prStore } from '../prs.ts';
import { cloneRefusal, distrustedConfig, runGit } from '../safe-git.ts';
import { COLUMN, isInPausedTree, topOf } from '../workflow.ts';
import type { Ctx, CycleOptions } from './types.ts';

export const slugOf = (title: string, fallback: string) =>
  String(title)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '') || fallback;

// As the host's mirror last fetched them: never the clone's refs, which a card can write.
function projectBranchesOnGithub({ host }: Ctx): string[] {
  const list = ['for-each-ref', '--format=%(refname:lstrip=3)', 'refs/remotes/origin/project/'];
  return runGit(['--git-dir', host.mirror, ...list])
    .trim()
    .split('\n');
}

// By its ticket, so renaming the Initiative keeps its branch.
const isBranchOf = (branch: string, initiative: Card): boolean =>
  branch.toLowerCase().startsWith(`project/${initiative.ticket}-`.toLowerCase());

// The project branch on GitHub, or null.
export function projectBranchOf(o: CycleOptions, ctx: Ctx, initiative: Card) {
  const found = projectBranchesOnGithub(ctx)
    .filter((branch) => isBranchOf(branch, initiative))
    .sort();
  if (found.length > 1) {
    o.noteOnce(
      `watch: note — ${initiative.ticket} has several project branches on ${ctx.host.repo}: ` +
        `${found.join(', ')}; using ${found[0]}`,
    );
  }
  return found[0] ?? null;
}

export const nameOfProjectBranch = ({ ticket, title }: Card): string => `project/${ticket}-${slugOf(title, 'project')}`;

// Made from GitHub's <main> and pushed when the project's first card starts.
function makeProjectBranch(o: CycleOptions, ctx: Ctx, initiative: Card): string {
  const branch = nameOfProjectBranch(initiative);
  ctx.host.createBranch(ctx.main, branch);
  ctx.host.fetch();
  // A card session may have put a command in the clone's config since openClone checked it.
  const risky = distrustedConfig(ctx.clone, ctx.host.remote);
  if (risky) throw new Error(cloneRefusal(risky));
  ctx.host.fetchInto(ctx.clone);
  o.post(`${initiative.ticket} watch: project branch — ${branch} from ${ctx.main}`);
  return branch;
}

// The list of cards comes in pages, and a parent can fall between two of them. One that is not found is gone.
export async function listMissingParents(ctx: Ctx, card: Card): Promise<void> {
  for (;;) {
    const { parentId } = topOf(card, ctx.cards);
    if (parentId === null || [...ctx.cards, ...ctx.subTickets].some(({ id }) => id === parentId)) return;
    const parent = await ctx.board.findCard(parentId);
    if (parent === null) return;
    ctx.cards = [...ctx.cards, parent];
  }
}

export async function isInPausedProject(ctx: Ctx, card: Card): Promise<boolean> {
  await listMissingParents(ctx, card);
  return isInPausedTree(card, ctx.cards);
}

// Where a card lands and branches from: main for a ticket, or its Initiative's project branch. A card under a Done
// Initiative (a gap found after its project PR merged) is a ticket: its project branch gets no PR again.
export async function baseOf(o: CycleOptions, ctx: Ctx, card: Card): Promise<string> {
  const found = await lookUpBase(o, ctx, card);
  return found.base ?? makeProjectBranch(o, ctx, found.initiative);
}

// Null when the card's project has no branch on GitHub.
export async function baseOnGithub(o: CycleOptions, ctx: Ctx, card: Card): Promise<string | null> {
  return (await lookUpBase(o, ctx, card)).base;
}

// `initiative`: of the project that has no branch yet.
type FoundBase = { base: string } | { base: null; initiative: Card };

async function lookUpBase(o: CycleOptions, ctx: Ctx, card: Card): Promise<FoundBase> {
  if (card.type === 'initiative') return baseOfProject(o, ctx, card);
  const startedOn = await baseItStartedOn(o, ctx, card);
  if (startedOn !== null) return { base: startedOn };
  await listMissingParents(ctx, card);
  const top = topOf(card, ctx.cards);
  return isOpenProject(top) ? baseOfProject(o, ctx, top) : { base: ctx.main };
}

function baseOfProject(o: CycleOptions, ctx: Ctx, initiative: Card): FoundBase {
  const base = projectBranchOf(o, ctx, initiative);
  return base === null ? { base, initiative } : { base };
}

const isOpenProject = ({ type, column }: Card): boolean => type === 'initiative' && column !== COLUMN.done;

// The user can move a card to another project while it is built. Its branch has the first one's commits, so it stays.
async function baseItStartedOn(o: CycleOptions, ctx: Ctx, { id }: Card): Promise<string | null> {
  const record = prStore(o.paths.prs).get(id);
  if (record?.kind === 'ticket') return ctx.main;
  if (record?.kind !== 'project-ticket') return null;
  const { base } = record;
  if (!projectBranchesOnGithub(ctx).includes(base)) return null;
  const initiativeIn = (cards: Card[]) => cards.find((card) => card.type === 'initiative' && isBranchOf(base, card));
  // One that the list lacks is gone, or fell between two of its pages, so the board is listed once more.
  const initiative = initiativeIn(ctx.cards) ?? initiativeIn(await ctx.board.listCards());
  return initiative !== undefined && isOpenProject(initiative) ? base : null;
}
