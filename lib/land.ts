// The runner's own code, never Claude: lands a card from the watcher's clone onto GitHub, working in a private
// scratch clone. A ticket's branch is pushed and gets a PR to main; a project card is squashed onto its project
// branch. A card session could have written the clone's git config and hooks, so every git command here turns hooks
// and fsmonitor off, and a land refuses to start while the config names a command to run. The card's commits are
// taken into the host's mirror and pushed from there, never from the clone. Pushes are never forced.
import { existsSync, lstatSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Board, Card } from './board.ts';
import { statePaths } from './paths.ts';
import type { PrStore } from './prs.ts';
import {
  cloneProblem, distrustedConfig, gitHead, globalGitConfig, isolatedGitEnv, requireRepoPath, safeGit as git,
  ticketBranches, worktreesDirProblem,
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
import type { CardSpeaker } from './watch/card-speaker.ts';
import { COLUMN, LABEL, LANDABLE, epicRollUp } from './workflow.ts';
import { prTitle, withTrailers } from './conventional.ts';
import type { GitHost } from './githost/github.ts';
import { HostError } from './githost/host-error.ts';
import { MirrorRefusal } from './githost/mirror.ts';

const TEMPER_MD_MAX = 64 * 1024;

type Failure = { stderr?: unknown; stdout?: unknown; status?: unknown; message?: unknown };
type Pr = { number: number; url: string };
type Step = (name: string, what: string) => void;
type Sg = (dir: string, args: string[]) => string;

// `main` is null until the card is to be landed.
export type Land = GateRunner & Pick<CardSpeaker, 'tell' | 'block' | 'isHeld'> & {
  card: Card; board: Board; clone: string; host: GitHost; main: string | null; target: string; projectId: string;
  sessions: string[]; prs: PrStore; version: string | null; scratches: string[]; sg: Sg; step: Step;
};

// What a land came to: `pr` for a ticket, `merged` for a project card, `skip` to leave the card labelled for the next
// land, `aborted` when the watcher was stopping.
export type LandResult =
  | { ok: true; pr?: Pr; merged?: string }
  | { ok: false; reason: string; skip?: boolean; aborted?: boolean };

const firstLine = (err: unknown) => String((err as Failure).stderr || (err as Failure).message).trim().split('\n')[0];

// `whatToDo` and `whatToDoAlone` are for a card that has a branch, the second when temper no longer holds the card.
// `failure` is what the team can fix, or null.
class Refusal extends Error {
  declare whatToDo: typeof stopped;
  declare whatToDoAlone: typeof stopped;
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

// A squash commit names its card and the branch tip it merged in trailers, so a renamed card is still found, and
// a card rebuilt after its merge is merged again.
const CARD_TRAILER = 'Temper-Card';
const TIP_TRAILER = 'Temper-Branch-Tip';
const MERGES_SEARCHED = 20;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The card's squash merges on origin/<target> as the scratch clone fetched it from the host, newest first, each as
// [sha, tree, card, branch tip it merged].
function cardMerges(scratch: string, target: string, ticket: string) {
  const trailer = (k: string) => `%x00%(trailers:key=${k},valueonly,separator=%x1f)`;
  const out = scratchGit(scratch, ['log', '-n', String(MERGES_SEARCHED), '-E',
    `--grep=^${CARD_TRAILER}: ${escapeRegex(ticket)}$`,
    `--format=%x1e%H%x00%T${[CARD_TRAILER, TIP_TRAILER].map(trailer).join('')}`, `refs/remotes/origin/${target}`]);
  return out.split('\x1e').filter(Boolean).map((r) => r.split('\0').map((f) => f.trim()))
    .filter(([, , card]) => card === ticket);
}

// The card's merge on the target of `tip` (the branch tip in the clone), or null. A merge counts too when the tip
// has the merge's tree. With no tip, the card's latest merge.
function mergedOnTarget(scratch: string, { target, card }: Pick<Land, 'target' | 'card'>, tip?: string | null) {
  const merges = cardMerges(scratch, target, card.ticket);
  if (!tip) return merges[0]?.[0] ?? null;
  const tipTree = scratchGit(scratch, ['rev-parse', `${tip}^{tree}`]);
  return merges.find(([, tree, , merged]) => merged === tip || tree === tipTree)?.[0] ?? null;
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

// Claude Code config a card changes would alter the next session, so the user merges it. Only the root
// .claude/temper.md lands.
// Symlinks under .claude are refused too.
const CLAUDE_LOADED = /(^|\/)\.claude\/|(^|\/)\.mcp\.json$/i;
const TEMPER_MD = /^\.claude\/temper\.md$/i;
const UNDER_CLAUDE = /(^|\/)\.claude(\/|$)/i;

const CLAUDE_PATHS = [':(glob,icase)**/.claude', ':(glob,icase)**/.claude/**', ':(glob,icase)**/.mcp.json'];

// Diffed against the remote's commit as fetched into the scratch clone, never the clone's refs, which a card
// can write.
function refuseClaudeLoaded(scratch: string, baseSha: string) {
  const diff = ['-c', 'core.quotePath=false', 'diff', '--raw', '-z', '--no-renames', baseSha, 'HEAD', '--',
    ...CLAUDE_PATHS];
  const { out, cut } = gitHead(scratch, diff, isolatedGitEnv());
  if (cut) {
    const why = 'the card changes too many files under .claude to check: review it and merge it yourself';
    throw new Refusal(why);
  }
  const raw = out.split('\0');
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const newMode = raw[i].split(' ')[1];
    const file = raw[i + 1];
    const link = newMode === '120000';
    if ((CLAUDE_LOADED.test(file) && !(TEMPER_MD.test(file) && !link)) || (link && UNDER_CLAUDE.test(file))) {
      const why = `the card changes ${file}, which Claude Code loads and runs: review it and merge it yourself`;
      throw new Refusal(why);
    }
  }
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

function appendToReview(description: string, added: string[]) {
  const { lines, start, end } = sectionOf(description, 'Review record');
  if (start < 0) {
    return [...(description.trim() ? [description.trimEnd(), ''] : []), '## Review record', '', ...added].join('\n');
  }
  let at = end;
  while (at > start + 1 && lines[at - 1].trim() === '') at -= 1;
  lines.splice(at, 0, ...added);
  return lines.join('\n');
}

async function passGates(land: Land, scratch: string, gates: string, whose: string) {
  const result = await runGates(land, scratch, gates);
  if (result.kind === 'green') return;
  if (result.kind === 'not-run') throw new Refusal(`gates could not run: ${result.reason}`);
  throw await redGateRefusal(land, result.gate, whose);
}

// A gate that fails on main too is not the card's to fix.
async function redGateRefusal(land: Land, gate: RedGate, whose: string) {
  const main = land.main as string;
  const what = gate.hasTimedOut ? `timed out${whose}: ${gate.command}` : `failed${whose}: ${withItsError(gate)}`;
  const failed = redact(`gate ${what}`, withJsonForms(land.secrets()));
  const sayIt = () => land.tell(land.card, looksAtMain(main));
  const stop = stopForMain(await askMain(land, main, [gate.command], sayIt), { main, failed });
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

function remoteSha(land: Land, scratch: string, branch: string) {
  try {
    return scratchGit(scratch, ['rev-parse', '--verify', '-q', `refs/remotes/origin/${branch}^{commit}`]);
  } catch {
    throw new Refusal(`no ${branch} branch on ${land.host.repo}`);
  }
}

// The column that the user moved the card to, or null while it can still land.
async function movedAwayTo({ board, card }: Land): Promise<string | null> {
  const column = await board.columnOf(card.id);
  return column === null || LANDABLE.has(column) ? null : column;
}

// Main's Gates: line, and the card's own when it changes it, on `branch` checked out in the scratch clone. What is
// pushed after is what was gated: a gate runs the card's code, which could commit or switch branches. Gates can run
// for long, so the last thing before a push is to ask where the card is.
async function gate(land: Land, scratch: string, branch: string) {
  const { main, sg } = land;
  const found = gatesOnMain(scratch, main);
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
  // A card that changes the Gates: line lands only if both lines pass on it: the default branch's, which
  // the card can't weaken, and its own, which every later land will run.
  const own = gatesOnCard(scratch);
  if (own === gates) await run(gates, '');
  else {
    if (own === null) throw new Refusal('the card removes the Gates: line from .claude/temper.md');
    land.say(`land: gates — the card changes the Gates: line; running ${main}'s, then the card's`);
    await run(gates, ` (${main}'s Gates: line)`);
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

function rebaseOnto(target: string, scratch: string, sg: Sg) {
  try {
    sg(scratch, ['rebase', '-q', `origin/${target}`]);
  } catch (err) {
    // Anything but a conflict (no git identity, say) is told in git's own words.
    const hasConflict = sg(scratch, ['diff', '--name-only', '--diff-filter=U']) !== '';
    try { sg(scratch, ['rebase', '--abort']); } catch { /* nothing to abort */ }
    if (hasConflict) throw new Refusal(`rebase conflict with ${target}`);
    const lines = String((err as Failure).stderr || (err as Failure).message).split('\n').map((l) => l.trim()).filter(Boolean);
    const why = lines.find((l) => /^(fatal|error):/.test(l)) ?? lines[0];
    throw new Refusal(`rebase onto ${target} failed: ${why}`);
  }
  return sg(scratch, ['rev-parse', 'HEAD']);
}

// The trailer block's lines, all after the body: the card, every session it ran, and (for a squash) the branch tip.
function withCardTrailers(message: string, { card, sessions }: Pick<Land, 'card' | 'sessions'>, extra: string[] = []) {
  return [withTrailers(message, { card: card.ticket, sessions }).trimEnd(), ...extra].join('\n');
}

function squash({ card, target, sessions }: Pick<Land, 'card' | 'target' | 'sessions'>, scratch: string, sg: Sg,
  { branch, tip, rebased, baseSha }: { branch: string; tip: string; rebased: string; baseSha: string }) {
  sg(scratch, ['checkout', '-q', '--detach', `origin/${target}`]);
  sg(scratch, ['merge', '--squash', '-q', branch]);
  const message = withCardTrailers(`${prTitle(card)}\n\n${reviewSummary(card.description)}`, { card, sessions },
    [`${TIP_TRAILER}: ${tip}`]);
  sg(scratch, ['commit', '-q', '--no-verify', '-m', message]);
  const mergeSha = sg(scratch, ['rev-parse', 'HEAD']);
  // On the target as fetched, the squash of a branch rebased onto it has exactly the rebased tip's tree.
  const onBase = isAncestor(sg, scratch, baseSha, rebased);
  if (sg(scratch, ['rev-parse', 'HEAD^']) !== baseSha || sg(scratch, ['rev-parse', branch]) !== rebased || !onBase
    || sg(scratch, ['rev-parse', `${mergeSha}^{tree}`]) !== sg(scratch, ['rev-parse', `${rebased}^{tree}`])) {
    throw new Refusal('land error: tree mismatch');
  }
  return mergeSha;
}

async function pushTicket(land: Land, branch: string): Promise<Pr> {
  const { card, host, main, prs } = land;
  const scratch = makeScratch(land);
  const tip = checkoutBranch(land, scratch, branch);
  await land.tell(card, runsTheGates());
  await gate(land, scratch, branch);
  const tracked = prs.get(card.id);
  // The user may have closed or merged it while the gates ran.
  const state = tracked && host.prState(tracked.number);
  if (state === 'merged' || state === 'closed') throw new PullRequestEnded(state);
  host.push(tip, branch);
  const text = { title: prTitle(card),
    body: withTrailers(reviewSummary(card.description), { card: card.ticket, sessions: land.sessions }) };
  const open = tracked?.branch === branch ? tracked : openPrOf(host, branch);
  if (open === null) return host.openPr({ head: branch, base: main as string, ...text });
  host.describePr(open.number, text);
  host.markReady(open.number);
  return { number: open.number, url: open.url };
}

function openPrOf(host: GitHost, branch: string): Pr | null {
  const found = host.findPr(branch);
  return found?.state === 'OPEN' ? found : null;
}

// The card's squash merge on its project branch: one already there, or a new one pushed as a fast-forward.
async function mergeProjectCard(land: Land, branch: string) {
  const { host, target, sg } = land;
  const scratch = makeScratch(land);
  const tip = checkoutBranch(land, scratch, branch);
  const baseSha = remoteSha(land, scratch, target);
  // A land that pushed but then failed on the board is finished, not merged twice.
  const already = mergedOnTarget(scratch, land, tip);
  if (already) return already;
  const rebased = rebaseOnto(target, scratch, sg);
  refuseClaudeLoaded(scratch, baseSha);
  await gate(land, scratch, branch);
  const mergeSha = squash(land, scratch, sg, { branch, tip, rebased, baseSha });
  sg(scratch, ['branch', '-q', target, mergeSha]);
  // The merge itself is pushed, never what the branch holds by the time the mirror takes it.
  const taken = host.take(scratch, target);
  if (taken !== mergeSha) {
    throw new Refusal(`land error: ${target} in the scratch clone moved to ${taken}, `
      + `not the merge it made (${mergeSha})`);
  }
  host.push(mergeSha, target);
  return mergeSha;
}

// The card's merge already on the target, for a land whose board updates were cut short, or null.
function alreadyMerged(land: Land, branch: string | null) {
  const risky = configRefusal(land.clone, land.host);
  if (risky) throw risky;
  const scratch = makeScratch(land);
  const tip = branch ? checkoutBranch(land, scratch, branch) : null;
  remoteSha(land, scratch, land.target);
  return mergedOnTarget(scratch, land, tip);
}

// What an Initiative's fix is checked against: the project branch with the newest main the fix merged in, merged
// the way git would, so main's own changes (to .claude/, say) aren't counted as the fix's. A conflict leaves its
// files marked in that tree, so a fix resolving one under .claude/ is still checked.
function fixBase(scratch: string, baseSha: string, main: string | null) {
  let mainIn;
  try { mainIn = scratchGit(scratch, ['merge-base', 'HEAD', `refs/remotes/origin/${main}`]); } catch { return baseSha; }
  try {
    scratchGit(scratch, ['merge-base', '--is-ancestor', mainIn, baseSha]);
    return baseSha;
  } catch { /* the fix brings main in */ }
  try {
    return scratchGit(scratch, ['merge-tree', '--write-tree', baseSha, mainIn]).split('\n')[0];
  } catch (err) {
    // Exit 1 is a conflicted merge, which still prints its tree first.
    const tree = String((err as Failure).stdout ?? '').split('\n')[0].trim();
    return (err as Failure).status === 1 && /^[0-9a-f]{40,64}$/.test(tree) ? tree : baseSha;
  }
}

// An Initiative's fix is made on the project branch itself, in the clone: gated, then pushed as a fast-forward.
async function pushInitiativeFix(land: Land) {
  const { clone, host, target, sg } = land;
  try { git(clone, ['rev-parse', '--verify', '-q', `refs/heads/${target}^{commit}`]); } catch {
    throw new Refusal(`no ${target} branch in the clone`);
  }
  const scratch = makeScratch(land);
  const tip = checkoutBranch(land, scratch, target);
  const baseSha = remoteSha(land, scratch, target);
  if (!isAncestor(sg, scratch, baseSha, 'HEAD')) {
    throw new Refusal(`${target} on ${host.repo} has commits the fix lacks`);
  }
  refuseClaudeLoaded(scratch, fixBase(scratch, baseSha, land.main));
  await gate(land, scratch, target);
  host.push(tip, target);
}

async function rollUp(board: Board, card: Card) {
  if (!card.parentId) return;
  const cards = await board.listCards();
  const parent = cards.find((c) => c.id === card.parentId);
  const children = cards.filter((c) => c.parentId === card.parentId);
  const to = epicRollUp(parent, children);
  if (to === COLUMN.testing) {
    await board.moveCard((parent as Card).id, to, `Every child card is Done; the last was ${card.ticket}`);
  } else if (to === COLUMN.done) {
    await board.moveCard((parent as Card).id, to,
      `Every child card is Done; one child, so no whole-flow cycle (the last was ${card.ticket})`);
  }
}

// `isHalfMade`: a git that was killed while it made the worktree left this lock, and maybe no files.
export function worktreeEntry(clone: string, branch: string): { folder: string; isHalfMade: boolean } | null {
  const entries = git(clone, ['worktree', 'list', '--porcelain', '-z']).split('\0\0').map((e) => e.split('\0'));
  const entry = entries.find((e) => e.includes(`branch refs/heads/${branch}`));
  const folder = entry?.find((l) => l.startsWith('worktree '))?.slice('worktree '.length);
  return folder === undefined ? null : { folder, isHalfMade: entry!.includes('locked initializing') };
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

function trustedWorktreeOf(clone: string, branch: string): string | null {
  const folder = worktreeOf(clone, branch);
  return folder !== null && existsSync(folder) && isCardWorktree(clone, folder) ? folder : null;
}

// Force twice (leftovers, Claude Code's lock). For a folder that is gone, git drops its entry.
export function removeWorktree({ clone, host, step }: { clone: string; host: GitHost; step: Step }, branch: string) {
  const risky = distrustedConfig(clone, host.remote) ?? worktreesDirProblem(clone);
  if (risky) return step('clone', `card worktree not removed: ${risky}`);
  const wt = worktreeOf(clone, branch);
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

export function deleteBranch({ clone, host, step }: { clone: string; host: GitHost; step: Step }, branch: string) {
  const risky = distrustedConfig(clone, host.remote);
  if (risky) return step('clone', `card branch not deleted: ${risky}`);
  try { git(clone, ['branch', '-q', '-D', branch]); } catch (err) {
    step('clone', `card branch not deleted: ${firstLine(err)}`);
  }
}

// The clone fetches what the land pushed, from the host's mirror, so the next card starts from it, and
// fast-forwards its main.
function refreshClone({ clone, host, main, step }: Pick<Land, 'clone' | 'host' | 'main' | 'step'>) {
  const risky = distrustedConfig(clone, host.remote);
  if (risky) return step('clone', `not fetched: ${risky}`);
  try {
    host.fetch();
    host.fetchInto(clone);
  } catch (err) { return step('clone', `not fetched: ${firstLine(err)}`); }
  const why = cloneProblem(clone, main as string);
  if (why) return step('clone', `not fast-forwarded: it ${why}`);
  try {
    git(clone, ['merge', '-q', '--ff-only', `origin/${main}`]);
  } catch (err) {
    step('clone', `not fast-forwarded: ${firstLine(err)}`);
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
async function recordPr(board: Board, card: Card, url: string, version: string | null) {
  const description = withPrLine(card.description, url);
  if (description === card.description) return;
  await board.updateCard(card.id, { description });
  await board.comment(card.id, `PR: ${url}\nOpened by temper ${versionText(version)}`);
}

// The board side of a land. The label comes off last, so a Kaneo failure anywhere here leaves the card
// labelled: the next cycle comes back through it and finishes.
async function finishTicket(land: Land, branch: string, pr: Pr): Promise<LandResult> {
  const { card, board, host, prs, projectId, version, step } = land;
  await recordPr(board, card, pr.url, version);
  prs.track({
    cardId: card.id, projectId, repo: host.repo, number: pr.number, url: pr.url, branch, kind: 'ticket',
  });
  await land.tell(card, waitsForChecks(pr.url));
  await board.unlabel(card.id, LABEL.readyToLand);
  step('pushed', `${branch}, PR ${pr.url}`);
  return { ok: true, pr };
}

// The card branch goes last of all: while it is there, a cut-short land finds its merge and finishes.
async function finishProject(land: Land, branch: string | null, mergeSha: string): Promise<LandResult> {
  const { card, board, target, step } = land;
  if (branch) removeWorktree(land, branch);
  refreshClone(land);
  const short = mergeSha.slice(0, 7);
  const merged = `- Merged as ${short} on ${target}`;
  if (!card.description.includes(merged)) {
    const description = appendToReview(card.description, [merged, `- The change: \`git show ${short}\``]);
    await board.updateCard(card.id, { description });
  }
  if (card.column !== COLUMN.done) await board.moveCard(card.id, COLUMN.done, `Merged as ${short} on ${target}`);
  await rollUp(board, card);
  await board.unlabel(card.id, LABEL.readyToLand);
  if (branch) deleteBranch(land, branch);
  step('merged', `${short} on ${target}`);
  return { ok: true, merged: mergeSha };
}

async function finishInitiativeFix({ card, board, prs, target, step }: Land): Promise<LandResult> {
  if (prs.get(card.id)) prs.update(card.id, { phase: 'ci', noneSeen: 0 });
  await board.unlabel(card.id, LABEL.readyToLand);
  step('pushed', target);
  return { ok: true };
}

// What a refusal quotes, from GitHub or a gate, can hold a secret.
async function leaveToUser(
  land: Land, refusal: Refusal, branch: string | null, whyNotSent: string | null,
): Promise<LandResult> {
  const { board, card, secrets, step } = land;
  const reason = redact(refusal.message, withJsonForms(secrets()));
  const happened = notGivenToTeam(withDetails('temper could not land the card', [reason]), whyNotSent);
  const whatToDo = land.isHeld(card) ? refusal.whatToDo : refusal.whatToDoAlone;
  await land.block(card, branch === null ? notStarted(happened) : whatToDo(happened, branch));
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
function landFailure(err: unknown, kind: string | null, worktree: string | null):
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
  if (kind === 'ticket') {
    const keepThem = (happened: string, branch: string) => othersPushed(happened, branch, worktree);
    const keepThemAlone = (happened: string, branch: string) => othersPushedAndLeftToUser(happened, branch, worktree);
    const reason = 'the branch on GitHub has commits that temper does not have';
    return { refusal: new Refusal(reason, keepThem, null, keepThemAlone) };
  }
  return { refusal: new Refusal(`land error: ${firstLine(err)}`) };
}

// `target` is the host's default branch for a ticket, or the project branch for a project card or an Initiative's
// fix.
export async function landCard({
  card: given, board, clone, host, target, projectId, prs, sessions = [], version, home = os.homedir(),
  events = () => {}, secrets, tell, block, isHeld, sendToTeam,
  gatesCommand = GATES_COMMAND, env = process.env, signal, gateTimeoutMs, killGraceMs = KILL_GRACE_MS,
}: CardSpeaker & {
  card: Card; board: Board; clone: string; host: GitHost; target: string; projectId: string; prs: PrStore;
  sessions?: string[]; version: string | null; home?: string; events?: (line: string) => void;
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
    card, tell, block, isHeld, board, clone, host, main: null, target, sessions, projectId, prs, version, secrets, env,
    signal, gatesCommand, gateTimeoutMs, killGraceMs,
    landDir: statePaths(home).land,
    scratches: [],
    // The identity is read only once the clone's config has been checked.
    sg: (dir: string, args: string[]) => scratchGit(dir, args, (identity ??= userIdentity(clone))),
    step: (name: string, what: string) => events(`${card.ticket} land: ${name} — ${what}`),
    say: (line: string) => events(`${card.ticket} ${line}`),
  };
  const { step } = land;
  // The default branch comes from gh, so it is asked for only once the card is to be landed.
  const kindOf = () => {
    land.main = host.defaultBranch();
    return card.type === 'initiative' ? 'initiative' : target === land.main ? 'ticket' : 'project';
  };
  const cleanUp = () => { for (const s of land.scratches.splice(0)) rmSync(s, { recursive: true, force: true }); };

  if (!LANDABLE.has(card.column)) {
    // A Done project card still labelled is a land whose board updates were cut short: finish it.
    if (card.column === COLUMN.done && card.type !== 'initiative') {
      let kind;
      try { kind = kindOf(); } catch (err) {
        // Left labelled: the next land asks again.
        step('stopped', `no default branch: ${firstLine(err)}`);
        return { ok: false, reason: `land error: ${firstLine(err)}`, skip: true };
      }
      let branch: string | null = null;
      let mergeSha: string | null = null;
      if (kind === 'project') {
        try {
          branch = findBranch(clone, card.ticket);
          mergeSha = alreadyMerged(land, branch);
        } catch { /* several branches, or no merge to finish */ } finally { cleanUp(); }
      }
      if (mergeSha) return finishProject(land, branch, mergeSha);
    }
    return leaveWhereMoved(land, card.column);
  }

  let branch: string | null = null;
  let worktree: string | null = null;
  let outcome: Pr | string | null = null;
  let refusal: Refusal | null | undefined = null;
  let waiting: Waiting | null | undefined = null;
  let aborted = false;
  let movedTo: string | null = null;
  let kind: 'initiative' | 'ticket' | 'project' | null = null;
  try {
    kind = kindOf();
    const risky = configRefusal(clone, host);
    if (risky) throw risky;
    const wtProblem = worktreesDirProblem(clone);
    if (wtProblem) throw new Refusal(`clone ${wtProblem}`);
    if (kind === 'initiative') {
      await pushInitiativeFix(land);
    } else {
      branch = findBranch(clone, card.ticket);
      if (!branch) throw new Refusal(`no branch for ${card.ticket}`);
      worktree = trustedWorktreeOf(clone, branch);
      outcome = kind === 'ticket' ? await pushTicket(land, branch) : await mergeProjectCard(land, branch);
    }
  } catch (err) {
    if (err instanceof Aborted) aborted = true;
    else if (err instanceof MovedAway) movedTo = err.column;
    else if (err instanceof Refusal) refusal = err;
    else {
      // Unless the merge did reach the project branch after all.
      if (kind === 'project' && branch) {
        try { outcome = alreadyMerged(land, branch); } catch { outcome = null; }
      }
      if (!outcome) ({ refusal, waiting } = landFailure(err, kind, worktree));
    }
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
  if (kind === 'ticket') return finishTicket(land, branch as string, outcome as Pr);
  if (kind === 'project') return finishProject(land, branch, outcome as string);
  return finishInitiativeFix(land);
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
