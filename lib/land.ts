// The runner's own code, never Claude: lands a card from the watcher's clone onto GitHub, working in a private
// scratch clone. A ticket's branch is pushed and gets a PR to main, or to its project's branch. A card session could
// have written the clone's git config and hooks, so every git command here turns hooks and fsmonitor off, and a land
// refuses to start while the config names a command to run. The card's commits are taken into the host's mirror and
// pushed from there, never from the clone. Pushes are never forced.
import { existsSync, lstatSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Board, Card } from './board.ts';
import { statePaths } from './paths.ts';
import { isNoLongerTeamsDraft, leaveToUserFromNowOn, type PrRecord, type PrStore } from './prs.ts';
import {
  distrustedConfig, globalGitConfig, requireRepoPath, safeGit as git, ticketBranches, worktreesDirProblem,
} from './safe-git.ts';
import {
  Aborted, GATES_COMMAND, fillFromGithub, gatesOnMain, newScratchFolder, runGates, scratchGit,
  type GateRunner, type RedGate,
} from './scratch-gates.ts';
import { askMain, withItsError } from './main-gates.ts';
import { NAMES_NO_COMMAND, gateCommands, gatesValue } from './temper-md.ts';
import { sectionOf } from './description.ts';
import { redact } from './events.ts';
import { withJsonForms } from './transcripts.ts';
import { KILL_GRACE_MS } from './reap.ts';
import { versionText } from './version.ts';
import type { LandingFailure } from './team/core/decisions/history.ts';
import { stopForMain } from './team/core/decisions/main-gates.ts';
import {
  leftToUser, notGivenToTeam, notStarted, othersPushed, othersPushedAndLeftToUser, stopped, withDetails,
} from './team/core/decisions/stops.ts';
import { looksAtMain, pullRequestEnded, runsTheGates, waitsForChecks } from './team/core/ticket/pull-request-story.ts';
import { temperStopped, waitsFor } from './team/core/ticket/story-changes.ts';
import type { CardStory } from './team/core/ticket/story.ts';
import { failureForTheWatcher, waitingInWords } from './team/failures.ts';
import { makeBranchFromGithub } from './team/mirror-git.ts';
import { kindOfPr, projectBranchIn } from './team/on-base.ts';
import { branchInRebase } from './team/worktree-safety.ts';
import type { CardSpeaker } from './watch/card-speaker.ts';
import { isRunBranch, LABEL, LANDABLE } from './workflow.ts';
import { prTitle, withTrailers } from './conventional.ts';
import type { GitHost } from './githost/github.ts';
import { HostError } from './githost/host-error.ts';
import { MirrorRefusal } from './githost/mirror.ts';

const TEMPER_MD_MAX = 64 * 1024;

type Failure = { stderr?: unknown; stdout?: unknown; status?: unknown; message?: unknown };
type Pr = { number: number; url: string };
// `tip`: the commit that the gates passed on.
type Pushed = { pr: Pr; tip: string };
type Step = (name: string, what: string) => void;
type Sg = (dir: string, args: string[]) => string;

export type Land = GateRunner & Pick<CardSpeaker, 'tell' | 'block' | 'isHeld'> & {
  card: Card; board: Board; clone: string; host: GitHost; target: string; isInProject: boolean; projectId: string;
  sessions: string[]; prs: PrStore; version: string | null; scratches: string[]; sg: Sg; step: Step;
};

// What a land came to: `skip` to leave the card labelled for the next land, `aborted` when the watcher was stopping.
export type LandResult =
  | { ok: true; pr: Pr }
  | { ok: false; reason: string; skip?: boolean; aborted?: boolean };

const firstLine = (err: unknown) => String((err as Failure).stderr || (err as Failure).message).trim().split('\n')[0];

// `whatToDo` and `whatToDoAlone` are for a card that has a branch, the second when temper no longer holds the card.
// `failure` is what the team can fix, or null.
class Refusal extends Error {
  declare whatToDo: typeof stopped;
  declare whatToDoAlone: typeof leftToUser;
  declare failure: LandingFailure | null;
  constructor(
    reason: string, whatToDo = stopped, failure: LandingFailure | null = null, whatToDoAlone = leftToUser,
  ) {
    super(reason);
    this.name = 'Refusal';
    this.whatToDo = whatToDo;
    this.whatToDoAlone = whatToDoAlone;
    this.failure = failure;
  }
}

