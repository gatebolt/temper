import type { KeyRecord } from '../../../keys.ts';
import { oneLine } from '../../../watch/text.ts';
import { FOR_THE_USER, type ForTheUser, type Wait } from '../decisions/claude-trouble.ts';
import {
  isFailing,
  type CardEvent,
  type LandingFailure,
  type Progress,
  type WorkForTeam,
} from '../decisions/history.ts';
import type { RoleStep, Step } from '../decisions/next-step.ts';
import { pieceName } from '../decisions/piece-steps.ts';
import { answerIn } from '../decisions/questions.ts';
import { turnAfter } from '../decisions/turn-after.ts';
import { minutesInWords } from '../line-format.ts';
import { asPlainText } from '../markdown.ts';
import { askerInWords, atLineStart, partyInWords, workerInWords } from '../parties.ts';
import { blockingIn } from '../roles/field-checks.ts';
import type { DoneHandoff, Note, SessionResult } from '../types.ts';
import { keysLine } from './comments.ts';
import { dateAndTime } from './date-and-time.ts';
import { withInvestigation, type Investigation } from './investigations.ts';
import { cutTo } from './needs-you.ts';
import type { CardStory, Link, StepCost } from './story.ts';

type Missing = { name: string; reason: string; keptAt: string | null };
type Attachments = { links: Link[]; missing: readonly Missing[] };
type RoleStart = Attachments & {
  at: number;
  worker: string;
  step: Pick<RoleStep, 'model' | 'reason'>;
  note: string | null;
  next: string;
};
export type RoleEnd = Attachments & {
  at: number;
  worker: string;
  sessionId: string;
  end: string;
  cost: StepCost;
  report: string | null;
  ending: string[];
  next: string | null;
};

export type LookOnCard = Investigation & {
  ticket: string;
  worker: string; // whom it looked at
  metOutage: boolean;
  session:
    | (Attachments & {
        sessionId: string;
        endedAt: number;
        cost: StepCost;
        note: string | null;
        noteLinks: Link[];
        report: string | null;
        ending: string[];
      })
    | null; // null: not started
};

type EventInFixedWords = Exclude<CardEvent['kind'], 'round' | 'asked' | 'answered' | 'landing-failed' | 'commented'>;

const LONGEST_ERROR = 500;
const MINUTE = 60_000;
const THE_USER_MERGES = 'you merge the pull request';
const FIX_UNLESS_MAIN_FAILS = 'a fix by the team, or your turn if it fails there too';
const WHAT_BROKE: Record<LandingFailure['reason'], string> = {
  'land-failed': 'the gates failed',
  'ci-failed': 'CI failed on the pull request',
  conflict: 'the pull request conflicts with the base branch',
};
const WHY_AFTER: Record<EventInFixedWords, string> = {
  'gate-in-doubt': 'a gate failed in the Check',
  'user-answered': 'you answered',
  retried: 'you moved the card to Ready',
  'claude-back': 'Claude answers again',
  'others-committed': 'others committed to the branch',
  'base-merged': 'temper merged the base branch',
  'scratch-cleared': 'temper took .scratch/ out of the branch',
  'ready-to-merge': 'the pull request is ready to merge',
  stopped: 'temper stopped',
  'memory-full': 'the memory of a role was full',
  'split-made': 'temper made the sub-tickets',
  'piece-moved': 'you moved a sub-ticket',
  'piece-dropped': 'temper dropped what was not finished of a sub-ticket',
  'place-unclear': 'temper could not tell where the card was',
};

export function turnInWords(step: Step): string {
  switch (step.kind) {
    case 'run':
      return workerInWords(step);
    case 'merge-base':
      return 'temper merges the base branch into the branch';
    case 'clear-scratch':
      return 'temper takes .scratch/ out of the branch';
    case 'drop-piece':
      return `temper drops what is not finished of ${asPlainText(pieceName(step.piece))}`;
    case 'wait-for-sub-ticket':
      return 'temper waits for a move of a sub-ticket';
    case 'land':
      return 'temper runs the gates';
    case 'ask-user':
      return 'temper asks you how to go on';
    case 'ask-question':
      return `temper asks you ${partyInWords(step.question.handoff.role)}'s question`;
  }
}

