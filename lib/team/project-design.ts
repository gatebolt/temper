import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Card } from '../board.ts';
import { withTrailers } from '../conventional.ts';
import type { GitHost } from '../githost/github.ts';
import { HostError } from '../githost/host-error.ts';
import { userIdentity } from '../land.ts';
import { runGit, safeGitEnv } from '../safe-git.ts';
import { leaveWithUser } from '../watch/block.ts';
import { baseOf } from '../watch/project-branch.ts';
import type { Ctx, CycleOptions } from '../watch/types.ts';
import { isRunBranch, LABEL } from '../workflow.ts';
import { blocked, worktreeOf, type Advance, type Build } from './build.ts';
import { committedFile } from './card-branch.ts';
import type { CardWorktree } from './card-types.ts';
import { designPath, projectDesignPath } from './core/card-files.ts';
import { stopped, withDetails } from './core/decisions/stops.ts';
import { onBase, type ClonedRepo, type OnBase } from './on-base.ts';
import { placeOnCard } from './progress-on-card.ts';
import { reasonOf, redacted } from './session-result.ts';

const SCRATCH = '.scratch';
const onGithub = (branch: string): string => `refs/remotes/origin/${branch}`;

function designOnGithub({ mirror }: GitHost, projectBranch: string): string | null {
  return committedFile(mirror, onGithub(projectBranch), projectDesignPath(projectBranch));
}

export function hasDesign({ host }: ClonedRepo, projectBranch: string): boolean {
  return designOnGithub(host, projectBranch) !== null;
}

// Null too for the project's own run, whose draft has the same path.
export function projectDesignFor({ base, isInProject }: OnBase, worktree: CardWorktree): string | null {
  if (!isInProject || isRunBranch(worktree.branch)) return null;
  const file = projectDesignPath(base);
  return worktree.filesAt(worktree.baseInBranch()).has(file) ? file : null;
}

// 'moved': somebody else pushed to the project branch first, so it is to be done again on the newest one.
export function keepDesign(on: OnBase, text: string, message: string): 'kept' | 'moved' {
  const { host, base } = on;
  host.fetch();
  if (designOnGithub(host, base) === text) return 'kept';
  const commit = commitOnBase(on, message, (git) => {
    const blob = git(['hash-object', '-w', '--stdin'], text);
    git(['update-index', '--add', '--cacheinfo', `100644,${blob},${projectDesignPath(base)}`]);
  });
  return isPushed(on, commit) ? 'kept' : 'moved';
}

// Puts `.scratch/` back as it was where the project left main, so that main gets none of temper's notes.
// 'moved': as in `keepDesign`.
export function takeScratchOut(on: OnBase, main: string, message: string): 'out' | 'moved' {
  const { host, base } = on;
  host.fetch();
  const inMirror = (...args: string[]) => runGit(['--git-dir', host.mirror, ...args], { maxBuffer: Infinity });
  const leftAt = inMirror('merge-base', onGithub(main), onGithub(base)).trim();
  if (inMirror('diff', '--name-only', leftAt, onGithub(base), '--', SCRATCH) === '') return 'out';
  const commit = commitOnBase(on, message, (git) => {
    git(['rm', '-r', '-f', '-q', '--cached', '--ignore-unmatch', '--', SCRATCH]);
    git(['update-index', '-z', '--index-info'], inMirror('ls-tree', '-r', '-z', leftAt, '--', SCRATCH));
  });
  return isPushed(on, commit) ? 'out' : 'moved';
}

// False when somebody else pushed first.
function isPushed({ host, base }: OnBase, commit: string): boolean {
  try {
    host.push(commit, base);
    return true;
  } catch (err) {
    if (err instanceof HostError && err.kind === 'rejected') return false;
    throw err;
  }
}

type GitOnIndex = (args: readonly string[], input?: string) => string;

// On top of the project branch, in an index of its own: nothing but `change` is new in the branch.
function commitOnBase({ host, clone, base }: OnBase, message: string, change: (git: GitOnIndex) => void): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'temper-index-'));
  const env = { ...safeGitEnv(), GIT_INDEX_FILE: path.join(folder, 'index') };
  const git: GitOnIndex = (args, input) => runGit(['--git-dir', host.mirror, ...args], { env, input }).trim();
  try {
    git(['read-tree', onGithub(base)]);
    change(git);
    const tree = git(['write-tree']);
    return git([...userIdentity(clone), 'commit-tree', tree, '-p', onGithub(base), '-m', message]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// Null once the design is on the project branch and the Initiative says so.
export async function endProjectDesign(build: Build, ctx: Ctx): Promise<Advance | null> {
  const { o, card, branch, ticket, progress, phase } = build;
  ctx.host.fetch();
  const on = onBase(ctx, await baseOf(o, ctx, card));
  try {
    if (keepDesign(on, designOfRun(build), messageOf(build)) === 'moved') return { phase };
  } catch (err) {
    if (!(err instanceof HostError) || err.kind !== 'declined') throw err;
    const happened = withDetails(`GitHub refused to take the project's design on ${on.base}`, [reasonOf(err, o)]);
    return blocked(stopped(happened, branch, [`Allow temper's token to push to ${on.base} on GitHub`]));
  }
  const said = projectIsDesigned(on.base);
  await ticket.write({ ...said, ...placeOnCard(build, { progress, now: { kind: 'temper' }, next: said.next }) });
  await markDesigned(o, ctx, card);
  return null;
}

function designOfRun(build: Build): string {
  const file = designPath(build.names.slug);
  const text = worktreeOf(build).read(file);
  if (text === null) throw new Error(`${file} is no longer on the branch ${build.branch}`);
  return redacted(text, build.o);
}

function messageOf({ card: { ticket }, progress }: Build): string {
  const sessions = progress.events.flatMap((event) => ('handoff' in event ? [event.handoff.sessionId] : []));
  return withTrailers(`chore(${ticket}): design the project`, { card: ticket, sessions });
}

export function projectIsDesigned(projectBranch: string): { now: string; next: string } {
  const where = `\`${projectDesignPath(projectBranch)}\` on \`${projectBranch}\``;
  return {
    now: `the project is designed: ${where}, and attached to this card`,
    next: "temper builds the project's tickets",
  };
}

// The label comes last: from then on the project's tickets may start.
export async function markDesigned(o: CycleOptions, ctx: Ctx, card: Card): Promise<void> {
  await leaveWithUser(o, ctx, card);
  await ctx.board.label(card.id, LABEL.designed);
  ctx.cards = ctx.cards.map((other) =>
    other.id === card.id ? { ...other, labels: [...other.labels, LABEL.designed] } : other,
  );
}
