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
import { branchReports } from './branch-reports.ts';
import { continueStory, savedStory, tryToUnlabel, writeStopped } from './card-ticket.ts';
import type { CardNames, CardWorktree, StoppedCard } from './card-types.ts';
import { branchesOfCard, openWorktree, type BranchOfCard } from './card-worktree.ts';
import { saveWorkLeft } from './closing.ts';
import { attachLogOfCutOffRole } from './cut-off-card.ts';
import { designPath, planPath, scratchDir } from './core/card-files.ts';
import { criteriaOf } from './core/criteria.ts';
import { commitAtStop, eventsToGoOnFrom, newCardToMake, withStop } from './core/decisions/restored-place.ts';
import { leftToUser, stopped, withDetails } from './core/decisions/stops.ts';
import { walkTheChain, type BranchReports, type Elsewhere, type Walk } from './core/decisions/walk-the-chain.ts';
import { asksForAnswer } from './core/decisions/ways-on.ts';
import { optionsIn, type NeedsYou } from './core/ticket/needs-you.ts';
import { promisesNeedsYou, stoppedLines, type Now } from './core/ticket/progress.ts';
import { readProgress, type RecordedPlace } from './core/ticket/read-progress.ts';
import { temperStopped } from './core/ticket/story-changes.ts';
import { failureForTheWatcher } from './failures.ts';
import { redactedComments } from './pull-request-replies.ts';
import { readRepoSettings } from './repo-settings.ts';
import { sessionFiles } from './session-files.ts';
import { reasonOf, redactedAll } from './session-result.ts';
import { progressChangedAt, progressOnCard } from './ticket-writer.ts';

export type Restored =
  // `wasAt`: as it stood on the card. `notSaved`: why the files that a role left could not be committed. `unsaved`: what
  // Kaneo refused for good of the card's comments.
  { stopped: StoppedCard; wasAt: Now; notSaved: string | null; unsaved: string | null } | { cannot: NeedsYou };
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
type Left = { teamsTip: string | null; notSaved: string | null };
type PullRequest = { number: number; isOpen: boolean };

const CANNOT_GO_ON = 'temper could not go on with the card';
const NOTHING: Now = { kind: 'temper' };

// What temper knew of a card before it ended, from the card and its branch. Null when the team has nothing to go on
// from.
export async function restoreCard(o: CycleOptions, ctx: Ctx, card: Card): Promise<Restored | null> {
  const branches = branchesToLookAt(o, ctx, card);
  if (branches.length === 0) return null;
  // Before temper writes on the card, as PROGRESS is then newer than any NEEDS YOU.
  const asLeft = await ctx.board.comments(card);
  const isUntold = isStopUntold(o, placeOf(o, card, asLeft), asLeft);
  const isUpToDate = await endLastBuild(o, ctx, card);
  const comments = await ctx.board.comments(card);
  const lines = (isUpToDate ? null : progressInStory(o, card)) ?? progressOnCard(comments, botId(o));
  const place = placeIn(lines, card);
  const branch = branchOfTeam(branches, place);
  if (branch === null) return null;
  const { names, isInClone, isOnGithub, isUnused } = branch;
  const pullRequest = pullRequestOf({ o, ctx, card }, names.branch);
  if (pullRequest?.isOpen === false) return null;
  const found = {
    names,
    place: place ?? (isUnused ? { ...names, events: [], now: NOTHING } : null),
    progress: place === null ? null : lines,
    comments,
    isUntold,
    isInClone,
    wasOnGithub: isOnGithub || pullRequest !== null,
  };
  const on = { o, ctx, card };
  const left = orCannot(o, names, () => saveWhatIsLeft(on, found));
  if ('cannot' in left) return left;
  const unsaved = await sayItStopped(on, found, left);
  return orCannot(o, names, () => restore(on, found, { ...left, unsaved }, pullRequest));
}

function orCannot<T>(o: CycleOptions, { branch }: CardNames, work: () => T): T | { cannot: NeedsYou } {
  try {
    return work();
  } catch (err) {
    if (failureForTheWatcher(err) !== null) throw err;
    return { cannot: stopped(withDetails(CANNOT_GO_ON, [reasonOf(err, o)]), branch) };
  }
}

