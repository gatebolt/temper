import { itemsOf } from '../handoff-lines.ts';
import { SPLIT } from '../roles/tech-lead.ts';
import { readSplit, type SplitPiece } from '../split.ts';
import type { DoneHandoff, Refusal, TaskRef } from '../types.ts';
import { decision } from './build-decision.ts';
import { finishedTasks, isReviewedClean, lastOf } from './card-history.ts';
import { pointsLabels, roleLabelChanges } from './display.ts';
import { isHandoff, refusedText, type Ending } from './how-session-ended.ts';
import { NO_NOTE } from './step-notes.ts';
import { planSession } from './session-plans.ts';
import type { CardFacts, Counters, Decision } from './types.ts';
import { firstStart, withAnswersSetAside } from './waiting-sessions.ts';

type Split = { pieces: readonly SplitPiece[] };

export function isSplit({ fields }: DoneHandoff): boolean {
  return fields[SPLIT.key] !== undefined;
}

export function withSplitChecked(facts: CardFacts, ending: Ending): Ending {
  const { result } = ending.event;
  const split = isHandoff(result) && result.kind === 'done' ? splitOf(facts, result) : null;
  return split !== null && 'refused' in split ? withSplitRefused(ending, split) : ending;
}

// The split was written in full, so a stop does not excuse it.
function withSplitRefused(ending: Ending, refusal: Refusal): Ending {
  const end = ending.pauseCause === null ? ({ kind: 'finished' } as const) : ending.event.end;
  const event = { ...ending.event, end, result: refusal };
  return { ...ending, event, stopping: null, how: refusedText(refusal.refused), isRefusedSplit: true };
}

export function splitToActOn(facts: CardFacts, { refusedSplit }: Counters): Split | Refusal | null {
  const latest = latestOfTechLead(facts);
  return latest === undefined || latest.sessionId === refusedSplit ? null : splitOf(facts, latest);
}

function splitOf(facts: CardFacts, handoff: DoneHandoff): Split | Refusal | null {
  if (!isSplit(handoff)) return null;
  if (facts.isSplitPiece) return refusal('the card is a piece of a bigger card already');
  const pieces = readSplit(itemsOf(handoff.fields[SPLIT.key]), facts.criteria);
  if ('refused' in pieces) return refusal(pieces.refused);
  const problem = splitProblem(pieces, facts);
  return problem === null ? { pieces } : refusal(problem);
}

export function splitProblem(pieces: readonly SplitPiece[], facts: CardFacts): string | null {
  const given = pieces.flatMap(({ criteria }) => criteria);
  const finished = finishedCriteria(facts);
  const builtAgain = given.filter((id) => finished.includes(id));
  const leftOut = facts.criteria.filter((id) => !finished.includes(id) && !given.includes(id));
  const problems = [
    ...(builtAgain.length === 0 ? [] : [`leave out what is finished already: ${builtAgain.join(', ')}`]),
    ...(leftOut.length === 0 ? [] : [`put each of these in one piece: ${leftOut.join(', ')}`]),
  ];
  return problems.length === 0 ? null : problems.join('; ');
}

export function splitCard(facts: CardFacts, counters: Counters, pieces: readonly SplitPiece[]): Decision {
  const labels = [...roleLabelChanges(facts, null), ...pointsLabels(facts, latestOfTechLead(facts))];
  const split = { kind: 'split', pieces, reviewFrom: reviewFrom(facts, counters) } as const;
  return withAnswersSetAside({ ...counters, waiting: [] }, (after) =>
    decision(labels, split, { ...after, split: true }),
  );
}

// The card may have changed since the split was written, so its session is not there to be tried again.
export function withSplitTriedAgain(facts: CardFacts, counters: Counters, { refused }: Refusal): Counters {
  const session = planSession(facts, 'tech-lead', NO_NOTE, 'The split does not fit the card any more.');
  return {
    ...counters,
    refusedSplit: latestOfTechLead(facts)?.sessionId ?? null,
    failures: [refusedText(refused)],
    waiting: [...counters.waiting, { ...firstStart(session), because: refused, restartAs: 'handoff-refused' }],
  };
}

function latestOfTechLead({ handoffs }: CardFacts): DoneHandoff | undefined {
  return lastOf(handoffs, 'tech-lead', 'card')?.handoff;
}

function refusal(problem: string): Refusal {
  return { refused: `${SPLIT.key}: ${problem}` };
}

function finishedCriteria(facts: CardFacts): string[] {
  const finished = finishedTasks(facts);
  return facts.criteria.filter((id) => {
    const covering = (facts.plan ?? []).filter(({ criteria }) => criteria.includes(id));
    return covering.length > 0 && covering.every((task) => finished.includes(task));
  });
}

function reviewFrom(facts: CardFacts, { taskStarts }: Counters): string {
  const planned = (facts.plan ?? []).map(({ n }) => n);
  const started = Object.keys(taskStarts)
    .filter((task) => task !== 'card')
    .map(Number);
  const dropped = started.filter((n) => !planned.includes(n));
  const unreviewed = [...dropped, ...planned].filter((n) => !isReviewedClean(facts.handoffs, n));
  const inOrder: TaskRef[] = [...unreviewed, 'card'];
  const [first] = inOrder.flatMap((task) => taskStarts[task] ?? []);
  return first ?? facts.headCommit;
}
