import { findingLine } from '../findings.ts';
import { itemsOf } from '../handoff-lines.ts';
import { atLineStart, roleAtWork, taskText, workerInWords } from '../parties.ts';
import { OUTSIDE_DESIGN, SENT_UP_LINE_START } from '../roles/engineer.ts';
import { NEW_CARD } from '../retry-note.ts';
import { unansweredIn } from '../roles/docs-answers.ts';
import { blockingIn } from '../roles/field-checks.ts';
import { qaFailures } from '../roles/qa.ts';
import type {
  About,
  Decision,
  DocsCriterion,
  DoneHandoff,
  Finding,
  HandoffName,
  Note,
  NoteHeader,
  PieceOfCard,
  PrComment,
  QaLevel,
  Role,
  TaskRef,
} from '../types.ts';
import { requestedChange, type CommentReader, type PlacedChanges } from './comment-round.ts';
import { isLater, type AcceptedRound, type FailedWork, type LandingFailure } from './history.ts';
import { failuresIn, findingsStillOpen, judgeInWords, waitsForArchitect, type Judge, type Streak } from './loops.ts';

const QA_LEVEL: QaLevel = 1;
// A criterion that fails QA, or a branch that cannot land, is always work of this card.
const FINDS_MOVABLE_WORK: readonly Judge[] = ['reviewer', 'tech-writer', 'check'];

// A log is kept for its end, where the error is.
export type Tried = { text: string; log: string | null };
type Fixer = Pick<HandoffName, 'role' | 'task' | 'round'>;
export type AskUser = {
  kind: 'ask-user';
  what: string;
  tried: readonly [Tried, ...Tried[]];
  needsCode: boolean;
};
type RedCi = Extract<LandingFailure, { reason: 'ci-failed' }>;

export function fixNote(
  failed: FailedWork,
  to: 'engineer' | 'tech-writer',
  round: number,
  ofTechWriter: readonly string[],
): Note {
  if (failed.kind === 'landing-failed') return landingNote(failed.failure, to, round);
  const { handoff } = failed;
  if (handoff.role === 'qa') return qaFailedNote(to, qaFailures(handoff, ofTechWriter).product, [], round);
  return findingsNote(handoff, to, blockingIn(handoff.findings), round);
}

export function ownFindingsNote(last: DoneHandoff, round: number): Note | null {
  return last.findings.length === 0 ? null : findingsNote(last, last.role, last.findings, round);
}

export function docsFailedNote(failures: readonly string[], last: DoneHandoff, round: number): Note {
  return qaFailedNote('tech-writer', failures, last.findings, round);
}

export function qaLevelNote(round: number): Note {
  return { from: 'watcher', to: 'qa', about: workOf('card', round), reason: 'qa-level', level: QA_LEVEL };
}

export function commentsNote(comments: readonly PrComment[], to: CommentReader, round: number): Note {
  const numbered = comments.map((comment, index) => requestedChange(comment, { n: index + 1, decided: null }));
  const header: NoteHeader = { from: 'user', to, about: workOf('card', round) };
  return { ...header, reason: 'changes-requested', comments: atLeastOne(numbered) };
}

export function changesNote({ changes }: PlacedChanges, round: number): Note {
  const header: NoteHeader = { from: 'tech-lead', to: 'engineer', about: workOf('card', round) };
  return { ...header, reason: 'changes-requested', comments: changes };
}

export function planPieceNote({ name, criteria, ticket }: PieceOfCard, round: number): Note {
  const header: NoteHeader = { from: 'watcher', to: 'tech-lead', about: workOf('card', round) };
  return { ...header, reason: 'plan-piece', name, criteria: atLeastOne(criteria), ticket };
}

export function decisionNeededNote(
  streak: Streak,
  decider: Role,
  fixer: Fixer,
  docsCriteria: readonly DocsCriterion[],
): Note {
  const newestSentUp = streak.sentUp.at(-1);
  const sentUp = newestSentUp === undefined ? [] : sentUpLines(newestSentUp.round);
  const header: NoteHeader = { from: 'watcher', to: decider, about: fixOf(fixer) };
  return {
    ...header,
    reason: 'decision-needed',
    mayMakeCard: waitsForArchitect(streak) && isMovable(streak, docsCriteria),
    why: whyDecide(streak),
    open: atLeastOne([...sentUp, ...openLines(streak.last.event)]),
  };
}

// What keeps the Tech writer from a criterion of theirs is part of this card, so it cannot move to a new one.
function isMovable({ judge, last }: Streak, docsCriteria: readonly DocsCriterion[]): boolean {
  if (!FINDS_MOVABLE_WORK.includes(judge)) return false;
  if (judge !== 'tech-writer' || last.event.kind !== 'round') return true;
  return unansweredIn(last.event.handoff, docsCriteria).length === 0;
}

export function decisionFor(streak: Streak, fixer: Fixer): Decision | null {
  if (streak.decision === null) return null;
  const { role, fields } = streak.decision.round.handoff;
  const answer = String(fields.answer);
  const newCard = fields[NEW_CARD] === undefined ? null : String(fields[NEW_CARD]);
  return {
    reason: 'decision',
    from: role,
    to: fixer.role,
    about: fixOf(fixer),
    why: whyDecide(streak),
    answer,
    newCard,
  };
}

