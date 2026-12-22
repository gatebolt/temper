import type { Note } from './note.ts';

export const ROLES = ['researcher', 'architect', 'tech-lead', 'engineer', 'reviewer', 'tech-writer', 'qa', 'check', 'investigator'] as const;
export type Role = (typeof ROLES)[number];
export type TaskRef = number | 'card';
export type CardType = 'story' | 'improvement' | 'bug' | 'chore' | 'spike';
export type Model = 'Haiku' | 'Sonnet' | 'Opus';
export type QaLevel = 1 | 2 | 3;
export type HandoffName = { task: TaskRef; role: Role; round: number; sessionId: string };
export type Fields = Record<string, string | string[]>;
export type CommandProof = { key: string; command: string; mustExit: 'fail' | 'pass' | 'any' };
export type Finding = { id: string; severity: 'blocking' | 'minor'; location: string | null; text: string };
export type PreviousAnswer = { id: string; status: 'fixed' | 'still'; text: string };
export type DoneHandoff = HandoffName & { kind: 'done'; fields: Fields; proof: CommandProof[]; findings: Finding[]; previous: PreviousAnswer[] };
export type StuckHandoff = HandoffName & { kind: 'stuck'; command: string; error: string; commit: string | null };
export type QuestionHandoff = HandoffName & { kind: 'question'; questions: string[] };
export type Handoff = DoneHandoff | StuckHandoff | QuestionHandoff;
export type Refusal = { refused: string };
export type HandoffFacts = {
  cardType: CardType;
  criteria: string[];            // the card's acceptance criterion ids, e.g. ['C1', 'C2']
  note: Note | null;             // the note this session was started with (type from note.ts)
  designFiles: string[] | null;  // the design's paths; null when the card has no design
  changedFiles: string[];        // files this session's commits changed (for the Reviewer: the reviewed range)
  reviewRange: string | null;    // the Engineer's commits under review, '<from>..<to>'
  gates: string[];               // the repo's Gates line, split on '; '
};
export type RoleContext = Pick<HandoffFacts, 'cardType' | 'note'>;
export type KeyRule = { key: string; shape: 'value' | 'list'; required: boolean; choices?: readonly string[]; proof?: CommandProof['mustExit'] };
export type RoleSpec = {
  role: Role;
  skills: readonly string[];
  findingPrefix: 'R' | 'C' | 'W' | null;
  keys: (context: RoleContext) => readonly KeyRule[];
  check: (handoff: DoneHandoff, facts: HandoffFacts) => string | null;
  examples: readonly { text: string; facts: HandoffFacts }[];
};
