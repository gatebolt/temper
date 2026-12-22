import { blockingIn } from '../roles/field-checks.ts';
import { qaFailures } from '../roles/qa.ts';
import type { About, DoneHandoff, Finding, Note, NoteHeader, QaLevel, Role } from '../types.ts';
import { hasWorkedSince, isBlocking, lastOf } from './card-history.ts';
import type { CardFacts, ChangeRequest, LandingFailure } from './types.ts';

type NonEmpty<T> = [T, ...T[]];
export type NoteForRound = (round: number) => Note | null;

const QA_LEVEL: QaLevel = 1;

const CARD_FINDINGS_REASON = { 'tech-writer': 'docs-blocking', check: 'check-blocking' } as const;
type CardJudge = keyof typeof CARD_FINDINGS_REASON;

export const NO_NOTE: NoteForRound = () => null;

export const rootCauseNote: NoteForRound = (round) => ({
  from: 'watcher',
  to: 'investigator',
  about: wholeCard(round),
  reason: 'root-cause',
});

export function blockingFindings({ findings }: DoneHandoff): NonEmpty<Finding> | null {
  return nonEmpty(blockingIn(findings));
}

export function failedCriteria({ fields }: DoneHandoff): NonEmpty<string> | null {
  return nonEmpty(qaFailures(fields).product);
}

export function failedDocs({ fields }: DoneHandoff): NonEmpty<string> | null {
  return nonEmpty(qaFailures(fields).docs);
}

export function reviewNote(
  review: DoneHandoff,
  to: 'engineer' | 'reviewer',
  findings: NonEmpty<Finding> | null,
): NoteForRound {
  const { task, round: reviewedRound } = review;
  return (round) =>
    findings && {
      from: 'reviewer',
      to,
      about: { role: 'engineer', task, round },
      reason: 'review-blocking',
      task,
      round: reviewedRound,
      findings,
    };
}

export function cardFindingsNote(from: CardJudge, to: Role, findings: NonEmpty<Finding> | null): NoteForRound {
  return (round) => findings && { from, to, about: wholeCard(round), reason: CARD_FINDINGS_REASON[from], findings };
}

export function qaFailedNote(to: Role, failures: NonEmpty<string>): NoteForRound {
  return (round) => ({ from: 'qa', to, about: wholeCard(round), reason: 'qa-failed', level: QA_LEVEL, failures });
}

export function landingNote(event: LandingFailure, to: Role): NoteForRound {
  return (round) => {
    const header: NoteHeader = { from: 'watcher', to, about: wholeCard(round) };
    switch (event.kind) {
      case 'conflict':
        return { ...header, reason: event.kind, files: event.files };
      case 'land-failed':
        return { ...header, reason: event.kind, detail: event.detail };
      case 'ci-failed':
        return { ...header, reason: event.kind, log: event.log };
    }
  };
}

export function changesNote([first, ...rest]: NonEmpty<ChangeRequest>, to: Role): NoteForRound {
  const changes: NonEmpty<string> = [first.text, ...rest.map(({ text }) => text)];
  return (round) => ({ from: 'user', to, about: wholeCard(round), reason: 'changes-requested', changes });
}

const qaLevelNote: NoteForRound = (round) => ({
  from: 'watcher',
  to: 'qa',
  about: wholeCard(round),
  reason: 'qa-level',
  level: QA_LEVEL,
});

export function ownReviewNote(lastReview: DoneHandoff | undefined): NoteForRound {
  return lastReview === undefined ? NO_NOTE : reviewNote(lastReview, 'reviewer', findingsToAnswer(lastReview));
}

export function ownFindingsNote(judge: CardJudge, last: DoneHandoff | undefined): NoteForRound {
  return last === undefined ? NO_NOTE : cardFindingsNote(judge, judge, findingsToAnswer(last));
}

export function techWriterNote({ handoffs }: CardFacts): NoteForRound {
  const qa = lastOf(handoffs, 'qa', 'card');
  const failures = qa === null || hasWorkedSince(handoffs, qa, ['tech-writer']) ? null : failedDocs(qa.handoff);
  if (failures !== null) return qaFailedNote('tech-writer', failures);
  return ownFindingsNote('tech-writer', lastOf(handoffs, 'tech-writer', 'card')?.handoff);
}

function findingsToAnswer(last: DoneHandoff): NonEmpty<Finding> | null {
  return isBlocking(last) ? nonEmpty(last.findings) : null;
}

export function ownQaNote(lastQa: DoneHandoff | undefined): NoteForRound {
  if (lastQa === undefined) return qaLevelNote;
  const { product, docs } = qaFailures(lastQa.fields);
  const failures = nonEmpty([...product, ...docs]);
  return failures === null ? qaLevelNote : qaFailedNote('qa', failures);
}

function wholeCard(round: number): About {
  return { role: null, task: 'card', round };
}

function nonEmpty<T>([first, ...rest]: readonly T[]): NonEmpty<T> | null {
  return first === undefined ? null : [first, ...rest];
}
