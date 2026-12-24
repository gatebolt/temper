import type { KeyRecord } from '../../../keys.ts';
import { turnAfter, type Progress, type RoleStep, type Turn } from '../decisions/next-step.ts';
import { noteText } from '../note.ts';
import { atLineStart, workerInWords } from '../parties.ts';
import type { SessionResult } from '../types.ts';
import { keysLine } from './comments.ts';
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

const THE_USER_MERGES = 'you merge the pull request';

export function turnInWords(turn: Turn): string {
  switch (turn.kind) {
    case 'run':
      return workerInWords(turn);
    case 'merge-base':
      return 'temper merges the base branch into the branch';
    case 'clear-scratch':
      return 'temper takes .scratch/ out of the branch';
    case 'land':
      return 'temper runs the gates';
  }
}

export function turnAfterInWords(progress: Progress, turn: Turn): string {
  const after = turnAfter(progress, turn);
  return after === null ? 'the first task of the plan' : turnInWords(after);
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

export function atWork(step: RoleStep): Pick<CardStory, 'now'> {
  return { now: `${workerInWords(step)} is at work` };
}

export function savingHistory(step: RoleStep): Pick<CardStory, 'now'> {
  return { now: `${workerInWords(step)} has ended, and temper is saving its history` };
}

export function temperStopped(why: string): Pick<CardStory, 'now' | 'next'> {
  return { now: `temper has stopped, ${why}`, next: null };
}

export function runsTheGates(): Pick<CardStory, 'now' | 'next'> {
  return { now: 'the team is done, and temper runs the gates', next: THE_USER_MERGES };
}

export function waitsForChecks(prUrl: string): Pick<CardStory, 'now' | 'next' | 'prUrl'> {
  return { now: 'the pull request is ready, and temper waits for its checks', next: THE_USER_MERGES, prUrl };
}

export function readyToMerge(): Pick<CardStory, 'now' | 'next'> {
  return { now: 'the pull request is ready to merge', next: THE_USER_MERGES };
}

export function pullRequestEnded(state: 'merged' | 'closed'): Pick<CardStory, 'now' | 'next'> {
  if (state === 'closed') return temperStopped('as its pull request was closed');
  return { now: 'the pull request is merged', next: null };
}

export function waitsFor(what: string, reason: string): string {
  return `temper waits for ${what}, and tries again at every poll: ${reason}`;
}

export function roleStarts(
  { steps, notes }: CardStory,
  { at, step, links, missing, next }: Attachments & { at: number; step: RoleStep; next: string },
): Partial<CardStory> {
  const worker = workerInWords(step);
  const start = `${atLineStart(worker)} starts, on ${step.model}: ${step.reason}`;
  return {
    ...atWork(step),
    next,
    steps: [...steps, plainStep(at, start), ...missingSteps(at, missing)],
    notes: [...notes, { at, to: worker, text: step.note && noteText(step.note), links }],
  };
}

export function roleNotStarted(
  { steps, reports }: CardStory,
  { at, step, what, keys }: { at: number; step: RoleStep; what: string; keys: readonly KeyRecord[] },
): Partial<CardStory> {
  const worker = workerInWords(step);
  const ending = [`it ${what}`, keysLine(keys)];
  return {
    ...waitingFor(null),
    steps: [...steps, plainStep(at, `${atLineStart(worker)} ${what}`)],
    reports: [...reports, { at, from: worker, text: null, ending, links: [] }],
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

export function alsoTold({ steps }: CardStory, at: number, text: string): Pick<CardStory, 'steps'> {
  return { steps: [...steps, plainStep(at, text)] };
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
