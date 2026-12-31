import type { Unavailable } from './why-ended.ts';

export const ROLES = [
  'researcher',
  'architect',
  'tech-lead',
  'engineer',
  'reviewer',
  'tech-writer',
  'qa',
  'check',
  'investigator',
] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_NAMES: Record<Role, string> = {
  researcher: 'Researcher',
  architect: 'Architect',
  'tech-lead': 'Tech lead',
  engineer: 'Engineer',
  reviewer: 'Reviewer',
  'tech-writer': 'Tech writer',
  qa: 'QA',
  check: 'Check',
  investigator: 'Investigator',
};
export type TaskRef = number | 'card';
export type DocsCriterion = { id: string; file: string; what: string };
export type CardType = 'story' | 'improvement' | 'bug' | 'chore' | 'spike' | 'project' | 'e2e' | 'comment';
export type Model = 'Haiku' | 'Sonnet' | 'Opus';
export type HandoffName = { task: TaskRef; role: Role; round: number; sessionId: string };
export type Fields = Record<string, string | string[]>;
export type CommandProof = { key: string; command: string; mustExit: 'fail' | 'pass' | 'any' };
export type BlockingFinding = { id: string; severity: 'blocking'; location: string; text: string };
export type MinorFinding = { id: string; severity: 'minor'; location: null; text: string };
export type Finding = BlockingFinding | MinorFinding;
export const PARTIES = [...ROLES, 'watcher', 'user'] as const;
export type Party = (typeof PARTIES)[number];
export type About = { role: Role | null; task: TaskRef; round: number };
export type NoteHeader = { from: Party; to: Role; about: About };
export type Questions = [string, ...string[]];
export type Criteria = readonly [string, ...string[]];
export type Note = NoteHeader &
  (
    | { reason: 'review-blocking'; task: TaskRef; round: number; findings: [Finding, ...Finding[]] }
    | { reason: 'docs-blocking'; findings: [Finding, ...Finding[]] }
    // The findings are the reader's own from its last round, if it had any.
    | { reason: 'qa-failed'; failures: [string, ...string[]]; findings: Finding[] }
    | { reason: 'check-blocking'; findings: [Finding, ...Finding[]] }
    | { reason: 'land-failed'; detail: string }
    | { reason: 'ci-failed'; checks: [string, ...string[]]; log: string }
    | { reason: 'conflict'; files: [string, ...string[]] }
    | { reason: 'wip-saved'; commit: string }
    | { reason: 'root-cause' }
    // The Tech lead finds out why, before the Investigator starts on the second try.
    | { reason: 'fix-did-not-help' }
    | { reason: 'investigate'; problem: string }
    | {
        reason: 'quiet-session';
        quietMinutes: number;
        runningNow: string | null;
        log: string;
        worktree: string; // of the role that is quiet
        lastLook: string | null;
      }
    | { reason: 'question'; questions: Questions }
    | { reason: 'decision-needed'; why: string; mayMakeCard: boolean; open: [string, ...string[]] }
    | { reason: 'changes-requested'; comments: [RequestedChange, ...RequestedChange[]] }
    // The Tech lead splits the task.
    | { reason: 'memory-full'; task: number; tokens: number | null; commits: ReviewRange | null }
    // The Tech lead plans the next piece of a split card.
    | { reason: 'plan-piece'; name: string; criteria: Criteria; ticket: string | null }
  );
export type PrComment = {
  id: string; // 'comment-12', 'review-12' or 'line-12': GitHub numbers each of its three lists by itself
  author: string;
  text: string;
  place: { file: string; line: number | null } | null; // line null: on the whole file
};
export type CommentAnswer = { n: number; kind: 'change' | 'no change' | 'unclear'; words: string }; // n counts from 1
export type RequestedChange = Omit<PrComment, 'id'> & { n: number; decided: string | null }; // decided null: the Tech lead still has to decide
export type PreviousAnswer = { id: string; status: 'fixed' | 'still'; text: string };
export type HandoffStart = HandoffName & { summary: string };
export type DoneHandoff = HandoffStart & {
  kind: 'done';
  fields: Fields;
  proof: CommandProof[];
  findings: Finding[];
  previous: PreviousAnswer[];
};
export type StuckHandoff = HandoffStart & { kind: 'stuck'; command: string; error: string; commit: string | null };
export type QuestionHandoff = HandoffStart & { kind: 'question'; to: Party; questions: string[] };
export type Handoff = DoneHandoff | StuckHandoff | QuestionHandoff;
export type UnacceptedReport = { kind: 'refused'; refused: string } | { kind: 'no-handoff' };
export type SettledResult =
  | { kind: 'accepted'; handoff: Handoff; failedGates: readonly string[] }
  | { kind: 'broken-tool'; reason: string }
  | { kind: 'died'; isCrash: boolean };
