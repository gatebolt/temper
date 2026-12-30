import type { Card, Comment } from '../board.ts';
import { removeCardComposeProject } from '../docker-cleanup.ts';
import { prStore } from '../prs.ts';
import { isTicketBranch } from '../safe-git.ts';
import {
  answersBeforeNeedsYou,
  answersIn,
  answersNow,
  needsYouStandsSince,
  standingNeedsYou,
} from '../watch/answers.ts';
import { block } from '../watch/block.ts';
import type { Ctx, CycleOptions, Memo } from '../watch/types.ts';
import { COLUMN, ROLE_LABEL } from '../workflow.ts';
import { continueStory, savedStory, writeStopped } from './card-ticket.ts';
import type { CardNames, CardWorktree, Restored, StoppedCard } from './card-types.ts';
import { branchesOfCard, type BranchOfCard } from './card-worktree.ts';
import { saveWorkLeft } from './closing.ts';
import { attachLogOfCutOffRole } from './cut-off-card.ts';
import { scratchDir } from './core/card-files.ts';
import type { BranchReports } from './core/decisions/branch-texts.ts';
import { eventsAtStart } from './core/decisions/built-as.ts';
import { commitAtStop, eventsToGoOnFrom, newCardToMake, withStop } from './core/decisions/restored-place.ts';
import { leftToUser, notStarted } from './core/decisions/stops.ts';
import { clashProblem, typeProblem } from './core/decisions/type-stops.ts';
import { walkTheChain, walkWithoutProgress, type Elsewhere, type Walk } from './core/decisions/walk-the-chain.ts';
import { CANNOT_TELL } from './core/ticket/built-so-far.ts';
import { wayOnIn, type NeedsYou } from './core/ticket/needs-you.ts';
import { promisesNeedsYou, stoppedLines, type Now } from './core/ticket/progress.ts';
import { readProgress, type RecordedPlace } from './core/ticket/read-progress.ts';
import { temperStopped } from './core/ticket/story-changes.ts';
import type { PrComment } from './core/types.ts';
import { failureForTheWatcher } from './failures.ts';
import { wasMovedOn } from './moved-on.ts';
import { opened, orCannot, provenBranch, type Cannot } from './proven-branch.ts';
import { redactedComments } from './pull-request-replies.ts';
import { tryToUnlabel } from './role-labels.ts';
import { sessionFiles } from './session-files.ts';
import { redactedAll } from './session-result.ts';
import { progressChangedAt, progressOnCard } from './ticket-writer.ts';
import { logWalk, whereItGoesOn } from './walk-in-log.ts';

type OnCard = { o: CycleOptions; ctx: Ctx; card: Card };
type Found = {
  names: CardNames;
  place: RecordedPlace | null;
  // The lines that `place` was read from. Null when there are none.
  progress: string[] | null;
  comments: readonly Comment[];
  isUntold: boolean;
  isInClone: boolean;
  wasOnGithub: boolean;
};
// What the last temper left in the clone. `teamsTip`: before anything is taken from GitHub.
type Left = { teamsTip: string | null; whyFilesNotCommitted: string | null };
type PullRequest = { number: number; isOpen: boolean };

const NOTHING: Now = { kind: 'temper' };

// What temper knew of a card before it ended, from the card and its branch. Null when the team has nothing to go on
// from.
export async function restoreCard(o: CycleOptions, ctx: Ctx, card: Card): Promise<Restored | null> {
  const branches = branchesToLookAt(o, ctx, card);
  if (branches.length === 0) return null;
  // Before temper writes on the card, as PROGRESS is then newer than any NEEDS YOU.
  const asLeft = await ctx.board.comments(card);
  const isUntold = await isStopStillUntold(o, ctx, card, asLeft);
  const isUpToDate = await endLastBuild(o, ctx, card);
  const comments = await ctx.board.comments(card);
  const lines = (isUpToDate ? null : progressInStory(o, card)) ?? progressOnCard(comments, botId(o));
  const place = placeIn(lines, card);
  const branch = branchOfTeam(branches, place);
  if (branch === null) return null;
  const { names, isInClone, isOnGithub } = branch;
  const pullRequest = pullRequestOf({ o, ctx, card }, names.branch);
  if (pullRequest?.isOpen === false) return null;
  const problem = problemWithoutPlace(place, card, branch);
  if (problem !== null) return { cannot: problem };
  const found = {
    names,
    place: place ?? placeAtStart(card, branch),
    progress: place === null ? null : lines,
    comments,
    isUntold,
    isInClone,
    wasOnGithub: isOnGithub || pullRequest !== null,
  };
  const on = { o, ctx, card };
  const left = orCannot(o, names, () => saveWhatIsLeft(on, found));
  if ('cannot' in left) return left;
  const refusedByKaneo = await sayItStopped(on, found, left);
  return orCannot(o, names, () => restore(on, found, { ...left, refusedByKaneo }, pullRequest));
}

