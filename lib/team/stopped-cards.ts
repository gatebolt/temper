import { prStore } from '../prs.ts';
import type { Ctx, CycleOptions, Memo } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import type { Build } from './build.ts';
import type { CardNames, CardOnTeam, CardWorktree } from './card-types.ts';
import type { CardEvent, Progress } from './core/decisions/history.ts';
import { talkIn } from './core/decisions/questions.ts';
import type { WayOn } from './core/decisions/ways-on.ts';
import type { NewCard } from './core/roles/architect.ts';
import type { CardStory } from './core/ticket/story.ts';
import { soFarOf } from './round.ts';
import type { SessionFiles } from './session-files.ts';

// A card that waits for the user. The watcher holds it in memory only.
export type StoppedCard = {
  projectId: string;
  onTeam: CardOnTeam;
  names: CardNames;
  worktree: CardWorktree;
  // Null when the worktree could not be read.
  headAtStop: string | null;
  progress: Progress;
  installCommand: string | null;
  isInstalled: boolean;
  newCard: NewCard | null;
  story: CardStory;
  prUrl: string | null;
  // Knows which files are on the VM only.
  files: SessionFiles;
  wayOn: WayOn;
  // A role asked the user, but NEEDS YOU gave another reason for the stop.
  hasUntoldQuestion: boolean;
};
type UserSaid = { answers: string[] } | 'ready';
type Holding = Pick<Memo, 'stoppedCards' | 'finishedCards'>;

// `wayOn` is that of the NEEDS YOU on the card, which can differ from that of the build's ending.
export function hold({ stoppedCards, finishedCards }: Holding, ctx: Ctx, build: Build, wayOn: WayOn): void {
  const { card, onTeam, names, worktree, installCommand, isInstalled, newCard, ticket, prUrl, files } = build;
  if (worktree === null || wayOn === 'none') {
    deleteRoundFiles(build);
    return;
  }
  const progress = progressAtStop(build);
  const isToldQuestion = build.ending?.kind === 'block' && build.ending.asksUser === true;
  stoppedCards.set(card.id, {
    projectId: ctx.projectId,
    onTeam,
    names,
    worktree,
    headAtStop: build.headAtStop ?? headOf(worktree),
    progress,
    installCommand,
    isInstalled,
    newCard,
    story: ticket.story(),
    prUrl,
    files,
    wayOn,
    hasUntoldQuestion: !isToldQuestion && talkIn(progress.events).open?.askedOf === 'user',
  });
  finishedCards.delete(card.id);
}

// A question that the user has not seen yet comes first: Ready is no answer to it.
export function goOnWith(stopped: StoppedCard, said: UserSaid): StoppedCard {
  if (said === 'ready' && stopped.hasUntoldQuestion) return stopped;
  const { plan, events } = stopped.progress;
  const event: CardEvent =
    said === 'ready' ? { kind: 'retried' } : { kind: 'user-answered', answer: said.answers.join('\n\n') };
  return { ...stopped, progress: { plan, events: [...events, event] } };
}

export async function letGoOfEndedCards(o: CycleOptions, { stoppedCards }: Holding, ctx: Ctx): Promise<void> {
  for (const [cardId, { projectId }] of stoppedCards) {
    if (projectId !== ctx.projectId) continue;
    // A listing comes in pages, and a card can fall between two of them.
    const column = ctx.cards.find(({ id }) => id === cardId)?.column ?? (await ctx.board.columnOf(cardId));
    const isDone = column === COLUMN.done && prStore(o.paths.prs).get(cardId) === null;
    if (column === null || isDone) letGoOfStopped(stoppedCards, cardId);
  }
}

export function letGoOfStopped(stoppedCards: Map<string, StoppedCard>, cardId: string): void {
  const stopped = stoppedCards.get(cardId);
  if (stopped === undefined) return;
  deleteFilesOf(stopped.files, stopped.progress.events);
  stoppedCards.delete(cardId);
}

// For a build that nobody will go on with.
export function deleteRoundFiles(build: Build): void {
  deleteFilesOf(build.files, progressAtStop(build).events);
}

// A stop that was no question gives the role two new tries.
function progressAtStop({ progress, ending, openRound }: Build): Progress {
  if (ending?.kind === 'block' && ending.asksUser === true) return progress;
  const stop: CardEvent = { kind: 'stopped', soFar: openRound === null ? null : soFarOf(openRound) };
  return { plan: progress.plan, events: [...progress.events, stop] };
}

function deleteFilesOf(files: SessionFiles, events: readonly CardEvent[]): void {
  for (const event of events) {
    if (event.kind !== 'asked' && event.kind !== 'stopped') continue;
    for (const sessionId of event.soFar?.sessions ?? []) files.deleteLocalCopies(sessionId);
  }
}

function headOf(worktree: CardWorktree): string | null {
  try {
    return worktree.head();
  } catch {
    return null;
  }
}
