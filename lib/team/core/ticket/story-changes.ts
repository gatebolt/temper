import { nextStep, ONLY_ROUND, type Progress, type RoleStep, type Step } from '../decisions/next-step.ts';
import { noteText } from '../note.ts';
import { atLineStart, workerInWords } from '../parties.ts';
import type { DoneHandoff, SessionResult } from '../types.ts';
import type { CardStory, Link, StepCost } from './story.ts';

type Missing = { name: string; reason: string; keptAt: string | null };
type Attachments = { links: Link[]; missing: readonly Missing[] };
type RoleEnd = Attachments & {
  at: number;
  step: RoleStep;
  cameTo: string;
  cost: StepCost;
  report: string | null;
  ending: string[];
  next: string | null;
};

export function stepInWords(step: Step): string {
  switch (step.kind) {
    case 'run':
      return workerInWords(step);
    case 'merge-base':
      return 'temper merges the base branch into the branch';
    case 'clear-scratch':
      return 'temper takes .scratch/ out of the branch';
    case 'land':
      return 'temper runs the gates';
  }
}

export function stepAfterInWords(progress: Progress, { role, task }: RoleStep): string {
  if (role === 'tech-lead') return 'the first task of the plan';
  const nothingFound = { fields: {}, proof: [], findings: [], previous: [] };
  const handoff: DoneHandoff = {
    ...{ kind: 'done', role, task, round: ONLY_ROUND, sessionId: '', summary: '' },
    ...nothingFound,
  };
  const rounds = [...progress.rounds, { handoff, startCommit: '', endCommit: '' }];
  return stepInWords(nextStep({ ...progress, rounds }));
}

export function resultInWords(result: SessionResult): string {
  switch (result.kind) {
    case 'accepted':
      return acceptedInWords(result.handoff);
    case 'refused':
      return 'its report was refused';
    case 'no-handoff':
      return 'ended without a report';
    case 'broken-tool':
      return 'its report could not be checked';
    case 'died':
      return 'stopped before it was done';
  }
}

function acceptedInWords({ kind, summary }: Extract<SessionResult, { kind: 'accepted' }>['handoff']): string {
  if (kind === 'done') return summary;
  return kind === 'question' ? `asked a question: ${summary}` : `got stuck: ${summary}`;
}

export function roleStarts(
  { steps, notes }: CardStory,
  { at, step, links, missing, next }: Attachments & { at: number; step: RoleStep; next: string },
): Partial<CardStory> {
  const worker = workerInWords(step);
  const start = `${atLineStart(worker)} starts, on ${step.model}: ${step.reason}`;
  return {
    now: `${worker} is at work`,
    next,
    steps: [...steps, plainStep(at, start), ...missingSteps(at, missing)],
    notes: [...notes, { at, to: worker, text: step.note && noteText(step.note), links }],
  };
}

export function roleEnded(
  { steps, reports }: CardStory,
  { at, step, cameTo, cost, report, ending, links, missing, next }: RoleEnd,
): Partial<CardStory> {
  const worker = workerInWords(step);
  return {
    ...waitingFor(next),
    steps: [...steps, { at, text: `${atLineStart(worker)}: ${cameTo}`, cost }, ...missingSteps(at, missing)],
    reports: [...reports, { at, from: worker, text: report, ending, links }],
  };
}

export function temperDid({ steps }: CardStory, at: number, text: string, next: string): Partial<CardStory> {
  return { ...waitingFor(next), steps: [...steps, plainStep(at, text)] };
}

export function missingSteps(at: number, missing: readonly Missing[]): CardStory['steps'] {
  return missing.map((file) => plainStep(at, missingInWords(file)));
}

export function missingInWords({ name, reason, keptAt }: Missing): string {
  const where = keptAt === null ? 'There is no copy of it' : `It is kept at ${keptAt}`;
  return `${name} is not attached: ${reason}. ${where}`;
}

function waitingFor(next: string | null): Pick<CardStory, 'now' | 'next'> {
  return { now: next === null ? 'temper is stopping' : 'temper is getting the next step ready', next };
}

function plainStep(at: number, text: string): CardStory['steps'][number] {
  return { at, text, cost: 'none' };
}