// PROGRESS says what the card was started as. Without it, only the labels do.
function problemWithoutPlace(place: RecordedPlace | null, card: Card, { isUnused }: BranchOfCard): NeedsYou | null {
  if (place !== null) return null;
  // Work on the branch shows that the labels went together when the card started.
  return typeProblem(card) ?? (isUnused ? clashProblem(card) : null);
}

// Null when the branch has work, as nothing says then where the card is.
function placeAtStart(card: Card, { names, isUnused }: BranchOfCard): RecordedPlace | null {
  return isUnused ? { ...names, events: eventsAtStart(card), now: NOTHING } : null;
}

function saveWhatIsLeft({ o, ctx }: OnCard, { names, place, isInClone }: Found): Left | Cannot {
  // Of a card that has stopped, the card has the tip, and what is in its worktree now is the user's.
  if (!isInClone || (place !== null && !isAtWork(place.now))) return { teamsTip: null, whyFilesNotCommitted: null };
  const worktree = opened(ctx, names);
  if ('cannot' in worktree) return worktree;
  const whyFilesNotCommitted = place?.now.kind === 'role' ? saveWorkOf(o, place.now, names, worktree) : null;
  return { teamsTip: worktree.tip(), whyFilesNotCommitted };
}

const isAtWork = ({ kind }: Now): boolean => kind === 'role' || kind === 'temper';

// From here on the user's work comes into the branch and the worktree. A later restore must not take it for the team's.
// Gives what Kaneo refused for good, or null.
async function sayItStopped(
  { o, ctx, card }: OnCard,
  { place, progress }: Found,
  { teamsTip }: Left,
): Promise<string | null> {
  if (progress === null || place === null || !isAtWork(place.now)) return null;
  const { now } = place;
  const soFar = now.kind === 'role' ? now.soFar : null;
  // Before PROGRESS says `stopped`, as nothing names the role any more after it.
  const ofLog = now.kind === 'role' ? await attachLogOfCutOffRole(o, ctx, card, now) : {};
  const stops = temperStopped('and the card waits for you');
  const changes = { ...stops, ...ofLog, progress: stoppedLines(progress, soFar, teamsTip) };
  const refused = await writeStopped(o, ctx.board, card, changes);
  return refused === null ? null : `temper could not write everything on the card: ${refused}`;
}

// None when the repo cannot be read: the claim says what is wrong with it.
function branchesToLookAt(o: CycleOptions, ctx: Ctx, card: Card): BranchOfCard[] {
  try {
    return branchesOfCard(ctx, card.ticket).filter((branch) => mayBeOfTeam(o, card, branch));
  } catch (err) {
    if (failureForTheWatcher(err) !== null) throw err;
    return [];
  }
}

// By git alone, as this is asked at every poll about a card that has somebody else's branch.
function mayBeOfTeam(o: CycleOptions, { ticket }: Card, { names, isUnused, has }: BranchOfCard): boolean {
  return isUnused || has(scratchDir(names.slug)) || savedStory(o, ticket) !== null;
}

// A watcher that was killed left the ticket saying that someone is at work. Gives whether the ticket is up to date.
export async function endLastBuild(o: CycleOptions, ctx: Ctx, card: Card): Promise<boolean> {
  removeCardComposeProject(card.ticket, o.env);
  for (const label of card.labels) if (label.startsWith(ROLE_LABEL)) await tryToUnlabel(o, ctx.board, card, label);
  return continueStory(o, ctx.board, card, temperStopped('and the card waits for you'));
}

// Null too when it is that of another card, or cannot be read.
export function placeOf(o: CycleOptions, card: Card, comments: readonly Comment[]): RecordedPlace | null {
  return placeIn(progressOnCard(comments, botId(o)), card);
}

// Newer than PROGRESS when Kaneo refused that for good.
function progressInStory(o: CycleOptions, { ticket }: Card): string[] | null {
  const progress = savedStory(o, ticket)?.progress ?? [];
  return progress.length === 0 ? null : progress;
}

export function placeInStory(o: CycleOptions, card: Card): RecordedPlace | null {
  return placeIn(progressInStory(o, card), card);
}

function placeIn(lines: string[] | null, { ticket }: Card): RecordedPlace | null {
  if (lines === null) return null;
  const place = readProgress(lines);
  if ('refused' in place || place.ticket !== ticket || !isTicketBranch(place.branch, ticket)) return null;
  return place;
}

