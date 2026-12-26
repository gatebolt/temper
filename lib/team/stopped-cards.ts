import type { Answers } from '../watch/answers.ts';
import { onCard } from '../watch/forbidden.ts';
import type { Ctx, CycleOptions, Memo } from '../watch/types.ts';
import type { BranchTip, Build } from './build.ts';
import type { CardNames, CardOnTeam, CardWorktree } from './card-types.ts';
import type { CardEvent, Progress } from './core/decisions/history.ts';
import { talkIn } from './core/decisions/questions.ts';
import type { WayOn } from './core/decisions/ways-on.ts';
import type { NewCard } from './core/roles/architect.ts';
import { dropFix } from './finished-cards.ts';
import { soFarOf } from './round.ts';
import type { SessionFiles } from './session-files.ts';

// 'user-moved': temper asked nothing, as the user moved the card while it was built.
export type HeldFor = WayOn | 'user-moved';
// A card that waits for the user. The watcher holds it in memory only.
export type StoppedCard = {
  projectId: string;
  onTeam: CardOnTeam;
  names: CardNames;
  worktree: CardWorktree;
  progress: Progress;
  // Tells the commits of others from those of the team.
  tipAtStop: BranchTip;
  isInstalled: boolean;
  newCard: NewCard | null;
  wasOnGithub: boolean;
  // Knows which files are only on the VM.
  files: SessionFiles;
  wayOn: HeldFor;
  // As on the build.
  answersBefore: Answers | null;
};
type Holding = Pick<Memo, 'stoppedCards' | 'finishedCards'>;

// `wayOn` is that of the NEEDS YOU on the card, which can differ from that of the build's ending.
export function hold({ stoppedCards, finishedCards }: Holding, { projectId }: Ctx, build: Build, wayOn: HeldFor): void {
  const { card, onTeam, names, worktree, isInstalled, newCard, files, backup, atStop, answersBefore } = build;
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
    tipAtStop: atStop?.tip ?? { commit: null },
    isInstalled,
    newCard,
    wasOnGithub: backup?.wasOnGithub() ?? false,
    files,
    wayOn,
    answersBefore,
  });
}

// No answers: the user moved the card without one.
export function goOnWith(stopped: StoppedCard, answers: readonly string[]): StoppedCard {
  const isAnswered = answers.length > 0;
  if (!isAnswered && hasUntoldQuestion(stopped)) return stopped;
  const { plan, events } = stopped.progress;
  const word: CardEvent = isAnswered ? { kind: 'user-answered', answer: answers.join('\n\n') } : { kind: 'retried' };
  return { ...stopped, progress: { plan, events: [...events, word] } };
}

// NEEDS YOU gave another reason for the stop, so Ready is no answer to the question: the user is asked it next.
function hasUntoldQuestion({ wayOn, progress }: StoppedCard): boolean {
  return wayOn !== 'answer' && talkIn(progress.events).open?.askedOf === 'user';
}

function progressAtStop({ progress: { plan, events }, openRound }: Build): Progress {
  return { plan, events: [...events, { kind: 'stopped', soFar: openRound === null ? null : soFarOf(openRound) }] };
}

export async function letGoOfDeletedCards(o: CycleOptions, m: Holding, ctx: Ctx): Promise<void> {
  for (const [cardId, { projectId, names }] of m.stoppedCards) {
    if (projectId !== ctx.projectId || ctx.cards.some(({ id }) => id === cardId)) continue;
    // A listing comes in pages, and a card can fall between two of them.
    await onCard(o, names.ticket, async () => {
      if ((await ctx.board.columnOf(cardId)) === null) letGo(m, cardId);
    });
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