export function turnAfterInWords(progress: Progress, step: Step): string {
  const after = turnAfter(progress, step);
  return after === null ? 'the first task of the plan' : turnInWords(after);
}

// `result` must be redacted already: escaping its markup can hide a secret.
export function roundEndInWords(worker: string, note: Note | null, result: SessionResult): string {
  const who = atLineStart(worker);
  const handoff = result.kind === 'accepted' ? result.handoff : null;
  if (handoff?.kind === 'question') {
    return `${who} asked ${partyInWords(handoff.to)}: ${asPlainText(handoff.questions.join(' '))}`;
  }
  if (handoff?.kind === 'done' && note?.reason === 'question') {
    return `${who} answered ${askerInWords(note)}: ${asPlainText(answerIn(handoff).answer)}`;
  }
  return `${who}: ${resultInWords(result)}`;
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
    case 'unavailable':
      return 'stopped, as Claude could not be used';
  }
}

function acceptedInWords({ kind, summary }: Extract<SessionResult, { kind: 'accepted' }>['handoff']): string {
  if (kind === 'done') return summary;
  return kind === 'question' ? `asked a question: ${summary}` : `got stuck: ${summary}`;
}

export function atWork(worker: string): Pick<CardStory, 'now'> {
  return { now: `${worker} is at work` };
}

// `error` must be redacted already: a secret that is cut, or has its markup escaped, is no longer recognised.
export function couldNotLookAt(worker: string, why: ForTheUser, error: string): Pick<CardStory, 'now'> {
  const { happened, toPutRight } = FOR_THE_USER[why];
  return {
    now:
      `${worker} is quiet, and the Investigator could not look at it: ${happened}${inBrackets(error)}. ` +
      `To put that right: ${toPutRight}. temper looks again by itself, so leave the card where it is`,
  };
}

// `error` must be redacted already, as above.
export function cannotLookYet(worker: string, { until, waitedFor }: Wait, error: string): Pick<CardStory, 'now'> {
  const why = waitedFor === 'limit' ? 'your usage limit was reached' : `Claude took no requests${inBrackets(error)}`;
  return {
    now:
      `${worker} is quiet, and the Investigator can't look at it before ${dateAndTime(until)} UTC: ${why}. ` +
      'temper leaves the role alone meanwhile',
  };
}

const inBrackets = (error: string): string => (error === '' ? '' : ` (${asPlainText(cutTo(LONGEST_ERROR, error))})`);

// `error` is cut to size here, so it must be redacted already.
export function waitsForClaude({ until, waitedFor }: Wait, error: string): Pick<CardStory, 'now'> {
  const at = `${dateAndTime(until)} UTC`;
  if (waitedFor === 'limit') return { now: `temper waits for your usage limit to reset, and goes on at ${at}` };
  const now = `Claude takes no requests now, and temper tries again at ${at}`;
  return { now: error === '' ? now : `${now}: ${oneLine(cutTo(LONGEST_ERROR, error))}` };
}

export function whyWaitsForClaude({ until }: Wait): string {
  return `temper waits for Claude until ${dateAndTime(until)} UTC`;
}

export function waitsForCard(ticket: string): Pick<CardStory, 'now'> {
  return { now: `temper goes on with this card once Claude can be used again: see ${ticket}` };
}

export function waitsForResume(): Pick<CardStory, 'now'> {
  return { now: 'temper is paused. It goes on with this card after: temper resume' };
}

export function savingHistory(worker: string): Pick<CardStory, 'now'> {
  return { now: `${worker} has ended, and temper is saving its history` };
}

export function temperStopped(why: string): Pick<CardStory, 'now' | 'next'> {
  return { now: `temper has stopped, ${why}`, next: null };
}

export function goesOnSoon(isAnswered: boolean, building: string | null): Pick<CardStory, 'now' | 'next'> {
  const goesOn = `${isAnswered ? 'temper has your answer, and goes' : 'temper goes'} on with this card`;
  const now = building === null ? goesOn : `${goesOn} after ${building}, which is being built`;
  return { now, next: 'temper goes on where it stopped' };
}

