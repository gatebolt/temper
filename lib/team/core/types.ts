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
export type CardType = 'story' | 'improvement' | 'bug' | 'chore' | 'spike';
export type Model = 'Haiku' | 'Sonnet' | 'Opus';
export type QaLevel = 1 | 2 | 3;
export type HandoffName = { task: TaskRef; role: Role; round: number; sessionId: string };
export type Fields = Record<string, string | string[]>;
export type CommandProof = { key: string; command: string; mustExit: 'fail' | 'pass' | 'any' };
export type BlockingFinding = { id: string; severity: 'blocking'; location: string; text: string };
export type MinorFinding = { id: string; severity: 'minor'; location: null; text: string };
export type Finding = BlockingFinding | MinorFinding;
export type Note =
  | { reason: 'review-blocking'; task: number; round: number; findings: [Finding, ...Finding[]] }
  | { reason: 'docs-blocking'; findings: [Finding, ...Finding[]] }
  | { reason: 'qa-failed'; level: QaLevel; failures: [string, ...string[]] }
  | { reason: 'check-blocking'; findings: [Finding, ...Finding[]] }
  | { reason: 'land-failed'; detail: string }
  | { reason: 'ci-failed'; log: string }
  | { reason: 'conflict'; files: [string, ...string[]] }
  | { reason: 'answer'; text: string }
  | { reason: 'qa-level'; level: QaLevel }
  | { reason: 'wip-saved'; commit: string }
  | { reason: 'root-cause' }
  | { reason: 'investigate'; about: string }
  | { reason: 'question'; from: Role; question: string };
export type PreviousAnswer = { id: string; status: 'fixed' | 'still'; text: string };
export type DoneHandoff = HandoffName & {
  kind: 'done';
  fields: Fields;
  proof: CommandProof[];
  findings: Finding[];
  previous: PreviousAnswer[];
};
export type StuckHandoff = HandoffName & { kind: 'stuck'; command: string; error: string; commit: string | null };
export type QuestionHandoff = HandoffName & { kind: 'question'; questions: string[] };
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
export type KeyRule = {
  key: string;
  shape: 'value' | 'list' | 'value-or-list';
  required: boolean;
  valueFormat?: TextFormat;
  itemFormat?: TextFormat;
  choices?: readonly string[];
  proof?: CommandProof['mustExit'];
  proofWhen?: { key: string; value: string; proof: CommandProof['mustExit'] };
  allowsLocations?: boolean;
};
export type RoleSpec = {
  role: Role;
  skills: readonly string[];
  findingPrefix: 'R' | 'C' | 'W' | null;
  keys: (context: RoleContext) => readonly KeyRule[];
  validate: (handoff: DoneHandoff, facts: HandoffFacts) => string | null;
  examples: readonly { text: string; facts: HandoffFacts }[];
};
export type NoteFile = { note: null; notePath: null } | { note: Note; notePath: string };
export type RoleInput =
  | { role: 'reviewer'; engineerHandoff: string; reviewRange: ReviewRange }
  | { role: Exclude<Role, 'reviewer'>; engineerHandoff: null; reviewRange: null };
export type Invocation = Pick<HandoffFacts, 'cardType' | 'gates'> &
  NoteFile &
  RoleInput & {
    ticket: string;
    slug: string;
    task: TaskRef;
    round: number;
    sessionId: string;
    base: string;
  };
