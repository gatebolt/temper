import { createBoard, listSeen } from '../board.ts';
import type { Card, LinkedBoard } from '../board.ts';
import { redact } from '../events.ts';
import { MirrorRefusal } from '../githost/github.ts';
import type { GitHost } from '../githost/github.ts';
import { cloneDir } from '../paths.ts';
import { BOT_RIGHTS, checkRights } from '../rights.ts';
import type { RightsResult } from '../rights.ts';
import { cloneProblem, distrustedConfig, safeGit, worktreesDirProblem } from '../safe-git.ts';
import { shellWord } from '../shell-words.ts';
import { MINUTE_MS } from '../time-cost.ts';
import { resolveWatchList } from '../watch-list.ts';
import { COLUMN, projectBlockMove } from '../workflow.ts';
import {
  type Options, type CycleOptions, type Ctx, type Skipped, type Cloned, type Opened, type Memo, firstLine,
} from './options.ts';
import { WatchRefused } from './refusals.ts';
import { loadBoardState, saveBoardState, isForbidden } from './card-state.ts';

function hasOwnCommits(clone: string, main: string) {
  try {
    return safeGit(clone, ['rev-list', '--count', `refs/remotes/origin/${main}..refs/heads/${main}`]) !== '0';
  } catch { return false; }
}

// The board's clone, checked, fetched and fast-forwarded: { host, clone, main }, or why not. GitHub is fetched
// into the host's mirror, and the clone from the mirror once its config is checked: a card session may have put a
// command there.
function openClone(o: Options, project: LinkedBoard): Opened {
  let clone: string;
  let host: GitHost;
  try {
    clone = cloneDir(o.home, project.github);
    host = o.hostFor(project.github);
  } catch (err) {
    return { problem: firstLine(err), fix: "correct the GitHub: line in the project's description in Kaneo" };
  }
  let main: string;
  try {
    host.fetch();
    main = host.defaultBranch();
  } catch (err) {
    if (err instanceof MirrorRefusal) return { problem: err.message };
    return { problem: `could not fetch: ${firstLine(err)}`, passes: true };
  }
  try {
    host.ensureClone(clone, main);
    const risky = distrustedConfig(clone, host.remote) ?? worktreesDirProblem(clone);
    if (risky) return { problem: `clone ${risky}; remove it` };
    host.fetchInto(clone);
  } catch (err) {
    return { problem: firstLine(err) };
  }
  const inClone = `git -C ${shellWord(clone)}`;
  const why = cloneProblem(clone, main);
  if (why) {
    const fix = why === 'has uncommitted changes' ? `${inClone} status shows them: move them elsewhere, or undo them`
      : `${inClone} switch ${main}`;
    return { problem: `clone ${why}`, fix };
  }
  try {
    safeGit(clone, ['merge', '-q', '--ff-only', `refs/remotes/origin/${main}`]);
  } catch (err) {
    const problem = `clone's ${main} does not fast-forward to origin/${main}: ${firstLine(err)}`;
    // A lock that a killed git left fails the merge too, and nothing is to be thrown away for that.
    if (!hasOwnCommits(clone, main)) return { problem };
    return { problem, fix: `${inClone} log origin/${main}..${main} shows what only it has: save that elsewhere, then `
      + `${inClone} reset --hard origin/${main}` };
  }
  return { host, clone, main };
}

export function noteUntyped(o: Options, m: Memo, cards: Card[]) {
  for (const c of cards.filter((x) => x.type === null && x.column === COLUMN.ready && !m.untyped.has(x.id))) {
    m.untyped.add(c.id);
    o.post(`watch: note — card ${c.ticket} is in Ready without a type: label; it won't be built`);
  }
}

// An idle watcher signs in this often, to accept the bot's invites; a busy one signs in for each session's key.
export const INVITE_CHECK_MS = 5 * MINUTE_MS;

// A failed check is asked again this long after: a full check costs some 40 requests of Kaneo's 100 a minute.
const RIGHTS_RECHECK_MS = 5 * MINUTE_MS;
const AGREED = Object.values(BOT_RIGHTS).flat().length;

function rightsReason(o: CycleOptions, result: RightsResult) {
  if (result.ok) return null;
  const bot = o.keys.botUser()!.name;
  if (!result.extra.length && result.missing.length === AGREED) return `${bot} isn't a member: run /temper:setup`;
  const said = (what: string, rights: string[]) => `${what} right${rights.length > 1 ? 's' : ''} ${rights.join(', ')}`;
  const parts: string[] = [];
  if (result.extra.length) parts.push(said('has extra', result.extra));
  if (result.missing.length) parts.push(said('is missing', result.missing));
  return `${bot} ${parts.join(' and ')}`;
}

// Why the bot may not build in this workspace, or null. Checked once per workspace (and again at each watcher key
// swap), and a failed one again a few minutes on, so a fixed role is picked up without a restart. A check that can't be made skips the board this cycle.
async function rightsProblem(o: CycleOptions, m: Memo, workspaceId: string): Promise<Skipped | null> {
  let known = m.rights.get(workspaceId);
  if (!known || (!known.result.ok && o.now() - known.at >= RIGHTS_RECHECK_MS)) {
    try {
      known = { result: await checkRights(o.client, workspaceId), at: o.now() };
    } catch (err) {
      const reason = `could not check ${o.keys.botUser()!.name}'s rights (${firstLine(err)}); trying again next cycle`;
      return { reason, passes: true };
    }
    m.rights.set(workspaceId, known);
  }
  const reason = rightsReason(o, known.result);
  return reason === null ? null : { reason, passes: false };
}

