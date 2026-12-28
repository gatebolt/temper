import type { Card } from '../board.ts';
import { removeCardComposeProject } from '../docker-cleanup.ts';
import { prStore } from '../prs.ts';
import type { CardBuild, Ctx, CycleOptions, Memo } from '../watch/types.ts';
import { backup, comparison } from './backup.ts';
import { advance } from './build-phases.ts';
import type { Advance, Build, Ending, Phase, PhaseOf } from './build.ts';
import { cardTicket, savedStory } from './card-ticket.ts';
import type { CardNames, StoppedCard } from './card-types.ts';
import {
  isInDone,
  isWhereTemperPutIt,
  keepEverybodysCommits,
  movedTo,
  needsWhenCutOff,
  pushCommits,
  whatIsNotOnGithub,
} from './closing.ts';
import { notStarted, stopped, withDetails } from './core/decisions/stops.ts';
import { atLineStart } from './core/parties.ts';
import type { NeedsYou } from './core/ticket/needs-you.ts';
import { newStory } from './core/ticket/story.ts';
import { failureForTheWatcher, waitingInWords } from './failures.ts';
import { progressToGoOn, type FinishedCard } from './finished-cards.ts';
import { keepLog } from './local-files.ts';
import { lookOfEndedRole, NO_LOOK, stopLook } from './quiet-look.ts';
import type { RepoSettings } from './repo-settings.ts';
import { endRole } from './role-phases.ts';
import { workerOf, type Round } from './round.ts';
import { deleteFilesOfLooks } from './saved-looks.ts';
import { accountFor } from './session-accounts.ts';
import { sessionFiles } from './session-files.ts';
import { reasonOf } from './session-result.ts';
import { deleteLocalFiles } from './stopped-cards.ts';
import { isHandedOver, sayHandedOver } from './temper-steps.ts';
import { whatItWaitsFor } from './waiting-for-claude.ts';

export type CardFacts = { names: CardNames; criteria: string[]; settings: RepoSettings };

const WAITS_FOR_THE_NEXT_TICK: readonly Phase['kind'][] = ['installing', 'between', 'running', 'trying-again'];
const RELEASES_THE_CARD: readonly Phase['kind'][] = ['closing', 'finished'];
const NOT_PUSHED_BY_A_POLL: readonly Phase['kind'][] = ['taking-up', ...RELEASES_THE_CARD];
// A build with an ending goes through these, so that the ticket has everything before the card is let go.
const ON_THE_WAY_OUT: readonly Phase['kind'][] = [
  'not-started',
  'ended',
  'saving',
  'making-card',
  ...RELEASES_THE_CARD,
];

export function cardBuild(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, facts: CardFacts): CardBuild {
  return runBuild(ctx, newBuild(o, m, ctx, card, facts));
}

type LeftByLastBuild = Pick<StoppedCard, 'names' | 'onTeam' | 'worktree' | 'progress' | 'wasOnGithub'>;

export function fixBuild(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, finished: FinishedCard): CardBuild {
  // Landing pushes a branch that could not be pushed before.
  const wasOnGithub = finished.wasOnGithub || prStore(o.paths.prs).get(card.id) !== null;
  const build = buildAgain(o, m, ctx, card, { ...finished, progress: progressToGoOn(finished), wasOnGithub });
  const phase = { kind: 'taking-up', what: finished.isToFix ? 'fix' : 'card' } as const;
  return runBuild(ctx, { ...build, phase, tipAtLastStop: finished.tipAtHandOver });
}

export function heldBuild(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, stopped: StoppedCard): CardBuild {
  const phase = { kind: 'taking-up', what: 'card' } as const;
  return runBuild(ctx, { ...buildOfStopped(o, m, ctx, card, stopped), phase });
}

export function buildOfStopped(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, stopped: StoppedCard): Build {
  const { tipAtStop: tipAtLastStop, isInstalled, installCommand, newCard, files, checked } = stopped;
  const build = buildAgain(o, m, ctx, card, stopped);
  return { ...build, tipAtLastStop, isInstalled, installCommand, newCard, files, checked };
}

// Goes on from what the card's last build left, in the same worktree, so nothing that worked is installed again.
function buildAgain(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, left: LeftByLastBuild): Build {
  const { names, onTeam, worktree, progress, wasOnGithub } = left;
  const { criteria, gates } = onTeam;
  const build = newBuild(o, m, ctx, card, { names, criteria, settings: { install: null, gates } });
  const story = savedStory(o, card.ticket) ?? build.ticket.story();
  return {
    ...build,
    ticket: cardTicket(o, ctx.board, card, story),
    onTeam,
    progress,
    isInstalled: true,
    worktree,
    backup: comparison(ctx, card, worktree, prStore(o.paths.prs), wasOnGithub),
    prUrl: story.prUrl,
  };
}