class PullRequestEnded extends Error {
  declare state: 'merged' | 'closed';
  constructor(state: 'merged' | 'closed') {
    super(`its pull request was ${state}, and the next poll moves the card`);
    this.name = 'PullRequestEnded';
    this.state = state;
  }
}

class MovedAway extends Error {
  declare column: string;
  constructor(column: string) {
    super(`card is ${column}`);
    this.name = 'MovedAway';
    this.column = column;
  }
}

function configRefusal(cwd: string, host: GitHost) {
  const why = distrustedConfig(cwd, host.remote);
  return why ? new Refusal(`clone ${why}`) : null;
}

function gatesOnCard(scratch: string) {
  let size;
  try { size = Number(scratchGit(scratch, ['cat-file', '-s', 'HEAD:.claude/temper.md'])); } catch { return null; }
  if (size > TEMPER_MD_MAX) throw new Refusal('the card makes .claude/temper.md bigger than 64 KiB');
  const gates = gatesValue(scratchGit(scratch, ['cat-file', 'blob', 'HEAD:.claude/temper.md']));
  if (gates !== null && gateCommands(gates) === null) throw new Refusal(`the card's Gates: line ${NAMES_NO_COMMAND}`);
  return gates;
}

// More than one branch per ticket is the user's to sort out.
function findBranch(clone: string, ticket: string) {
  const found = ticketBranches(clone, ticket);
  if (found.length > 1) throw new Refusal(`several branches for ${ticket}: ${found.join(', ')}`);
  return found[0] ?? null;
}

function isAncestor(sg: Sg, dir: string, commit: string, of: string) {
  try { sg(dir, ['merge-base', '--is-ancestor', commit, of]); return true; } catch { return false; }
}

// The scratch clone's .git as the gates found it: the same real folder (by inode) and the same config. A gate
// that changed it could make the land's own git run anything.
function gitDirOf(scratch: string) {
  try {
    const st = lstatSync(path.join(scratch, '.git'));
    if (!st.isDirectory()) return null;
    return `${st.dev}:${st.ino}\n${readFileSync(path.join(scratch, '.git', 'config'), 'utf8')}`;
  } catch { return null; }
}

export function userIdentity(clone: string) {
  const local = (key: string) => { try { return git(clone, ['config', '--local', '--get', key]); } catch { return ''; } };
  const get = (key: string) => globalGitConfig(key) || local(key);
  return [['user.name', get('user.name')], ['user.email', get('user.email')]]
    .filter(([, v]) => v).flatMap(([k, v]) => ['-c', `${k}=${v}`]);
}

function sectionText(description: string, heading: string) {
  const { lines, start, end } = sectionOf(description, heading);
  return start < 0 ? '' : lines.slice(start + 1, end).join('\n').trim();
}

const reviewSummary = (description: string) => sectionText(description, 'Review record') || 'No review record on the card.';

async function passGates(land: Land, scratch: string, gates: string, whose: string) {
  const result = await runGates(land, scratch, gates);
  if (result.kind === 'green') return;
  if (result.kind === 'not-run') throw new Refusal(`gates could not run: ${result.reason}`);
  throw await redGateRefusal(land, result.gate, whose);
}

// A gate that fails on the target too is not the card's to fix.
async function redGateRefusal(land: Land, gate: RedGate, whose: string) {
  const { target } = land;
  const what = gate.hasTimedOut ? `timed out${whose}: ${gate.command}` : `failed${whose}: ${withItsError(gate)}`;
  const failed = redact(`gate ${what}`, withJsonForms(land.secrets()));
  const sayIt = () => land.tell(land.card, looksAtMain(target));
  const stop = stopForMain(await askMain(land, target, [gate.command], sayIt), { main: target, failed });
  if (stop !== null) return new Refusal(stop.reason, stop.whatToDo);
  return new Refusal(failed, stopped, { reason: 'land-failed', detail: failed });
}

