import type { Answer } from '../watch/answers.ts';
import { onCard } from '../watch/forbidden.ts';
import type { Ctx, CycleOptions, Memo } from '../watch/types.ts';
import { LABEL } from '../workflow.ts';
import type { Build } from './build.ts';
import type { HeldFor, StoppedCard } from './card-types.ts';
import { builtAsIn, LEFT_DOCS_ONLY } from './core/decisions/built-as.ts';
import { pausedRound, type CardEvent, type Progress } from './core/decisions/history.ts';
import { stepForUser } from './core/decisions/next-step.ts';
import { wordOfUser } from './core/decisions/questions.ts';
import { dropFix } from './finished-cards.ts';
import { soFarOf } from './round.ts';

type Holding = Pick<Memo, 'stoppedCards' | 'finishedCards'>;

// `wayOn` is that of the NEEDS YOU on the card, which can differ from that of the build's ending.
export function hold({ stoppedCards, finishedCards }: Holding, { projectId }: Ctx, build: Build, wayOn: HeldFor): void {
  const { card, onTeam, names, worktree, isInstalled, installCommand, newCard, files, backup, atStop, answersBefore } =
    build;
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
    installCommand,
    newCard,
    wasOnGithub: backup?.wasOnGithub() ?? false,
    files,
    wayOn,
    answersBefore,
    checked: build.checked,
  });
}

// From then on the whole team builds the card.
export function takenOffDocsOnly(progress: Progress, labels: readonly string[]): Progress {
  const { plan, events } = progress;
  if (!builtAsIn(events).docsOnly || labels.includes(LABEL.docsOnly)) return progress;
  const { said, look } = withoutLook(events);
  return { plan, events: [...said, LEFT_DOCS_ONLY, ...look] };
}

// No answers: the user moved the card without one.
export function goOnWith(stopped: StoppedCard, answers: readonly Answer[]): StoppedCard {
  if (answers.length === 0 && hasUntoldQuestion(stopped)) return stopped;
  const { plan, events } = stopped.progress;
  const { said, look } = withoutLook(events);
  return { ...stopped, progress: { plan, events: [...said, wordOfUser(answers), ...look] } };
}

// The user was told another reason for the stop, or none, so Ready is no answer to the question: they are asked it next.
function hasUntoldQuestion({ wayOn, progress: { plan, events } }: StoppedCard): boolean {
  return wayOn !== 'answer' && stepForUser({ plan, events: withoutLook(events).said }) !== null;
}

// What the user says is for the role that stopped, and not for the Architect who looks first.
function withoutLook(events: readonly CardEvent[]): { said: readonly CardEvent[]; look: readonly CardEvent[] } {
  const end = events.at(-1)?.kind === 'place-unclear' ? events.length - 1 : events.length;
  return { said: events.slice(0, end), look: events.slice(end) };
}

export function progressAtStop({ progress: { plan, events }, openRound }: Build): Progress {
  if (openRound !== null) return { plan, events: [...events, { kind: 'stopped', soFar: soFarOf(openRound) }] };
  const hasStopped = withoutLook(events).said.at(-1)?.kind === 'stopped';
  return { plan, events: hasStopped ? events : [...events, { kind: 'stopped', soFar: null }] };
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
    for (const sessionId of pausedRound(event)?.sessions ?? []) files.deleteLocalCopies(sessionId);
  }
}