function runBuild(claimedOn: Ctx, build: Build): CardBuild {
  const { o, card } = build;
  const startedAt = new Date(o.now()).toISOString();
  const isRunning = () => [build.atWork, build.look.running?.session].some((work) => work?.running());
  const isFinished = () => build.phase.kind === 'finished';
  return {
    card,
    claimedOn,
    isRunning,
    isFinished,
    isOver: () => isFinished() && !isRunning(),
    current: () => ({
      ticket: card.ticket,
      phase: phaseInWords(build.phase),
      startedAt,
    }),
    waitsFor: () => whatItWaitsFor(build),
    backUp: () => backUpWhileBuilding(build, claimedOn),
    tick: (newest) => tick(build, newest),
    stop: (newest, why) =>
      stopNow(build, newest, { kind: 'block', needs: needsWhenCutOff(build, whoIsAtWork(build), why) }),
    letGo: (newest, why) => stopNow(build, newest, { kind: 'pull-request-ended', why }),
  };
}

const whoIsAtWork = ({ openRound }: Build): string | null => (openRound === null ? null : workerOf(openRound));

function newBuild(o: CycleOptions, m: Memo, ctx: Ctx, card: Card, { names, criteria, settings }: CardFacts): Build {
  const { ticket, slug, branch } = names;
  return {
    o,
    m,
    card,
    names,
    branch,
    ticket: cardTicket(o, ctx.board, card, newStory(o.now())),
    files: sessionFiles(o, ctx.board, card),
    startBackup: (worktree, wasOnGithub) => backup(ctx, card, worktree, prStore(o.paths.prs), o.secrets, wasOnGithub),
    phase: { kind: 'claiming' },
    onTeam: { ticket, slug, base: ctx.main, criteria, gates: settings.gates, designFiles: null },
    progress: { plan: null, events: [] },
    openRound: null,
    waitsInARow: 0,
    installCommand: settings.install,
    isInstalled: false,
    newCard: null,
    checked: [],
    tipAtLastStop: null,
    atStop: null,
    ending: null,
    answersBefore: null,
    unsaved: null,
    column: card.column,
    worktree: null,
    backup: null,
    prUrl: null,
    atWork: null,
    look: NO_LOOK,
  };
}

async function backUpWhileBuilding(build: Build, { board }: Ctx): Promise<void> {
  const { o, card, branch, phase } = build;
  // A card that is taken up first gets what the user pushed. The closing makes the last push itself.
  if (NOT_PUSHED_BY_A_POLL.includes(phase.kind) || (await isInDone(build, board))) return;
  const { prUrl, waiting, refused, othersPushed } = pushCommits(build);
  build.prUrl = prUrl;
  if (waiting !== null) {
    o.noteOnce(`${card.ticket} watch: note — the newest commits are not on GitHub yet: ${waiting}`);
  }
  if (refused === null) return;
  const happened = withDetails("The card's commits could not be pushed to GitHub", [refused]);
  const needs = othersPushed ? keepEverybodysCommits(build, happened) : stopped(happened, branch);
  build.ending ??= { kind: 'block', needs };
}

async function tick(build: Build, ctx: Ctx): Promise<'working' | 'moved-on' | 'finished'> {
  if (build.phase.kind === 'finished') return 'finished';
  if (await finishIfCardIsGone(build, ctx)) return 'finished';
  if (build.ending !== null) await startEnding(build, ctx, build.ending);
  return goOn(build, ctx);
}

async function stopNow(build: Build, ctx: Ctx, ending: Ending): Promise<void> {
  if (build.phase.kind === 'finished') return;
  // Before Kaneo is asked anything, as it may not answer.
  await stopWhoeverIsAtWork(build);
  if (await finishIfCardIsGone(build, ctx, columnOrLastKnown)) return;
  await startEnding(build, ctx, ending.kind === 'pull-request-ended' ? ending : (build.ending ?? ending));
  while (!RELEASES_THE_CARD.includes(build.phase.kind)) {
    try {
      enter(build, await advance(build, ctx, { isLastChance: true }));
    } catch (err) {
      goOnWithout(build, err);
    }
  }
  enter(build, await advance(build, ctx));
}