// A stop writes PROGRESS first and its NEEDS YOU last.
export function isToldOfStop(o: CycleOptions, comments: readonly Comment[]): boolean {
  const saidAt = needsYouStandsSince(comments, botId(o));
  const changedAt = progressChangedAt(comments, botId(o));
  return saidAt !== null && changedAt !== null && saidAt > changedAt;
}

// temper ended between the move to Blocked and its NEEDS YOU, or before it knew that the card was moved there.
export function isStopUntold(o: CycleOptions, place: RecordedPlace | null, comments: readonly Comment[]): boolean {
  if (place === null || place.now.kind === 'done' || isToldOfStop(o, comments)) return false;
  return isAtWork(place.now) || promisesNeedsYou(progressOnCard(comments, botId(o)) ?? []);
}

async function isStopStillUntold(
  o: CycleOptions,
  ctx: Ctx,
  card: Card,
  comments: readonly Comment[],
): Promise<boolean> {
  const place = placeOf(o, card, comments);
  if (!isStopUntold(o, place, comments)) return false;
  return place?.now.kind !== 'stopped' || !(await wasMovedOn(o, ctx, card, comments));
}

function branchOfTeam(branches: readonly BranchOfCard[], place: RecordedPlace | null): BranchOfCard | null {
  if (place !== null) return branches.find(({ names }) => names.branch === place.branch) ?? null;
  const withReports = branches.find(({ names, has }) => has(`${scratchDir(names.slug)}handoffs/`));
  return withReports ?? branches.find(({ isUnused }) => isUnused) ?? null;
}

// temper's record of an open one is enough: upkeep looks after it.
export function pullRequestOf({ o, ctx, card }: OnCard, branch: string): PullRequest | null {
  const record = prStore(o.paths.prs).get(card.id);
  if (record?.branch === branch) return { number: record.number, isOpen: true };
  return pullRequestOnGithub(ctx, branch);
}

function pullRequestOnGithub(ctx: Ctx, branch: string): PullRequest | null {
  const found = ctx.host.findPr(branch);
  return found === null ? null : { number: found.number, isOpen: found.state === 'OPEN' };
}

export async function holdOrBlock(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, restored: Restored): Promise<void> {
  if ('stopped' in restored) m.stoppedCards.set(card.id, restored.stopped);
  else await blockWhereItIs(o, ctx, card, restored.cannot);
}

// The user may have moved it since the board was read.
async function blockWhereItIs(o: CycleOptions, ctx: Ctx, card: Card, needs: NeedsYou): Promise<void> {
  if ((await ctx.board.columnOf(card.id)) !== card.column) return;
  await block(o, ctx, card, { ...needs, built: CANNOT_TELL });
  card.column = COLUMN.blocked;
}

function restore(
  on: OnCard,
  found: Found,
  { teamsTip, whyFilesNotCommitted, refusedByKaneo }: Left & { refusedByKaneo: string | null },
  pullRequest: PullRequest | null,
): Restored {
  const { o, ctx, card } = on;
  const { names, place, comments } = found;
  const wasAt = place?.now ?? NOTHING;
  const recorded = place === null ? null : withStop(place);
  const said = elsewhere(o, comments, saidOnPullRequest(ctx, place, pullRequest));
  const walkBy = (reports: BranchReports) =>
    recorded === null ? walkWithoutProgress(reports, eventsAtStart(card)) : walkTheChain(recorded, reports, said);
  const proven = provenBranch({ ctx, card, names }, { walkBy, takesFromGithub: true });
  if ('cannot' in proven) return proven;
  const { onTeam, worktree, walk, reports, installCommand } = proven;
  const waits = waitsFor(o, place, comments);
  const wayOn = found.isUntold ? 'ready' : waits.wayOn;
  const kept = { ...waits, wayOn, ...atItsPlace(o, walk, wasAt, { teamsTip, reports }) };
  logWalk(o, card.ticket, walk.checked, whereItGoesOn(kept.progress));
  const { projectId } = ctx;
  const { wasOnGithub } = found;
  const files = sessionFiles(o, ctx.board, card);
  const known = { projectId, onTeam, names, worktree, isInstalled: false, installCommand, wasOnGithub, files };
  return { stopped: { ...known, ...kept }, wasAt, whyFilesNotCommitted, refusedByKaneo };
}

function saveWorkOf(
  o: CycleOptions,
  { worker, soFar }: Extract<Now, { kind: 'role' }>,
  { slug }: CardNames,
  worktree: CardWorktree,
): string | null {
  return saveWorkLeft(o, { step: worker, failedTries: soFar.failedTries }, slug, worktree);
}