function makeScratch(land: Land) {
  const scratch = newScratchFolder(land);
  land.scratches.push(scratch);
  fillFromGithub(scratch, land.host);
  return scratch;
}

// The card's branch, taken from the clone into the host's mirror, checked out in the scratch clone: its commit.
function checkoutBranch(land: Land, scratch: string, branch: string) {
  const tip = land.host.take(land.clone, branch);
  land.host.fetchInto(scratch, [`+${tip}:refs/heads/${branch}`]);
  land.sg(scratch, ['checkout', '-q', branch]);
  return tip;
}

// The column that the user moved the card to, or null while it can still land.
async function movedAwayTo({ board, card }: Land): Promise<string | null> {
  const column = await board.columnOf(card.id);
  return column === null || LANDABLE.has(column) ? null : column;
}

// The target's Gates: line, and the card's own when it changes it, on `branch` checked out in the scratch clone. What
// is pushed after is what was gated: a gate runs the card's code, which could commit or switch branches. Gates can run
// for long, so the last thing before a push is to ask where the card is.
async function gate(land: Land, scratch: string, branch: string) {
  const { target, sg } = land;
  const found = gatesOnMain(scratch, target);
  if ('problem' in found) throw new Refusal(found.problem);
  const { gates } = found;
  const checkedOut = () => {
    try { return sg(scratch, ['symbolic-ref', '-q', 'HEAD']); } catch { return null; }
  };
  const tip = sg(scratch, ['rev-parse', `refs/heads/${branch}`]);
  const gitDir = gitDirOf(scratch);
  const risky = configRefusal(scratch, land.host);
  if (risky) throw risky;
  const run = (value: string, whose: string) => passGates(land, scratch, value, whose);
  // A card that changes the Gates: line lands only if both lines pass on it: the target's, which the card
  // can't weaken, and its own, which every later land will run.
  const own = gatesOnCard(scratch);
  if (own === gates) await run(gates, '');
  else {
    if (own === null) throw new Refusal('the card removes the Gates: line from .claude/temper.md');
    land.say(`land: gates — the card changes the Gates: line; running ${target}'s, then the card's`);
    await run(gates, ` (${target}'s Gates: line)`);
    await run(own, " (the card's Gates: line)");
  }
  // The gates may write the scratch clone, never its .git: a changed one could make the git below run anything.
  if (gitDirOf(scratch) !== gitDir) throw new Refusal("the gates changed the scratch clone's .git");
  const after = distrustedConfig(scratch, land.host.remote);
  if (after) throw new Refusal(`the gates changed the scratch clone's .git: it ${after}`);
  let moved = checkedOut() !== `refs/heads/${branch}`;
  if (!moved) {
    try { moved = sg(scratch, ['rev-parse', `refs/heads/${branch}`]) !== tip; } catch { moved = true; }
  }
  if (moved) throw new Refusal(`the gates moved ${branch} or HEAD in the scratch clone`);
  const column = await movedAwayTo(land);
  if (column !== null) throw new MovedAway(column);
}

export const prText = (card: Card, sessions: string[]) => ({
  title: prTitle(card),
  body: withTrailers(reviewSummary(card.description), { card: card.ticket, sessions }),
});

// The record of a project's ticket that has landed before. Its branch on GitHub can be ahead of the clone's: upkeep
// merges the base in there, and people push.
function landedInProject({ prs, card }: Land): PrRecord | null {
  const rec = prs.get(card.id);
  return rec?.kind === 'project-ticket' && isNoLongerTeamsDraft(rec) ? rec : null;
}

// A computer that has not built the card has no branch of it.
function branchFromGithub(land: Land): string | null {
  const rec = landedInProject(land);
  if (rec === null) return null;
  land.host.fetch();
  makeBranchFromGithub(land, rec.branch);
  return rec.branch;
}