export type SessionResult = SettledResult | UnacceptedReport | { kind: 'unavailable'; why: Unavailable };
export type FailedHow = 'refused' | 'crashed' | 'stuck' | 'not-started';
export type TryAgain = { how: FailedHow; why: string };
export type FailedTry = TryAgain & { sessionId: string };
export type Refusal = { refused: string };
export type ReviewRange = `${string}..${string}`;
export type HandoffFacts = {
  slug: string;
  cardType: CardType;
  docsOnly: boolean;
  mustChangeDocs: boolean; // a docs-only chore on which no doc has changed yet
  isAfterCodeFinding: boolean; // the Tech writer's last accepted report has a blocking finding
  criteria: string[];
  note: Note | null;
  retryNotes: readonly RetryNote[]; // oldest first
  designFiles: string[] | null;
  projectDesign: string | null; // the path of the design that the ticket's project has
  // A Reviewer commits nothing, so theirs are the files of the range they reviewed.
  changedFiles: string[];
  committedFiles: string[];
  changedByCardAndBase: string[];
  reviewRange: ReviewRange | null;
  gates: string[];
};
export type RoleContext = Pick<
  HandoffFacts,
  'cardType' | 'docsOnly' | 'projectDesign' | 'note' | 'retryNotes' | 'gates'
>;
export type TextFormat = { shape: string; pattern: RegExp };
export type KeyCondition = { key: string; values: readonly string[] };
// `items`: what the key must answer.
export type KeyAbsence = { unlessGiven: readonly string[]; items?: readonly string[] };
export type KeyRule = {
  key: string;
  meaning?: string;
  shape: 'value' | 'list' | 'value-or-list';
  required: boolean | KeyCondition | KeyAbsence;
  valueFormat?: TextFormat;
  itemFormat?: TextFormat;
  choices?: readonly string[];
  proof?: CommandProof['mustExit'];
  proofWhen?: KeyCondition & { proof: CommandProof['mustExit'] };
  allowsLocations?: boolean;
};
export type RoleSpec = {
  role: Role;
  skills: readonly string[];
  findingPrefix: 'R' | 'K' | 'W' | null;
  keys: (context: RoleContext) => readonly KeyRule[];
  validate: (handoff: DoneHandoff, facts: HandoffFacts) => string | null;
  examples: readonly { text: string; facts: HandoffFacts; task: TaskRef; round: number }[];
};
export type Decision = {
  reason: 'decision';
  from: Role;
  to: Role;
  about: About;
  why: string;
  answer: string;
  newCard: string | null;
};
export type FailedTryNote = {
  reason: 'handoff-refused' | 'session-crashed' | 'session-stuck' | 'session-not-started';
  to: Role;
  about: About;
  why: string;
};
// For the fresh session of a role that goes on after a full one.
export type MemoryFullNote = {
  reason: 'memory-full';
  to: Role;
  about: About;
  tokens: number | null; // null: not known
  commits: ReviewRange | null; // null: it committed nothing
};
export type TaskSplitNote = { reason: 'task-split'; to: Role; about: About };
// Stands on every round of a task with `- Tests: none`, unless the card is a chore.
export type NoTestsPlannedNote = { reason: 'no-tests-planned'; to: Role; about: About };
// Stands on every round of the Tech writer when the plan gives them criteria.
export type DocsCriteriaNote = {
  reason: 'docs-criteria';
  to: Role;
  about: About;
  criteria: readonly DocsCriterion[];
};
export type PieceOfCard = { name: string; criteria: readonly string[]; ticket: string | null };
export type PieceInNote = PieceOfCard & { isLeftOut: boolean };
// `criteria` are all that count, whatever the card says since it was split.
export type CardSplitNote = {
  reason: 'card-split';
  to: Role;
  about: About;
  pieces: readonly PieceInNote[];
  criteria: readonly string[];
  droppedTasks: readonly number[];
};
export type RootCause = { cause: string; reproduce: string; evidence: readonly string[]; structure: 'yes' | 'no' };
// Stands on every round that plans, builds or reviews a bug.
export type RootCauseNote = { reason: 'root-cause-found'; to: Role; about: About } & RootCause;
// Stands on every round of the Architect and the Tech lead once the user took `docs-only` off.
export type LeftDocsOnlyNote = { reason: 'left-docs-only'; to: Role; about: About; open: readonly string[] };
export type RetryNote =
  | FailedTryNote
  | Decision
  | Answered
  | MemoryFullNote
  | TaskSplitNote
  | NoTestsPlannedNote
  | DocsCriteriaNote
  | CardSplitNote
  | RootCauseNote
  | LeftDocsOnlyNote;
export type Answered = {
  reason: 'answered';
  from: Party;
  to: Role;
  about: About;
  questions: Questions | null; // null: the card stopped without a question
  answer: string | null; // null: the user moved the card to Ready without one
  notes: string | null; // where the Researcher wrote what they found
};
export type NoteFile =
  | { note: null; retryNotes: readonly []; notePath: null }
  | { note: Note; retryNotes: readonly RetryNote[]; notePath: string }
  | { note: Note | null; retryNotes: readonly [...RetryNote[], RetryNote]; notePath: string };
export type ReviewInput =
  | { role: 'reviewer'; reviewRange: ReviewRange; engineerHandoff: string }
  | { role: Exclude<Role, 'reviewer'>; reviewRange: null; engineerHandoff: null };
export type Invocation = Pick<HandoffFacts, 'cardType' | 'docsOnly' | 'projectDesign' | 'gates'> &
  NoteFile &
  ReviewInput & {
    ticket: string;
    slug: string;
    task: TaskRef;
    round: number;
    sessionId: string;
    base: string;
  };
