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
export const PARTIES = [...ROLES, 'watcher', 'user'] as const;
export type Party = (typeof PARTIES)[number];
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
export type CardType = 'story' | 'improvement' | 'bug' | 'chore' | 'spike';
export const MODELS = ['Haiku', 'Sonnet', 'Opus'] as const;
export type Model = (typeof MODELS)[number];
export type QaLevel = 1 | 2 | 3;
export type HandoffName = { task: TaskRef; role: Role; round: number; sessionId: string };
export type HandoffStart = HandoffName & { summary: string };
export type Fields = Record<string, string | string[]>;
export type CommandProof = { key: string; command: string; mustExit: 'fail' | 'pass' | 'any' };
export type BlockingFinding = { id: string; severity: 'blocking'; location: string; text: string };
export type MinorFinding = { id: string; severity: 'minor'; location: null; text: string };
export type Finding = BlockingFinding | MinorFinding;
type Findings = [Finding, ...Finding[]];
export type About = { role: Role | null; task: TaskRef; round: number };
export type NoteHeader = { from: Party; to: Role; about: About };
type Fault = { reason: 'fault-found'; cause: string; evidence: string[] };
export type Note = NoteHeader &
  (
    | { reason: 'root-cause' }
    | { reason: 'investigate'; problem: string }
    | {
        reason: 'quiet-session';
        quietMinutes: number;
        runningNow: string | null;
        log: string;
        lastLook: string | null;
      }
    | Fault
    | { reason: 'question'; questions: string[] }
    | { reason: 'decision-needed'; why: string; findings: Finding[] }
    | { reason: 'review-blocking'; task: TaskRef; round: number; findings: Findings }
    | { reason: 'docs-blocking' | 'check-blocking'; findings: Findings }
    | { reason: 'qa-failed'; level: QaLevel; failures: [string, ...string[]] }
    | { reason: 'qa-level'; level: QaLevel }
    | { reason: 'changes-requested'; changes: [string, ...string[]] }
    | { reason: 'land-failed'; detail: string }
    | { reason: 'ci-failed'; log: string }
    | { reason: 'conflict'; files: [string, ...string[]] }
  );
export const ATTEMPTS = [1, 2] as const;
export type Restart = NoteHeader &
  (
    | { reason: 'answer'; questions: string[]; answer: string }
    | (Fault & { savedCommit: string | null })
    | {
        reason: 'retry' | 'handoff-refused';
        attempt: (typeof ATTEMPTS)[number];
        why: string;
        savedCommit: string | null;
      }
  );
export type PreviousAnswer = { id: string; status: 'fixed' | 'still'; text: string };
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
export type Refusal = { refused: string };
export type ReviewRange = `${string}..${string}`;
export type HandoffFacts = {
  cardType: CardType;
  criteria: string[];
  note: Note | null;
  designFiles: string[] | null;
  // A Reviewer commits nothing, so theirs are the files of the range they reviewed.
  changedFiles: string[];
  reviewRange: ReviewRange | null;
  gates: string[];
};
export type RoleContext = Pick<HandoffFacts, 'cardType' | 'note'>;
export type TextFormat = { shape: string; pattern: RegExp };
export type KeyCondition = { key: string; values: readonly string[] };
export type KeyRule = {
  key: string;
  meaning?: string;
  shape: 'value' | 'list' | 'value-or-list';
  required: boolean | KeyCondition;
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
  findingPrefix: 'R' | 'C' | 'W' | null;
  keys: (context: RoleContext) => readonly KeyRule[];
  validate: (handoff: DoneHandoff, facts: HandoffFacts) => string | null;
  examples: readonly { task: TaskRef; round: number; text: string; facts: HandoffFacts }[];
};
export type NoteFile =
  | { note: null; restarts: readonly []; notePath: null }
  | { note: Note | null; restarts: readonly Restart[]; notePath: string };
type RoleAndRange =
  { role: 'reviewer'; reviewRange: ReviewRange } | { role: Exclude<Role, 'reviewer'>; reviewRange: null };
export type Invocation = Pick<HandoffFacts, 'cardType' | 'gates'> &
  NoteFile &
  RoleAndRange & {
    ticket: string;
    slug: string;
    task: TaskRef;
    round: number;
    sessionId: string;
    base: string;
  };