function saveWhatIsLeft({ o, ctx }: OnCard, { names, place, isInClone }: Found): Left | { cannot: NeedsYou } {
  // Of a card that has stopped, the card has the tip, and what is in its worktree now is the user's.
  if (!isInClone || (place !== null && !isAtWork(place.now))) return { teamsTip: null, notSaved: null };
  const worktree = opened(ctx, names);
  if ('cannot' in worktree) return worktree;
  const notSaved = place?.now.kind === 'role' ? saveWorkOf(o, place.now, names, worktree) : null;
  return { teamsTip: worktree.tip(), notSaved };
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

function opened(ctx: Ctx, names: CardNames): CardWorktree | { cannot: NeedsYou } {
  const worktree = openWorktree(ctx, names);
  return 'cannot' in worktree ? { cannot: stopped(`${CANNOT_GO_ON}. ${worktree.cannot}`, names.branch) } : worktree;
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

function branchOfTeam(branches: readonly BranchOfCard[], place: RecordedPlace | null): BranchOfCard | null {
  if (place !== null) return branches.find(({ names }) => names.branch === place.branch) ?? null;
  const withReports = branches.find(({ names, has }) => has(`${scratchDir(names.slug)}handoffs/`));
  return withReports ?? branches.find(({ isUnused }) => isUnused) ?? null;
}

// temper's record of an open one is enough: upkeep looks after it.
function pullRequestOf({ o, ctx, card }: OnCard, branch: string): PullRequest | null {
  const record = prStore(o.paths.prs).get(card.id);
  if (record?.branch === branch) return { number: record.number, isOpen: true };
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
  await block(o, ctx, card, needs);
  card.column = COLUMN.blocked;
}

function restore(
  on: OnCard,
  found: Found,
  { teamsTip, notSaved, unsaved }: Left & { unsaved: string | null },
  pullRequest: PullRequest | null,
): Restored {
  const { o, ctx, card } = on;
  const { names, place } = found;
  const { branch } = names;
  const criteria = criteriaOf(card.description);
  if ('refused' in criteria) {
    return { cannot: stopped(withDetails('temper cannot read what to build', [criteria.refused]), branch) };
  }
  const worktree = opened(ctx, names);
  if ('cannot' in worktree) return worktree;
  const wasAt = place?.now ?? NOTHING;
  // What it refuses is told when the card goes on: here the branch counts as it is in the clone.
  worktree.takeFromGithub();
  const reports = branchReports(worktree, names.slug);
  const walk = walkTheChain(place === null ? null : withStop(place), reports, elsewhere(on, found, pullRequest));
  if ('refused' in walk) return { cannot: leftToUser(`${CANNOT_GO_ON}: ${walk.refused}.`, branch) };
  const settings = readRepoSettings(ctx.host, ctx.main);
  if ('refused' in settings) {
    return { cannot: stopped(withDetails('The repo is not ready for temper', [settings.refused]), branch) };
  }
  const { gates, install: installCommand } = settings;
  putPlanningBack(worktree, names, walk);
  const { ticket, slug } = names;
  const onTeam = { ticket, slug, base: ctx.main, criteria, gates, designFiles: walk.designFiles };
  const waits = waitsFor(o, place, found.comments);
  const wayOn = found.isUntold ? 'ready' : waits.wayOn;
  const kept = { ...waits, wayOn, ...atItsPlace(o, walk, wasAt, { teamsTip, reports }) };
  const { projectId } = ctx;
  const { wasOnGithub } = found;
  const files = sessionFiles(o, ctx.board, card);
  const known = { projectId, onTeam, names, worktree, isInstalled: false, installCommand, wasOnGithub, files };
  return { stopped: { ...known, ...kept }, wasAt, notSaved, unsaved };
}

function saveWorkOf(
  o: CycleOptions,
  { worker, soFar }: Extract<Now, { kind: 'role' }>,
  { slug }: CardNames,
  worktree: CardWorktree,
): string | null {
  return saveWorkLeft(o, { step: worker, failedTries: soFar.refusedTries }, slug, worktree);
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

function elsewhere({ o, ctx }: OnCard, { place, comments }: Found, pullRequest: PullRequest | null): Elsewhere {
  const answers = new Map(answersIn(comments, botId(o), new Map()).map(({ id, text }) => [id, text]));
  const hasPrComments = place?.events.some(({ kind }) => kind === 'commented') ?? false;
  if (!hasPrComments || pullRequest === null) return { answers, prComments: new Map() };
  const said = redactedComments(ctx.host.conversation.comments(pullRequest.number), o);
  return { answers, prComments: new Map(said.map((comment) => [comment.id, comment])) };
}

// A role that goes on may have its draft on disk, which only an unclear place takes from it.
function putPlanningBack(worktree: CardWorktree, { slug }: CardNames, { designText, planText, unclear }: Walk): void {
  for (const [file, text] of [
    [designPath(slug), designText],
    [planPath(slug), planText],
  ] as const) {
    if (text !== null && (unclear !== null || worktree.readOnDisk(file) === null)) worktree.putBack(file, text);
  }
}

// Which answers of the user are new to the card.
export function waitsFor(
  o: CycleOptions,
  place: RecordedPlace | null,
  comments: readonly Comment[],
): Pick<StoppedCard, 'wayOn' | 'answersBefore'> {
  if (place !== null) {
    const older = place.now.kind === 'stopped' ? place.now.answersBefore : null;
    if (older === null) return { wayOn: 'ready', answersBefore: null };
    const known = [...answersNow(comments, botId(o))].filter(([id]) => older.includes(id));
    return { wayOn: 'answer', answersBefore: new Map(known) };
  }
  const needsYou = standingNeedsYou(comments, botId(o));
  if (needsYou === null || !asksForAnswer(optionsIn(needsYou))) return { wayOn: 'ready', answersBefore: null };
  return { wayOn: 'answer', answersBefore: answersBeforeNeedsYou(comments, botId(o)) };
}

// For a card with no branch any more. Null when no step of the team was done on it, or its pull request has ended.
export function lostBranch(o: CycleOptions, ctx: Ctx, card: Card, comments: readonly Comment[]): NeedsYou | null {
  const place = placeOf(o, card, comments);
  if (place === null || !place.events.some((event) => 'name' in event)) return null;
  if (pullRequestOf({ o, ctx, card }, place.branch)?.isOpen === false) return null;
  return leftToUser(`The branch ${place.branch} is gone, and the team's work with it.`, place.branch);
}

const botId = ({ keys }: CycleOptions): string => keys.botUser()!.id;