// Gone is deleted, or handed over to landing. A card that the user moved gets its ending. Gives whether the build is
// finished.
async function finishIfCardIsGone(build: Build, ctx: Ctx, readColumn = columnOnBoard): Promise<boolean> {
  const { card, phase, ticket } = build;
  const listed = ctx.cards.find(({ id }) => id === card.id);
  if (phase.kind === 'handing-over' && listed !== undefined && isHandedOver(listed)) {
    await sayHandedOver(ticket);
    enter(build, { phase: { kind: 'finished' } });
    return true;
  }
  // A listing comes in pages, and a card can fall between two of them.
  const column = listed?.column ?? (await readColumn(build, ctx));
  if (column === null) {
    await finishDeletedCard(build, ctx);
    return true;
  }
  if (!isWhereTemperPutIt(build, column)) build.ending = movedTo(column);
  return false;
}

const columnOnBoard = ({ card }: Build, ctx: Ctx): Promise<string | null> => ctx.board.columnOf(card.id);

// For a stop, which saves the role's history whether Kaneo answers or not. The closing reads the column again.
async function columnOrLastKnown(build: Build, ctx: Ctx): Promise<string | null> {
  const { o, card, column } = build;
  try {
    return await columnOnBoard(build, ctx);
  } catch (err) {
    o.post(`${card.ticket} watch: note — could not read which column the card is in: ${reasonOf(err, o)}`);
    return column;
  }
}

async function goOn(build: Build, ctx: Ctx): Promise<'working' | 'moved-on' | 'finished'> {
  for (;;) {
    const before = build.phase;
    try {
      enter(build, await advance(build, ctx));
    } catch (err) {
      await waitOrEnd(build, ctx, err);
    }
    const { kind } = build.phase;
    if (kind === 'finished') return 'finished';
    if (build.phase === before) return 'working';
    if (WAITS_FOR_THE_NEXT_TICK.includes(kind)) return 'moved-on';
  }
}

function enter(build: Build, { phase, changes }: Advance): void {
  Object.assign(build, changes);
  build.phase = phase;
}

async function waitOrEnd(build: Build, ctx: Ctx, err: unknown): Promise<void> {
  const { phase, o } = build;
  const forTheWatcher = failureForTheWatcher(err);
  if (forTheWatcher !== null) {
    await sayWhatItWaitsFor(build, forTheWatcher);
    throw forTheWatcher;
  }
  if (phase.kind === 'closing') throw err;
  if (build.ending !== null) return goOnWithout(build, err);
  const happened = withDetails(whatFailed(phase), [reasonOf(err, o), ...detailsOf(phase)]);
  build.ending = { kind: 'block', needs: needsAfter(build, happened) };
  if (phase.kind === 'saving') build.ticket.keepUnwritten();
  if (phase.kind === 'claiming' || ON_THE_WAY_OUT.includes(phase.kind)) build.phase = { kind: 'closing' };
  else await startEnding(build, ctx, build.ending);
}

// The branch is made with the worktree.
function needsAfter({ worktree, branch }: Build, happened: string): NeedsYou {
  return worktree === null ? notStarted(happened) : stopped(happened, branch);
}

async function sayWhatItWaitsFor({ phase, card, ticket, o }: Build, failure: unknown): Promise<void> {
  // Before the claim the ticket is not temper's to write on, and while a role runs nothing waits.
  if (phase.kind === 'claiming' || phase.kind === 'running') return;
  try {
    await ticket.hideRole();
    await ticket.sayMeanwhile(waitingInWords(failure, reasonOf(failure, o)));
  } catch (err) {
    o.noteOnce(`${card.ticket} watch: note — the ticket does not say what temper waits for: ${reasonOf(err, o)}`);
  }
}

// The build has its ending already, so what failed is one more thing to tell.
function goOnWithout(build: Build, err: unknown): void {
  const { phase, o, card, ticket } = build;
  const failed = [`${whatFailed(phase)}: ${reasonOf(err, o)}`, ...detailsOf(phase)].join('; ');
  o.post(`${card.ticket} watch: note — ${failed}`);
  ticket.keepUnwritten();
  // The closing puts the label and STATUS right. The history is still to be saved.
  if (phase.kind === 'ended') {
    build.phase = { kind: 'saving', role: phase.role };
    return;
  }
  if (phase.kind === 'saving') build.unsaved = failed;
  if (phase.kind === 'making-card' && build.ending?.kind === 'block') {
    const { needs } = build.ending;
    build.ending = { kind: 'block', needs: { ...needs, happened: `${needs.happened}\n\n${atLineStart(failed)}` } };
  }
  build.phase = { kind: 'closing' };
}

