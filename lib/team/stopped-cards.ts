import type { Answer } from '../watch/answers.ts';
import { onCard } from '../watch/forbidden.ts';
import type { Ctx, CycleOptions, Memo } from '../watch/types.ts';
import type { Build } from './build.ts';
import type { HeldFor, StoppedCard } from './card-types.ts';
import type { CardEvent, Progress } from './core/decisions/history.ts';
import { talkIn } from './core/decisions/questions.ts';
import { dropFix } from './finished-cards.ts';
import { soFarOf } from './round.ts';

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
export function goOnWith(stopped: StoppedCard, answers: readonly Answer[]): StoppedCard {
  const isAnswered = answers.length > 0;
  if (!isAnswered && hasUntoldQuestion(stopped)) return stopped;
  const { plan, events } = stopped.progress;
  const word: CardEvent = isAnswered ? asOneAnswer(answers) : { kind: 'retried' };
  return { ...stopped, progress: { plan, events: [...events, word] } };
}

function asOneAnswer(answers: readonly Answer[]): CardEvent {
  const answer = answers.map(({ text }) => text).join('\n\n');
  return { kind: 'user-answered', answer, comments: answers.map(({ id }) => id) };
}

// NEEDS YOU gave another reason for the stop, so Ready is no answer to the question: the user is asked it next.
function hasUntoldQuestion({ wayOn, progress }: StoppedCard): boolean {
  return wayOn !== 'answer' && talkIn(progress.events).open?.askedOf === 'user';
}

export function progressAtStop({ progress: { plan, events }, openRound }: Build): Progress {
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