function checkoutNewest(land: Land, scratch: string, branch: string) {
  const tip = checkoutBranch(land, scratch, branch);
  const onGithub = `refs/remotes/origin/${branch}`;
  if (landedInProject(land) === null || !isAncestor(land.sg, scratch, tip, onGithub)) return tip;
  land.sg(scratch, ['merge', '-q', '--ff-only', onGithub]);
  return land.sg(scratch, ['rev-parse', 'HEAD']);
}

async function pushTicket(land: Land, branch: string): Promise<Pushed> {
  const { card, host, target, prs } = land;
  const scratch = makeScratch(land);
  const tip = checkoutNewest(land, scratch, branch);
  await land.tell(card, runsTheGates(target));
  await gate(land, scratch, branch);
  const tracked = prs.get(card.id);
  // The user may have closed or merged it while the gates ran.
  const state = tracked && host.prState(tracked.number);
  if (state === 'merged' || state === 'closed') throw new PullRequestEnded(state);
  host.push(tip, branch);
  const text = prText(card, land.sessions);
  const open = tracked?.branch === branch ? tracked : openPrOf(host, branch);
  if (open === null) return { pr: host.openPr({ head: branch, base: target, ...text }), tip };
  host.describePr(open.number, text);
  host.markReady(open.number);
  return { pr: { number: open.number, url: open.url }, tip };
}

function openPrOf(host: GitHost, branch: string): Pr | null {
  const found = host.findPr(branch);
  return found?.state === 'OPEN' ? found : null;
}

type WorktreeEntry = { folder: string; lines: string[] };

// The lock of a git that was killed while it made the worktree, maybe before it had any files.
const HALF_MADE = 'locked initializing';

export function worktreeEntry(clone: string, branch: string): { folder: string; isHalfMade: boolean } | null {
  const entry = worktreeEntries(clone).find(({ lines }) => lines.includes(`branch refs/heads/${branch}`));
  return entry === undefined
    ? null
    : { folder: entry.folder, isHalfMade: entry.lines.includes(HALF_MADE) };
}

function worktreeEntries(clone: string): WorktreeEntry[] {
  const listed = git(clone, ['worktree', 'list', '--porcelain', '-z']).split('\0\0').map((e) => e.split('\0'));
  return listed.flatMap((lines) => {
    const folder = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
    return folder === undefined ? [] : [{ folder, lines }];
  });
}

const worktreeOf = (clone: string, branch: string): string | null => worktreeEntry(clone, branch)?.folder ?? null;

const worktreesFolder = (clone: string) => path.join(clone, '.claude', 'worktrees');

// A path from .git/worktrees, which a card can write, is trusted only when it is a real folder directly in
// .claude/worktrees, or was one that is gone.
export function isCardWorktree(clone: string, folder: string): boolean {
  try {
    const isElsewhere = realpathSync(path.dirname(folder)) !== realpathSync(worktreesFolder(clone));
    return !isElsewhere && (lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() ?? true);
  } catch { return false; }
}

function detachedWorktreeIn(clone: string, slug: string): string | null {
  const entry = worktreeEntries(clone).find(({ folder, lines }) =>
    lines.includes('detached') && path.basename(folder) === slug && isCardWorktree(clone, folder));
  return entry === undefined || isOfUser(entry) ? null : entry.folder;
}

// One whose git folder can't be read may be the user's too.
function isOfUser({ folder, lines }: WorktreeEntry): boolean {
  if (lines.some((line) => /^locked\b/.test(line) && line !== HALF_MADE)) return true;
  if (!existsSync(folder)) return false;
  try {
    const branch = branchInRebase(folder);
    return branch !== null && !isRunBranch(branch);
  } catch { return true; }
}

function trustedWorktreeOf(clone: string, branch: string): string | null {
  const folder = worktreeOf(clone, branch);
  return folder !== null && existsSync(folder) && isCardWorktree(clone, folder) ? folder : null;
}

type RepoWithSteps = { clone: string; host: GitHost; step: Step };

// Force twice (leftovers, Claude Code's lock). For a folder that is gone, git drops its entry.
export function removeWorktree(repo: RepoWithSteps, branch: string) {
  removeWorktreeFoundBy(repo, () => worktreeOf(repo.clone, branch));
}