function atItsPlace(
  o: CycleOptions,
  walk: Walk,
  wasAt: Now,
  { teamsTip, reports }: { teamsTip: string | null; reports: BranchReports },
): Pick<StoppedCard, 'progress' | 'tipAtStop' | 'newCard' | 'checked'> {
  const events = eventsToGoOnFrom(walk, wasAt);
  const wanted = newCardToMake(events, wasAt);
  const recorded = 'tip' in wasAt ? wasAt.tip : null;
  return {
    progress: { plan: walk.progress.plan, events },
    tipAtStop: { commit: commitAtStop({ recorded, noted: teamsTip }, walk, reports) },
    newCard: wanted === null ? null : redactedAll(wanted, o),
    checked: walk.checked,
  };
}

// GitHub is asked only when PROGRESS names comments there.
export function saidOnPullRequest(
  { host }: Ctx,
  place: RecordedPlace | null,
  pullRequest: PullRequest | null,
): PrComment[] {
  const hasPrComments = place?.events.some(({ kind }) => kind === 'commented') ?? false;
  return hasPrComments && pullRequest !== null ? host.conversation.comments(pullRequest.number) : [];
}

export function elsewhere(o: CycleOptions, onCard: readonly Comment[], onPullRequest: readonly PrComment[]): Elsewhere {
  const answers = answersIn(onCard, botId(o), new Map()).map(({ id, text }) => [id, text] as const);
  const said = redactedComments(onPullRequest, o).map((comment) => [comment.id, comment] as const);
  return { answers: new Map(answers), prComments: new Map(said) };
}

// What brings the card on, and which of the user's answers were there before temper asked.
export function waitsFor(
  o: CycleOptions,
  place: RecordedPlace | null,
  comments: readonly Comment[],
): Pick<StoppedCard, 'wayOn' | 'answersBefore'> {
  const wayOn = standingWayOn(o, comments);
  if (place !== null) {
    const older = place.now.kind === 'stopped' ? place.now.answersBefore : null;
    if (older === null) return { wayOn: wayOn === 'sub-ticket' ? wayOn : 'ready', answersBefore: null };
    const known = [...answersNow(comments, botId(o))].filter(([id]) => older.includes(id));
    return { wayOn: 'answer', answersBefore: new Map(known) };
  }
  if (wayOn !== 'answer') return { wayOn: 'ready', answersBefore: null };
  return { wayOn, answersBefore: answersBeforeNeedsYou(comments, botId(o)) };
}

export function standingWayOn(o: CycleOptions, comments: readonly Comment[]): ReturnType<typeof wayOnIn> {
  const needsYou = standingNeedsYou(comments, botId(o));
  return needsYou === null ? 'other' : wayOnIn(needsYou);
}

// For a card with no branch any more. Null when no step of the team was done on it, or its pull request has ended.
export function lostBranch(o: CycleOptions, ctx: Ctx, card: Card, comments: readonly Comment[]): NeedsYou | null {
  const place = placeOf(o, card, comments);
  if (place === null || !hasStepDone(place)) return null;
  if (pullRequestOf({ o, ctx, card }, place.branch)?.isOpen === false) return null;
  return workIsGone(place);
}

// For a card that says where it stopped, when it can't be restored. Null when it doesn't say so, or when its pull request
// has ended.
export function whyNothingIsLeft(o: CycleOptions, ctx: Ctx, card: Card, comments: readonly Comment[]): NeedsYou | null {
  const place = placeOf(o, card, comments);
  if (place === null) return null;
  const { branch } = place;
  const found = orCannot(o, { branch }, () => {
    // GitHub deletes the branch at a merge, and temper's record can still say that the pull request is open.
    if (pullRequestOnGithub(ctx, branch)?.isOpen === false) return null;
    const isThere = branchesOfCard(ctx, card.ticket).some(({ names }) => names.branch === branch);
    return { cannot: isThere ? noWorkOfTeam(branch) : workIsGone(place) };
  });
  return found?.cannot ?? null;
}

export function noWorkOfTeam(branch: string): NeedsYou {
  return leftToUser('temper has no work of the team to go on from.', branch);
}

function workIsGone(place: RecordedPlace): NeedsYou {
  const { branch } = place;
  if (hasStepDone(place)) return leftToUser(`The branch ${branch} is gone, and the team's work with it.`, branch);
  return notStarted(`temper stopped before the team's first step was done, and the branch ${branch} is gone.`);
}

const hasStepDone = ({ events }: RecordedPlace): boolean => events.some((event) => 'name' in event);

export const botId = ({ keys }: CycleOptions): string => keys.botUser()!.id;
