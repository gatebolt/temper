import { prStore } from '../prs.ts';
import type { Ctx, CycleOptions, Memo } from '../watch/types.ts';
import { COLUMN } from '../workflow.ts';
import type { Build } from './build.ts';
import type { CardNames, CardOnTeam, CardWorktree } from './card-types.ts';
import type { CardEvent, Progress } from './core/decisions/history.ts';
import { talkIn } from './core/decisions/questions.ts';
import type { WayOn } from './core/decisions/ways-on.ts';
import type { NewCard } from './core/roles/architect.ts';
import { dropFix } from './finished-cards.ts';
import { soFarOf } from './round.ts';
import type { SessionFiles } from './session-files.ts';

// A card that waits for the user. The watcher holds it in memory only.
export type StoppedCard = {
  projectId: string;
  onTeam: CardOnTeam;
  names: CardNames;
  worktree: CardWorktree;
  progress: Progress;
  // The newest commit of its branch, which tells the commits of others from those of the team. Null when the clone could
  // not be read.
  tipAtStop: string | null;
  isInstalled: boolean;
  newCard: NewCard | null;
  wasOnGithub: boolean;
  // Knows which files are only on the VM.
  files: SessionFiles;
  wayOn: WayOn;
};
type Holding = Pick<Memo, 'stoppedCards' | 'finishedCards'>;

// `wayOn` is that of the NEEDS YOU on the card, which can differ from that of the build's ending.
export function hold({ stoppedCards, finishedCards }: Holding, { projectId }: Ctx, build: Build, wayOn: WayOn): void {
  const { card, onTeam, names, worktree, isInstalled, newCard, files, backup, atStop } = build;
  if (worktree === null || wayOn === 'none') {
    dropFix(finishedCards, card.id);
    deleteLocalFiles(build);
    return;
  }
  finishedCards.delete(card.id);
  stoppedCards.set(card.id, {
    projectId,
    onTeam,
    names,
    worktree,
    progress: progressAtStop(build),
    tipAtStop: atStop?.tip ?? null,
    isInstalled,
    newCard,
    wasOnGithub: backup?.wasOnGithub() ?? false,
    files,
    wayOn,
  });
}

export function goOnWith(stopped: StoppedCard, said: { answers: string[] } | 'ready'): StoppedCard {
  if (said === 'ready' && hasUntoldQuestion(stopped)) return stopped;
  const { plan, events } = stopped.progress;
  const word: CardEvent =
    said === 'ready' ? { kind: 'retried' } : { kind: 'user-answered', answer: said.answers.join('\n\n') };
  return { ...stopped, progress: { plan, events: [...events, word] } };
}

// NEEDS YOU gave another reason for the stop, so Ready is no answer to the question: the user is asked it next.
function hasUntoldQuestion({ wayOn, progress }: StoppedCard): boolean {
  return wayOn !== 'answer' && talkIn(progress.events).open?.askedOf === 'user';
}

function progressAtStop({ progress: { plan, events }, openRound }: Build): Progress {
  return { plan, events: [...events, { kind: 'stopped', soFar: openRound === null ? null : soFarOf(openRound) }] };
}

export async function letGoOfEndedCards(o: CycleOptions, m: Holding, ctx: Ctx): Promise<void> {
  for (const [cardId, { projectId }] of m.stoppedCards) {
    if (projectId !== ctx.projectId) continue;
    // A listing comes in pages, and a card can fall between two of them.
    const column = ctx.cards.find(({ id }) => id === cardId)?.column ?? (await ctx.board.columnOf(cardId));
    const isDone = column === COLUMN.done && prStore(o.paths.prs).get(cardId) === null;
    if (column === null || isDone) letGo(m, cardId);
  }
}

export function letGoOfUnwatchedCards(m: Holding, watched: readonly { id: string }[]): void {
  for (const [cardId, { projectId }] of m.stoppedCards) {
    if (!watched.some(({ id }) => id === projectId)) letGo(m, cardId);
  }
}

export function letGo({ stoppedCards }: Holding, cardId: string): void {
  const stopped = stoppedCards.get(cardId);
  if (stopped === undefined) return;
  deleteFilesOfRounds(stopped);
  stoppedCards.delete(cardId);
}

// For a build that nobody goes on with.
export function deleteLocalFiles(build: Build): void {
  deleteFilesOfRounds({ files: build.files, progress: progressAtStop(build) });
}

// Those of a round that ended are gone already.
function deleteFilesOfRounds({ files, progress }: Pick<StoppedCard, 'files' | 'progress'>): void {
  for (const event of progress.events) {
    if (event.kind !== 'asked' && event.kind !== 'stopped') continue;
    for (const sessionId of event.soFar?.sessions ?? []) files.deleteLocalCopies(sessionId);
  }
}