// One on no branch, which `removeWorktree` can't find. One that is on a branch, locked or in the middle of a rebase of
// a branch of the user's stays.
export function removeDetachedWorktree(repo: RepoWithSteps, slug: string) {
  removeWorktreeFoundBy(repo, () => detachedWorktreeIn(repo.clone, slug));
}

function removeWorktreeFoundBy({ clone, host, step }: RepoWithSteps, find: () => string | null) {
  const risky = distrustedConfig(clone, host.remote) ?? worktreesDirProblem(clone);
  if (risky) return step('clone', `card worktree not removed: ${risky}`);
  const wt = find();
  if (!wt || !existsSync(worktreesFolder(clone))) return;
  if (!isCardWorktree(clone, wt)) {
    return step('clone', `card worktree not removed: ${wt} is not a folder in .claude/worktrees`);
  }
  try {
    git(clone, ['worktree', 'remove', '--force', '--force', wt]);
  } catch (err) {
    step('clone', `card worktree not removed: ${firstLine(err)}`);
  }
}

export function deleteBranch({ clone, host, step }: RepoWithSteps, branch: string) {
  const risky = distrustedConfig(clone, host.remote);
  if (risky) return step('clone', `card branch not deleted: ${risky}`);
  try { git(clone, ['branch', '-q', '-D', branch]); } catch (err) {
    step('clone', `card branch not deleted: ${firstLine(err)}`);
  }
}

const PR_LINE = /^PR: /;

export const hasPrLine = ({ description }: Pick<Card, 'description'>) =>
  description.split('\n').some((line) => PR_LINE.test(line));

// Null for a pull request of another repo too.
export function numberInPrLine({ description }: Pick<Card, 'description'>, repo: string): number | null {
  const line = description.split('\n').find((one) => PR_LINE.test(one));
  const [, found, number] = /\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)\s*$/.exec(line ?? '') ?? [];
  return found === repo ? Number(number) : null;
}

function withPrLine(description: string, url: string) {
  const rest = description.split('\n').filter((l) => !PR_LINE.test(l)).join('\n').replace(/^\n+/, '');
  return rest ? `PR: ${url}\n\n${rest}` : `PR: ${url}`;
}

// The link goes on the card once: a PR reused by a later land is already there.
export async function recordPr(board: Board, card: Card, url: string, version: string | null) {
  let isNew = false;
  await board.rewriteDescription(card, (description) => {
    const withLink = withPrLine(description, url);
    isNew = withLink !== description;
    return withLink;
  });
  if (isNew) await board.comment(card.id, `PR: ${url}\nOpened by temper ${versionText(version)}`);
}

// The board side of a land. The label comes off last, so a Kaneo failure anywhere here leaves the card
// labelled: the next cycle comes back through it and finishes.
async function finishTicket(land: Land, branch: string, { pr, tip }: Pushed): Promise<LandResult> {
  const { card, board, host, target, isInProject, prs, projectId, version, step } = land;
  await recordPr(board, card, pr.url, version);
  const kind = kindOfPr({ base: target, isInProject });
  prs.track({
    cardId: card.id, projectId, repo: host.repo, number: pr.number, url: pr.url, branch,
    ...(kind.kind === 'project-ticket' ? { ...kind, gatedHead: tip } : kind),
  });
  await land.tell(card, waitsForChecks(pr.url, target));
  await board.unlabel(card.id, LABEL.readyToLand);
  step('pushed', `${branch}, PR ${pr.url}`);
  return { ok: true, pr };
}