function whatFailed(phase: Phase): string {
  if (phase.kind === 'not-started') {
    return `temper could not write on the card that ${workerOf(phase.round)} was not started`;
  }
  if (phase.kind === 'ended') {
    return `temper could not write on the card that ${workerOf(phase.role.round)} has ended`;
  }
  if (phase.kind === 'trying-again') return `temper could not give ${workerOf(phase.round)} a second try`;
  if (phase.kind === 'making-card') return 'temper could not make and link the new card';
  if (phase.kind !== 'saving') return 'temper could not go on with the card';
  return `temper could not put all of the history of ${workerOf(phase.role.round)} on the card`;
}

function detailsOf(phase: Phase): string[] {
  if (phase.kind === 'making-card') return [`its title is "${phase.wanted.title}"`];
  if (phase.kind !== 'saving') return [];
  const { log } = phase.role;
  return [log === null ? 'there is no copy of its log' : `its log is kept at ${log}`];
}

async function startEnding(build: Build, ctx: Ctx, ending: Ending): Promise<void> {
  const { phase } = build;
  build.ending = ending;
  if (ON_THE_WAY_OUT.includes(phase.kind)) return;
  await stopWhoeverIsAtWork(build);
  if (phase.kind === 'running') enter(build, endRole(build, ctx, phase));
  // STATUS already says the role started, so it must also say that it did not.
  else if (phase.kind === 'announced') build.phase = notStartedAfterAll(build, phase);
  // Nothing was done to a card that was not claimed yet.
  else build.phase = { kind: phase.kind === 'claiming' ? 'finished' : 'closing' };
}

function notStartedAfterAll({ o }: Build, { round }: PhaseOf<'announced'>): Phase {
  return { kind: 'not-started', round, what: 'was not started, as the build ended first', keys: [], at: o.now() };
}

async function stopWhoeverIsAtWork({ phase, look }: Build): Promise<void> {
  if (phase.kind === 'installing') await phase.install.stop();
  if (phase.kind === 'asking-main') await phase.question.stop();
  if (phase.kind === 'running') await Promise.all([phase.session.stop(), stopLook(look)]);
}

// Nothing more can go on a card that was deleted.
async function finishDeletedCard(build: Build, ctx: Ctx): Promise<void> {
  const { phase, o, card } = build;
  await stopWhoeverIsAtWork(build);
  if (phase.kind === 'running') {
    keepLog(o, phase.round.order.invocation);
    accountForDeletedCard(build, ctx, phase);
    build.look = lookOfEndedRole(build, ctx, phase);
    deleteFilesOfLooks(build, build.look.unsaved);
  }
  const lastPush = pushCommits(build);
  build.phase = { kind: 'finished' };
  const said = [`deleted from the board; what its last role did is in ${o.paths.state}.`, whatIsNotOnGithub(lastPush)];
  o.post(`${card.ticket} watch: note — ${said.filter((text) => text !== null).join(' ')}`);
  deleteLocalFiles(build);
}

function accountForDeletedCard({ o, m, card }: Build, ctx: Ctx, { round, session }: PhaseOf<'running'>): void {
  removeCardComposeProject(card.ticket, o.env);
  const ended = session.poll();
  if (ended.state === 'running') return;
  const { sessionId } = round.order.invocation;
  const outcome = `${workerOf(round)}: its card was deleted`;
  accountFor(o, card, { sessionId, repo: ctx.host.repo, temper: m.version, outcome, ended });
}

function roundOf(phase: Phase): Round | null {
  if ('round' in phase) return phase.round;
  return 'role' in phase ? phase.role.round : null;
}

function phaseInWords(phase: Phase): string {
  if (phase.kind === 'trying-again') return `between two tries of ${workerOf(phase.round)}`;
  if (phase.kind === 'waiting-for-claude') return `${workerOf(phase.round)}, waiting for Claude`;
  const round = roundOf(phase);
  if (round !== null) return workerOf(round);
  switch (phase.kind) {
    case 'installing':
      return 'the install';
    case 'asking-main':
      return 'the gates on main';
    case 'making-card':
      return 'making a new card';
    case 'between':
      return 'between two steps';
    case 'handing-over':
      return 'handing over to landing';
    case 'closing':
    case 'finished':
      return 'stopping';
    default:
      return 'getting ready';
  }
}
