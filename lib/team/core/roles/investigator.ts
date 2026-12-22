import { itemsOf } from '../handoff-lines.ts';
import type { DoneHandoff, Fields, HandoffFacts, KeyRule, Note, NoteHeader, RoleContext, RoleSpec } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';
import { askWhen } from './field-checks.ts';

export type NoteToInvestigate = Extract<Note, { reason: 'investigate' }>;
export type Report = {
  path: 'broken-tool' | 'product-fault' | 'decision';
  affectsEveryCard: boolean;
  cause: string;
  evidence: string[];
};
export type Look = { state: 'moving' | 'not-moving' | 'stuck'; cause: string };

const CAUSE: KeyRule = { key: 'cause', shape: 'value', required: true };
const EVIDENCE: KeyRule = { key: 'evidence', shape: 'list', required: true, proof: 'any', allowsLocations: true };

const ROOT_CAUSE_KEYS: readonly KeyRule[] = [
  CAUSE,
  { key: 'reproduce', shape: 'value', required: true, proof: 'fail' },
  EVIDENCE,
  { key: 'structure', shape: 'value', required: true, choices: ['yes', 'no'] },
];

const TOOL_PATH = 'A';
const PRODUCT_PATH = 'B';
const DECISION_PATH = 'C';
const PATH: KeyRule = {
  key: 'path',
  shape: 'value',
  required: true,
  choices: [TOOL_PATH, PRODUCT_PATH, DECISION_PATH],
};
const PATHS: Record<string, Report['path']> = { [TOOL_PATH]: 'broken-tool', [PRODUCT_PATH]: 'product-fault' };

const EVERY_CARD = 'every card';
const AFFECTS: KeyRule = { key: 'affects', shape: 'value', required: true, choices: ['this card', EVERY_CARD] };

const INVESTIGATE_KEYS: readonly KeyRule[] = [PATH, AFFECTS, askWhen(PATH.key, DECISION_PATH), CAUSE, EVIDENCE];

const WORKING = 'working';
const PROGRESS = 'progress';
const HAS_PROGRESS = 'yes';
const LOOK: KeyRule = { key: 'look', shape: 'value', required: true, choices: [WORKING, 'stuck'] };

const QUIET_SESSION_KEYS: readonly KeyRule[] = [
  LOOK,
  {
    key: PROGRESS,
    shape: 'value',
    required: { key: LOOK.key, values: [WORKING] },
    choices: [HAS_PROGRESS, 'no'],
  },
  CAUSE,
  EVIDENCE,
];

function keys({ note }: RoleContext): readonly KeyRule[] {
  if (note?.reason === 'root-cause') return ROOT_CAUSE_KEYS;
  return note?.reason === 'quiet-session' ? QUIET_SESSION_KEYS : INVESTIGATE_KEYS;
}

export function isInvestigation(note: Note | null): note is NoteToInvestigate {
  return note?.reason === 'investigate';
}

export function reportOf({ fields }: DoneHandoff): Report {
  return {
    path: PATHS[String(fields[PATH.key])] ?? 'decision',
    affectsEveryCard: fields[AFFECTS.key] === EVERY_CARD,
    cause: causeOf(fields),
    evidence: itemsOf(fields[EVIDENCE.key]),
  };
}

export function lookOf({ fields }: DoneHandoff): Look {
  const cause = causeOf(fields);
  if (fields[LOOK.key] !== WORKING) return { state: 'stuck', cause };
  return { state: fields[PROGRESS] === HAS_PROGRESS ? 'moving' : 'not-moving', cause };
}

function causeOf(fields: Fields): string {
  return itemsOf(fields[CAUSE.key]).join(' ');
}

const bugFacts: HandoffFacts = { ...STORY_FACTS, cardType: 'bug', designFiles: null, changedFiles: [] };

const noteHeader: NoteHeader = {
  from: 'watcher',
  to: 'investigator',
  about: { role: null, task: 'card', round: 1 },
};

const aboutTheEngineer: NoteHeader = { ...noteHeader, about: { role: 'engineer', task: 2, round: 1 } };

const rootCauseHandoff = [
  'from: investigator',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Found the cause of the split column: toCsv never quotes a field.',
  'cause: toCsv joins fields with a comma and never quotes them',
  'reproduce: node --test test/export-csv.test.ts — 1 fail, two columns became three',
  'evidence:',
  '- lib/export/csv.ts:12 — the fields are joined as they are',
  '- git log --oneline -1 -- lib/export/csv.ts — unchanged since the export was added',
  'structure: no',
  'done',
  '',
].join('\n');

const investigateHandoff = [
  'from: investigator',
  'to: watcher',
  'about: engineer, task 2, round 1',
  'summary: The typecheck gate fails on every card, because it runs before the dependencies are installed.',
  'path: B',
  'affects: every card',
  'cause: the gate runs before the dependencies are installed',
  'evidence:',
  '- pnpm typecheck — tsc: command not found',
  'done',
  '',
].join('\n');

const lookHandoff = [
  'from: investigator',
  'to: watcher',
  'about: engineer, task 2, round 1',
  'summary: Looked at the Engineer, who is still running but has not moved since the last look.',
  'look: working',
  'progress: no',
  'cause: still on test 140 of 800, the same as the last look',
  'evidence:',
  '- tail -n 5 /tmp/import-test.log — the last line is still test 140 of 800',
  '- ps -o etime,pcpu -p 4121 — running for 46 minutes at 0% CPU',
  'done',
  '',
].join('\n');

const quietFacts: HandoffFacts = {
  ...STORY_FACTS,
  changedFiles: [],
  note: {
    ...aboutTheEngineer,
    reason: 'quiet-session',
    quietMinutes: 15,
    runningNow: 'node --test test/import.test.ts, for 45 minutes',
    log: '~/.claude/projects/export-csv/3f2a.jsonl',
    lastLook: 'on test 140 of 800',
  },
};

export const investigator: RoleSpec = {
  role: 'investigator',
  skills: ['superpowers:systematic-debugging'],
  findingPrefix: null,
  keys,
  validate: (_handoff, { changedFiles }) => (changedFiles.length === 0 ? null : 'the investigator commits nothing'),
  examples: [
    {
      task: 'card',
      round: 1,
      text: rootCauseHandoff,
      facts: { ...bugFacts, note: { ...noteHeader, reason: 'root-cause' } },
    },
    {
      task: 'card',
      round: 1,
      text: investigateHandoff,
      facts: {
        ...bugFacts,
        note: { ...aboutTheEngineer, reason: 'investigate', problem: 'the typecheck gate fails on every card' },
      },
    },
    { task: 'card', round: 1, text: lookHandoff, facts: quietFacts },
  ],
};