function skip(o: Options, m: Memo, projectId: string, name: string, { reason, passes }: Skipped) {
  if (m.skipped.get(projectId)?.reason !== reason) o.post(`watch: skipped — ${name}: ${reason}`);
  m.skipped.set(projectId, { name, reason, passes });
}

// A 403 means the bot's rights changed under it: the board waits a cycle, and its workspace is checked again.
export function forbidden(o: CycleOptions, m: Memo, { projectId, workspaceId, name }: Pick<Ctx, 'projectId' | 'workspaceId' | 'name'>) {
  m.rights.delete(workspaceId);
  const reason = `Kaneo refused a request (403); checking ${o.keys.botUser()!.name}'s rights again next cycle`;
  skip(o, m, projectId, name, { reason, passes: true });
}

// Runs one board's part of the cycle; false when Kaneo refused it, and the board is marked refused and left out of
// the rest of the cycle.
export async function onBoard(o: CycleOptions, m: Memo, ctx: Ctx, fn: () => Promise<void>) {
  try {
    await fn();
    return true;
  } catch (err) {
    if (!isForbidden(err)) throw err;
    ctx.refused = true;
    forbidden(o, m, ctx);
    return false;
  }
}

// The boards on the watch list; bad entries are said, and any of them stops the watcher.
async function listedBoards(o: CycleOptions) {
  const { boards, problems } = resolveWatchList(o.watch, await listSeen(o.client));
  for (const problem of problems) o.post(`watch: bad entry — ${problem}`);
  if (problems.length) {
    const n = problems.length;
    throw new WatchRefused(`the watch list in ~/.config/temper/watch.json has ${n} bad ${n === 1 ? 'entry' : 'entries'}; `
      + 'fix it with temper boards');
  }
  return boards;
}

type Listed = Awaited<ReturnType<typeof listedBoards>>[number];

// A clone that isn't ready is said once, then kept for the status.
function waitForClone(o: CycleOptions, m: Memo, project: Listed, name: string, opened: Opened & { problem: string }) {
  const { problem } = opened;
  if (m.waiting.get(project.id) !== problem) o.post(`watch: waiting — ${name}: ${problem}`);
  m.waiting.set(project.id, problem);
  m.skipped.set(project.id, { name, reason: redact(problem, o.secrets()), passes: opened.passes ?? false,
    fix: opened.fix ?? null });
}

// One board's context, or null when it is left out of this cycle.
async function openBoard(o: CycleOptions, m: Memo, project: Listed): Promise<Ctx | null> {
  const name = `${project.name} (${project.github})`;
  const why = await rightsProblem(o, m, project.workspaceId);
  if (why) { skip(o, m, project.id, name, why); return null; }
  const opened = openClone(o, project);
  if (opened.problem) { waitForClone(o, m, project, name, opened); return null; }
  m.waiting.delete(project.id);
  const board = createBoard({ client: o.client, projectId: project.id, workspaceId: project.workspaceId,
    events: o.post, fetch: o.fetch });
  let cards: Card[];
  try {
    cards = await board.listCards();
  } catch (err) {
    if (!isForbidden(err)) throw err;
    forbidden(o, m, { projectId: project.id, workspaceId: project.workspaceId, name });
    return null;
  }
  m.skipped.delete(project.id);
  return { projectId: project.id, workspaceId: project.workspaceId, name, board, ...(opened as Cloned), cards };
}

// A board skipped for the bot's rights, or whose clone isn't ready, is said once and left out of this cycle.
export async function openBoards(o: CycleOptions, m: Memo) {
  const ctxs: Ctx[] = [];
  const seen = new Set();
  for (const project of await listedBoards(o)) {
    seen.add(project.id);
    const ctx = await openBoard(o, m, project);
    if (ctx) ctxs.push(ctx);
  }
  for (const id of m.waiting.keys()) if (!seen.has(id)) m.waiting.delete(id);
  for (const id of m.skipped.keys()) if (!seen.has(id)) m.skipped.delete(id);
  return ctxs;
}

export async function refresh(ctx: Ctx) {
  ctx.cards = await ctx.board.listCards();
  ctx.dirty = false;
}

// Read again only when this cycle changed the board's cards.
export async function refreshIfDirty(ctx: Ctx) {
  if (ctx.dirty) await refresh(ctx);
}

// An Initiative put back in Ready (from Blocked, say) is picked up again.
export async function resumeInitiatives(ctx: Ctx) {
  for (const init of ctx.cards.filter((c) => c.type === 'initiative' && c.column === COLUMN.ready)) {
    await ctx.board.moveCard(init.id, COLUMN.inProgress, 'Back from Ready: the watcher picks the Initiative up again');
    init.column = COLUMN.inProgress;
  }
}

// The Initiatives an older watcher Blocked for a Blocked card in their tree, kept in the board's state, are freed;
// one the user Blocked, or moved out of Blocked, is forgotten.
export async function projectBlocks(o: Options, ctx: Ctx) {
  const state = loadBoardState(o, ctx);
  const byRule = new Set(state.blockedByRule ?? []);
  const moves = projectBlockMove(ctx.cards, byRule);
  for (const move of moves) {
    await ctx.board.moveCard(move.id, move.to, move.note);
    (ctx.cards.find((c) => c.id === move.id) as Card).column = move.to;
  }
  const kept = [...byRule].filter((id) => ctx.cards.find((c) => c.id === id)?.column === COLUMN.blocked);
  if (moves.length || kept.length !== (state.blockedByRule ?? []).length) {
    saveBoardState(o, ctx, { ...state, blockedByRule: kept });
  }
}