export function whatFailedAgain(streak: Streak): string {
  if (waitsForArchitect(streak)) {
    return `${atLineStart(whyDecide(streak))}, ${streak.sentUp.length > 1 ? 'again after' : 'after'} a decision`;
  }
  const failures = atLineStart(failuresInWords(streak));
  return streak.decision === null ? failures : `${failures}, the last time after a decision`;
}

export function whatWasTriedIn(streak: Streak): [Tried, ...Tried[]] {
  const { earlier, last, decision, sentUp } = streak;
  const failures = [...earlier, last].map(({ at, event }) => ({ at, tried: failedTry(event) }));
  const decided =
    decision === null ? [] : [{ at: decision.at, tried: withoutLog(decisionInWords(decision.round.handoff)) }];
  const sentUpAgain = sentUp
    .filter((sent) => isLater(sent, decision))
    .map(({ at, round }) => ({ at, tried: withoutLog(sentUpInWords(round)) }));
  const inOrder = [...failures, ...decided, ...sentUpAgain].sort((one, other) => one.at - other.at);
  return atLeastOne(inOrder.map(({ tried }) => tried));
}

function withoutLog(text: string): Tried {
  return { text, log: null };
}

function sentUpInWords(round: AcceptedRound): string {
  return `${roleAtWork(round.handoff)}:\n${sentUpLines(round).join('\n')}`;
}

function sentUpLines({ handoff }: AcceptedRound): string[] {
  return itemsOf(handoff.fields[OUTSIDE_DESIGN.key]).map((item) => `${SENT_UP_LINE_START} ${item}`);
}

function whyDecide(streak: Streak): string {
  const sentUp = streak.sentUp.at(-1);
  if (sentUp !== undefined) return `${workerInWords(sentUp.round.handoff)} needs a file outside the design`;
  const stillOpen = findingsStillOpen(streak);
  const failures = failuresInWords(streak);
  return stillOpen.length === 0 ? failures : `${failures}, with ${stillOpen.join(', ')} still open`;
}

function failuresInWords(streak: Streak): string {
  const { judge, task } = streak;
  const failed = judge === 'qa' || judge === 'landing' ? 'has failed' : 'has blocked';
  return `${judgeInWords(judge)} ${failed} ${failuresIn(streak)} times in a row on ${taskText(task)}`;
}

export function failedTry(failed: FailedWork): Tried {
  if (failed.kind === 'landing-failed') {
    const { failure } = failed;
    if (failure.reason === 'ci-failed') return { text: redChecks(failure), log: failure.log };
    return { text: landingLines(failure).join('\n'), log: null };
  }
  return { text: `${roleAtWork(failed.handoff)}:\n${openLines(failed).join('\n')}`, log: null };
}

function redChecks({ commit, checks }: RedCi): string {
  return `CI failed on commit ${commit}: ${checks.join(', ')}`;
}

function decisionInWords(handoff: DoneHandoff): string {
  return `${roleAtWork(handoff)} decided:\n${String(handoff.fields.answer)}`;
}

function openLines(failed: FailedWork): string[] {
  if (failed.kind === 'landing-failed') return landingLines(failed.failure);
  const { handoff } = failed;
  if (handoff.role !== 'qa') return blockingIn(handoff.findings).map(findingLine);
  const { product, docs } = qaFailures(handoff, []);
  return [...product, ...docs];
}

function landingLines(failure: LandingFailure): string[] {
  switch (failure.reason) {
    case 'land-failed':
      return [`landing failed: ${failure.detail}`];
    case 'ci-failed':
      return [`${redChecks(failure)}\n${failure.log}`];
    case 'conflict':
      return failure.files.map((file) => `conflict in ${file}`);
  }
}

function fixOf({ role, task, round }: Fixer): About {
  return { role, task, round };
}

function findingsNote(judged: DoneHandoff, to: Role, listed: readonly Finding[], round: number): Note {
  const { role, task } = judged;
  const header: NoteHeader = { from: role, to, about: workOf(task, round) };
  const findings = atLeastOne(listed);
  switch (role) {
    case 'reviewer':
      return { ...header, reason: 'review-blocking', task, round: judged.round, findings };
    case 'tech-writer':
      return { ...header, reason: 'docs-blocking', findings };
    case 'check':
      return { ...header, reason: 'check-blocking', findings };
    default:
      throw new Error(`the role ${role} does not judge work, but its report has findings`);
  }
}

function qaFailedNote(to: Role, failures: readonly string[], findings: Finding[], round: number): Note {
  const header: NoteHeader = { from: 'qa', to, about: workOf('card', round) };
  return { ...header, reason: 'qa-failed', level: QA_LEVEL, failures: atLeastOne(failures), findings };
}

function landingNote(failure: LandingFailure, to: Role, round: number): Note {
  const header: NoteHeader = { from: 'watcher', to, about: workOf('card', round) };
  switch (failure.reason) {
    case 'land-failed':
      return { ...header, reason: failure.reason, detail: failure.detail };
    case 'ci-failed':
      return { ...header, reason: failure.reason, checks: failure.checks, log: failure.log };
    case 'conflict':
      return { ...header, reason: failure.reason, files: failure.files };
  }
}

function workOf(task: TaskRef, round: number): NoteHeader['about'] {
  return { role: null, task, round };
}

function atLeastOne<T>([first, ...rest]: readonly T[]): [T, ...T[]] {
  if (first === undefined) throw new Error('a note with a list must have something in it');
  return [first, ...rest];
}