// What a refusal quotes, from GitHub or a gate, can hold a secret.
async function leaveToUser(
  land: Land, refusal: Refusal, branch: string | null, whyNotSent: string | null,
): Promise<LandResult> {
  const { board, card, secrets, step, target, isInProject } = land;
  const reason = redact(refusal.message, withJsonForms(secrets()));
  const happened = notGivenToTeam(withDetails('temper could not land the card', [reason]), whyNotSent);
  const whatToDo = (on: string) => (land.isHeld(card)
    ? refusal.whatToDo(happened, on)
    : refusal.whatToDoAlone(happened, on, projectBranchIn({ base: target, isInProject })));
  // Before the card is Blocked: when Kaneo fails at that, the next poll follows the pull request again and lands it.
  leaveToUserFromNowOn(land.prs, card.id);
  await land.block(card, branch === null ? notStarted(happened) : whatToDo(branch));
  await board.unlabel(card.id, LABEL.readyToLand);
  step('blocked', reason);
  return { ok: false, reason };
}

async function leaveWhereMoved({ tell, board, card, step }: Land, column: string): Promise<LandResult> {
  await tell(card, temperStopped(`as the card was moved to ${column}`));
  await board.unlabel(card.id, LABEL.readyToLand);
  const reason = `card is ${column}`;
  step('skipped', reason);
  return { ok: false, reason, skip: true };
}

type Waiting = { reason: string; inWords: (reason: string) => Partial<CardStory> };

// GitHub, Kaneo or the network having a bad moment, or a mirror the watcher must rebuild: the card stays labelled and
// the next cycle tries again. A card whose pull request has ended stays labelled too, for upkeep to move it. A push
// GitHub refuses won't go through on a retry, and any other error would recur every cycle and hold up the whole
// board, so both go to the user.
function landFailure(err: unknown, worktree: string | null):
  { waiting: Waiting; refusal?: undefined } | { refusal: Refusal; waiting?: undefined } {
  // The next cycle's fetch says it on the board too, and lands nothing until the mirror is rebuilt.
  if (err instanceof MirrorRefusal) {
    const inWords = (reason: string) => ({ now: waitsFor('its mirror to be repaired', reason) });
    return { waiting: { reason: err.message, inWords } };
  }
  if (err instanceof PullRequestEnded) {
    return { waiting: { reason: err.message, inWords: () => pullRequestEnded(err.state) } };
  }
  const failure = failureForTheWatcher(err);
  if (failure !== null) {
    return { waiting: { reason: firstLine(err), inWords: (reason) => ({ now: waitingInWords(failure, reason) }) } };
  }
  if (!(err instanceof HostError)) return { refusal: new Refusal(`land error: ${firstLine(err)}`) };
  if (err.kind === 'declined') return { refusal: new Refusal(`land error: ${err.message}`) };
  const keepThem = (happened: string, branch: string) => othersPushed(happened, branch, worktree);
  const keepThemAlone = (happened: string, branch: string, projectBranch: string | null) =>
    othersPushedAndLeftToUser(happened, branch, worktree, projectBranch);
  const reason = 'the branch on GitHub has commits that temper does not have';
  return { refusal: new Refusal(reason, keepThem, null, keepThemAlone) };
}