export function runsTheGates(): Pick<CardStory, 'now' | 'next'> {
  return { now: 'the team is done, and temper runs the gates', next: THE_USER_MERGES };
}

export function looksAtMain(main: string): Pick<CardStory, 'now' | 'next'> {
  const now = `a gate failed, and temper runs the gates on ${main} to see whether it fails there too`;
  return { now, next: FIX_UNLESS_MAIN_FAILS };
}

export function waitsForMain(check: string, main: string): Pick<CardStory, 'now' | 'next'> {
  const now = `the check ${check} failed on the pull request, and temper waits for the same check on ${main}`;
  return { now, next: FIX_UNLESS_MAIN_FAILS };
}

export function waitsForChecks(prUrl: string): Pick<CardStory, 'now' | 'next' | 'prUrl' | 'isTooEarlyToMerge'> {
  const now = 'the pull request is ready, and temper waits for its checks';
  return { now, next: THE_USER_MERGES, prUrl, isTooEarlyToMerge: false };
}

export function readyToMerge(): Pick<CardStory, 'now' | 'next'> {
  return { now: 'the pull request is ready to merge', next: THE_USER_MERGES };
}

export function whyBackToTeam(work: WorkForTeam): string {
  return work.kind === 'commented' ? 'there are new comments on the pull request' : WHAT_BROKE[work.failure.reason];
}

export function goesBackToTeam(work: WorkForTeam, next: Step): Pick<CardStory, 'now' | 'next'> {
  return { now: `${whyBackToTeam(work)}${promiseOf(work, next)}`, next: turnInWords(next) };
}

// Why the card is where it is, from its last event. Never what a role or a person wrote.
export function becauseOf(events: readonly CardEvent[]): string {
  const last = events.at(-1);
  if (last === undefined) return 'temper has claimed the card';
  switch (last.kind) {
    case 'round':
      return `${workerInWords(last.handoff)} ${outcomeInWords(last.handoff)}`;
    case 'asked':
      return `${workerInWords(last.handoff)} has a question for ${partyInWords(last.handoff.to)}`;
    case 'answered':
      return `${workerInWords(last.handoff)} has answered`;
    case 'landing-failed':
    case 'commented':
      return whyBackToTeam(last);
    default:
      return WHY_AFTER[last.kind];
  }
}

function outcomeInWords(handoff: DoneHandoff): string {
  if (!isFailing(handoff)) return 'has finished';
  const ids = blockingIn(handoff.findings).map(({ id }) => id);
  return `found ${ids.join(', ') || 'something that fails'}`;
}

function promiseOf({ kind }: WorkForTeam, next: Step): string {
  if (kind === 'commented') return ', and the team will read them';
  return next.kind === 'ask-user' ? '' : ', and temper will fix it';
}

export function pullRequestEnded(state: 'merged' | 'closed'): Pick<CardStory, 'now' | 'next' | 'isTooEarlyToMerge'> {
  const isTooEarlyToMerge = false;
  if (state === 'closed') return { ...temperStopped('as its pull request was closed'), isTooEarlyToMerge };
  return { now: 'the pull request is merged', next: null, isTooEarlyToMerge };
}

export function waitsFor(what: string, reason: string): string {
  return `temper waits for ${what}, and tries again at every poll: ${reason}`;
}

export function roleStarts(
  { steps, notes }: CardStory,
  { at, worker, step, note, links, missing, next }: RoleStart,
): Partial<CardStory> {
  const start = `${atLineStart(worker)} starts, on ${step.model}: ${step.reason}`;
  return {
    ...atWork(worker),
    next,
    steps: [...steps, plainStep(at, start), ...missingSteps(at, missing)],
    notes: [...notes, { at, to: worker, text: note, links }],
  };
}

