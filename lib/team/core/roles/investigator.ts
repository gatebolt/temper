import type { HandoffFacts, KeyRule, RoleContext, RoleSpec } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';
import { askWhen } from './field-checks.ts';

const CAUSE: KeyRule = { key: 'cause', shape: 'value', required: true };
const EVIDENCE: KeyRule = { key: 'evidence', shape: 'list', required: true, proof: 'any', allowsLocations: true };

const ROOT_CAUSE_KEYS: readonly KeyRule[] = [
  CAUSE,
  { key: 'reproduce', shape: 'value', required: true, proof: 'fail' },
  EVIDENCE,
  { key: 'structure', shape: 'value', required: true, choices: ['yes', 'no'] },
];

const PATH: KeyRule = { key: 'path', shape: 'value', required: true, choices: ['A', 'B', 'C'] };

const INVESTIGATE_KEYS: readonly KeyRule[] = [
  PATH,
  askWhen(PATH.key, 'C'),
  { key: 'affects', shape: 'value', required: true, choices: ['this card', 'every card'] },
  CAUSE,
  EVIDENCE,
];

const LOOK: KeyRule = { key: 'look', shape: 'value', required: true, choices: ['working', 'stuck'] };

const PROGRESS: KeyRule = {
  key: 'progress',
  shape: 'value',
  required: { key: LOOK.key, values: ['working'] },
  choices: ['yes', 'no'],
};

const QUIET_SESSION_KEYS: readonly KeyRule[] = [LOOK, PROGRESS, CAUSE, EVIDENCE];

function keys({ note }: RoleContext): readonly KeyRule[] {
  if (note?.reason === 'quiet-session') return QUIET_SESSION_KEYS;
  return note?.reason === 'root-cause' ? ROOT_CAUSE_KEYS : INVESTIGATE_KEYS;
}

const fromWatcher = { from: 'watcher', to: 'investigator', about: { role: null, task: 'card', round: 1 } } as const;

const bugFacts: HandoffFacts = {
  ...STORY_FACTS,
  cardType: 'bug',
  designFiles: null,
  changedFiles: [],
  committedFiles: [],
  changedByCardAndBase: [],
};

const rootCauseHandoff = [
  'from: investigator',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Found that toCsv never quotes a field; the structure can stay as it is.',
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
  'about: the whole card, round 1',
  'summary: Every card fails the typecheck gate, because its dependencies are not installed first.',
  'path: B',
  'affects: every card',
  'cause: the gate runs before the dependencies are installed',
  'evidence:',
  '- pnpm typecheck — tsc: command not found',
  'done',
  '',
].join('\n');

const quietSessionHandoff = [
  'from: investigator',
  'to: watcher',
  'about: engineer, task 2, round 1',
  'summary: The Engineer is quiet because the import test is still running, and it has got further.',
  'look: working',
  'progress: yes',
  'cause: the import test reads a large fixture one row at a time',
  'evidence:',
  '- ps -o pid,time,command -ax — the test has 13 minutes of processor time, up from 6 at the last look',
  '- test/import.test.ts:8 — the fixture has 200000 rows',
  'done',
  '',
].join('\n');

export const investigator: RoleSpec = {
  role: 'investigator',
  skills: ['superpowers:systematic-debugging'],
  findingPrefix: null,
  keys,
  validate: () => null,
  examples: [
    {
      text: rootCauseHandoff,
      facts: { ...bugFacts, note: { ...fromWatcher, reason: 'root-cause' } },
      task: 'card',
      round: 1,
    },
    {
      text: investigateHandoff,
      facts: {
        ...bugFacts,
        note: { ...fromWatcher, reason: 'investigate', problem: 'the typecheck gate fails on every card' },
      },
      task: 'card',
      round: 1,
    },
    {
      text: quietSessionHandoff,
      facts: {
        ...bugFacts,
        note: {
          ...fromWatcher,
          about: { role: 'engineer', task: 2, round: 1 },
          reason: 'quiet-session',
          quietMinutes: 15,
          runningNow: 'node --test test/import.test.ts, for 14 minutes',
          log: '~/.claude/projects/export-csv/3f2a.jsonl',
          worktree: '~/.local/share/temper-watch/repos/o/app/.claude/worktrees/kan-1-export-csv',
          lastLook: 'working, the test had 6 minutes of processor time',
        },
      },
      task: 'card',
      round: 1,
    },
  ],
};