// `target` is the branch that the pull request goes into: the host's default branch, or the ticket's project branch.
export async function landCard({
  card: given, board, clone, host, target, isInProject, projectId, prs, sessions = [], version, home = os.homedir(),
  events = () => {}, secrets, tell, block, isHeld, sendToTeam,
  gatesCommand = GATES_COMMAND, env = process.env, signal, gateTimeoutMs, killGraceMs = KILL_GRACE_MS,
}: CardSpeaker & {
  card: Card; board: Board; clone: string; host: GitHost; target: string; isInProject: boolean; projectId: string;
  prs: PrStore; sessions?: string[]; version: string | null; home?: string; events?: (line: string) => void;
  secrets: () => string[]; gatesCommand?: string[];
  env?: NodeJS.ProcessEnv; signal?: AbortSignal; gateTimeoutMs?: number; killGraceMs?: number;
}): Promise<LandResult> {
  requireRepoPath(clone, 'clone');
  if (typeof target !== 'string' || !target) throw new Error('target is missing');
  const card = await board.getCard(given.id);
  let identity: string[] | undefined;
  // What every step of this land shares. `step(name, what)` posts `<ticket> land: name — what`; `say(line)` posts
  // `<ticket> line`.
  const land: Land = {
    card, tell, block, isHeld, board, clone, host, target, isInProject, sessions, projectId, prs, version, secrets, env,
    signal, gatesCommand, gateTimeoutMs, killGraceMs,
    landDir: statePaths(home).land,
    scratches: [],
    // The identity is read only once the clone's config has been checked.
    sg: (dir: string, args: string[]) => scratchGit(dir, args, (identity ??= userIdentity(clone))),
    step: (name: string, what: string) => events(`${card.ticket} land: ${name} — ${what}`),
    say: (line: string) => events(`${card.ticket} ${line}`),
  };
  const { step } = land;
  const cleanUp = () => { for (const s of land.scratches.splice(0)) rmSync(s, { recursive: true, force: true }); };

  if (!LANDABLE.has(card.column)) return leaveWhereMoved(land, card.column);

  let branch: string | null = null;
  let worktree: string | null = null;
  let pushed: Pushed | null = null;
  let refusal: Refusal | null | undefined = null;
  let waiting: Waiting | null | undefined = null;
  let aborted = false;
  let movedTo: string | null = null;
  try {
    const risky = configRefusal(clone, host);
    if (risky) throw risky;
    const wtProblem = worktreesDirProblem(clone);
    if (wtProblem) throw new Refusal(`clone ${wtProblem}`);
    // Before the branch, as the project branch has the name of one of its branches.
    if (card.type === 'initiative') throw new Refusal('an Initiative has no work of its own to land');
    branch = findBranch(clone, card.ticket) ?? branchFromGithub(land);
    if (!branch) throw new Refusal(`no branch for ${card.ticket}`);
    worktree = trustedWorktreeOf(clone, branch);
    pushed = await pushTicket(land, branch);
  } catch (err) {
    if (err instanceof Aborted) aborted = true;
    else if (err instanceof MovedAway) movedTo = err.column;
    else if (err instanceof Refusal) refusal = err;
    else ({ refusal, waiting } = landFailure(err, worktree));
  } finally {
    cleanUp();
  }
  if (movedTo !== null) return leaveWhereMoved(land, movedTo);
  if (waiting) {
    step('waiting', waiting.reason);
    const reason = redact(waiting.reason, withJsonForms(secrets()));
    await tell(card, waiting.inWords(reason));
    return { ok: false, skip: true, reason };
  }
  if (aborted) {
    step('stopped', 'the watcher is stopping; the card stays labelled for the next land');
    await tell(card, { now: 'temper was stopped while it ran the gates, and runs them again once it is started' });
    return { ok: false, reason: 'stopped', aborted: true };
  }
  if (refusal) {
    const { failure } = refusal;
    const sent = failure === null ? null : await sendToTeam(card, { kind: 'landing-failed', failure });
    if (sent?.isSent) return { ok: false, reason: refusal.message };
    movedTo = await movedAwayTo(land);
    if (movedTo !== null) return leaveWhereMoved(land, movedTo);
    return leaveToUser(land, refusal, branch, sent?.whyNot ?? null);
  }
  return finishTicket(land, branch as string, pushed as Pushed);
}

// The project's one PR, from its branch to main, with the Initiative's wrap-up as its body: the open one, or a new
// one. Returns { number, url }.
export async function openProjectPr({ initiative, board, host, branch, prs, projectId, sessions = [], version }: {
  initiative: Card; board: Board; host: GitHost; branch: string; prs: PrStore; projectId: string;
  sessions?: string[]; version: string | null;
}): Promise<Pr> {
  const found = host.findPr(branch);
  const pr = found?.state === 'OPEN' ? { number: found.number, url: found.url } : host.openPr({
    head: branch, base: host.defaultBranch(), title: prTitle(initiative),
    body: withTrailers(sectionText(initiative.description, 'Wrap-up') || 'No wrap-up on the Initiative.',
      { card: initiative.ticket, sessions }),
  });
  await recordPr(board, initiative, pr.url, version);
  // A PR reopened under a new number replaces the old record.
  prs.track({ cardId: initiative.id, projectId, repo: host.repo, number: pr.number, url: pr.url, branch,
    kind: 'project' });
  return pr;
}