export function roleNotStarted(
  { steps, reports }: CardStory,
  {
    at,
    worker,
    what,
    keys,
    next,
  }: { at: number; worker: string; what: string; keys: readonly KeyRecord[]; next: string | null },
): Partial<CardStory> {
  const ending = [`it ${what}`, keysLine(keys)];
  return {
    ...waitingFor(next),
    steps: [...steps, plainStep(at, `${atLineStart(worker)} ${what}`)],
    reports: [...reports, { at, from: worker, text: null, ending, links: [] }],
  };
}

export function roleEnded(
  { steps, reports }: CardStory,
  { at, worker, sessionId, end, cost, report, ending, links, missing, next }: RoleEnd,
): Partial<CardStory> {
  return {
    ...waitingFor(next),
    steps: [...steps, { at, text: end, cost }, ...missingSteps(at, missing)],
    reports: [...reports, { at, from: worker, sessionId, text: report, ending, links }],
  };
}

// The role that was looked at is still at work, so what is next stays. `verdict` must be redacted already: escaping its
// markup can hide a secret.
export function lookEnded(
  { steps, notes, reports, investigations: before }: CardStory,
  look: LookOnCard,
): Pick<CardStory, 'steps' | 'notes' | 'reports' | 'investigations'> {
  const { ticket, at, worker, quietMinutes, verdict, metOutage, session } = look;
  const investigations = withInvestigation(ticket, before, look);
  const cause = asPlainText(cutTo(LONGEST_ERROR, verdict.cause));
  const text = `The Investigator looked at ${worker}, quiet for ${minutesInWords(quietMinutes)}: ${verdict.result}, ${cause}`;
  if (session === null) return { steps: [...steps, plainStep(at, text)], notes, reports, investigations };
  const { sessionId, endedAt, cost, note, noteLinks, report, ending, links, missing } = session;
  const investigator = `the Investigator, about ${worker}`;
  const step = { at: endedAt, text, cost };
  const lookSteps = metOutage
    ? withOutage(steps, step, { worker, quietSince: at - quietMinutes * MINUTE })
    : [...steps, step];
  return {
    steps: [...lookSteps, ...missingSteps(endedAt, missing)],
    notes: [...notes, { at, to: investigator, text: note, links: noteLinks }],
    reports: [...reports, { at: endedAt, from: investigator, sessionId, text: report, ending, links }],
    investigations,
  };
}

// An outage can last for hours, and would else fill STATUS with a step for each look.
function withOutage(
  steps: CardStory['steps'],
  newest: CardStory['steps'][number],
  { worker, quietSince }: { worker: string; quietSince: number },
): CardStory['steps'] {
  const last = steps.at(-1);
  const cost = last?.outage?.worker === worker && quietSince <= last.at ? sumOf(last.cost, newest.cost) : null;
  if (!last?.outage || cost === null) return [...steps, { ...newest, outage: { worker, looks: 1 } }];
  const looks = last.outage.looks + 1;
  const text = `${newest.text}. ${looks} looks in a row met this outage`;
  return [...steps.slice(0, -1), { ...newest, text, cost, outage: { worker, looks } }];
}

// Null when one step can't show both.
function sumOf(one: StepCost, other: StepCost): StepCost | null {
  if (typeof one === 'number' && typeof other === 'number') return one + other;
  if (one === 'none' || one === other) return other;
  return other === 'none' ? one : null;
}

export function temperDid({ steps }: CardStory, at: number, text: string, next: string): Partial<CardStory> {
  return { ...waitingFor(next), steps: [...steps, plainStep(at, text)] };
}

export function alsoTold({ steps }: CardStory, at: number, texts: readonly string[]): Pick<CardStory, 'steps'> {
  return { steps: [...steps, ...texts.map((text) => plainStep(at, text))] };
}

// STATUS remembers by itself what is told once, also after a new start.
export function isTold({ steps }: CardStory, text: string): boolean {
  return steps.some((step) => step.text === text);
}

// `missing` must be redacted already: escaping its markup can hide a secret.
export function missingSteps(at: number, missing: readonly Missing[]): CardStory['steps'] {
  return missing.map((file) => plainStep(at, asPlainText(missingInWords(file))));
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
