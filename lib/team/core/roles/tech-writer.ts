import { missingProblem } from '../conditional-keys.ts';
import { findingLine, FINDINGS_KEY } from '../findings.ts';
import { itemsOf } from '../handoff-lines.ts';
import { DASH, repoPath } from '../line-format.ts';
import type { BlockingFinding, DoneHandoff, Fields, HandoffFacts, KeyRule, RoleSpec, TextFormat } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';
import { blockingIn, COMMIT } from './field-checks.ts';

export const NO_DOCS: TextFormat = { shape: 'none — <why>', pattern: new RegExp(`^none ${DASH} .+$`) };
const DOC_PATH: TextFormat = { shape: '<path>', pattern: /^\S+$/ };
const OPTIONAL_COMMIT: KeyRule = { ...COMMIT, required: false };

const NO_DOC_YET = 'docs: this card asks for a change in the docs, and none is made yet. Make it, or ask the user';

const KEYS: readonly KeyRule[] = [
  OPTIONAL_COMMIT,
  { key: 'docs', shape: 'value-or-list', required: true, valueFormat: NO_DOCS, itemFormat: DOC_PATH },
  { key: FINDINGS_KEY, shape: 'list', required: false },
];

function noDocsProblem({ commit }: Fields, changedFiles: readonly string[]): string | null {
  if (commit !== undefined) return `commit: leave it out when docs is "${NO_DOCS.shape}"`;
  return changedFiles.length === 0 ? null : `docs: "${NO_DOCS.shape}" says nothing changed, but ${changedFiles[0]} did`;
}

function writtenDocsProblem(fields: Fields, changedFiles: readonly string[]): string | null {
  if (fields.commit === undefined) return missingProblem(OPTIONAL_COMMIT);
  const unchanged = itemsOf(fields.docs).find((path) => !changedFiles.includes(repoPath(path)));
  return unchanged === undefined ? null : `docs: ${unchanged} is not among the changed files`;
}

function validate({ fields, findings }: DoneHandoff, { changedFiles, mustChangeDocs }: HandoffFacts): string | null {
  if (mustChangeDocs && typeof fields.docs === 'string' && blockingIn(findings).length === 0) return NO_DOC_YET;
  return typeof fields.docs === 'string'
    ? noDocsProblem(fields, changedFiles)
    : writtenDocsProblem(fields, changedFiles);
}

const docsFacts: HandoffFacts = {
  ...STORY_FACTS,
  changedFiles: ['README.md', 'docs/export.md'],
  committedFiles: ['README.md', 'docs/export.md'],
};

const HELP_TEXT_FINDING: BlockingFinding = {
  id: 'W1',
  severity: 'blocking',
  location: 'lib/cli.ts:40',
  text: 'the --help text does not mention the export flag',
};

const writtenHandoff = [
  'from: tech-writer',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Described the export in the README and docs, and found no help text for the flag.',
  'commit: c07d5e9',
  'docs:',
  '- README.md',
  '- docs/export.md',
  'findings:',
  `- ${findingLine(HELP_TEXT_FINDING)}`,
  'done',
  '',
].join('\n');

const fixRoundHandoff = [
  'from: tech-writer',
  'to: watcher',
  'about: the whole card, round 2',
  'summary: Updated the README so that it describes the export flag.',
  'commit: e41b0f7',
  'docs:',
  '- README.md',
  'previous:',
  '- W1 fixed',
  'done',
  '',
].join('\n');

const fixRoundFacts: HandoffFacts = {
  ...STORY_FACTS,
  changedFiles: ['README.md'],
  committedFiles: ['README.md'],
  note: {
    from: 'tech-writer',
    to: 'tech-writer',
    about: { role: null, task: 'card', round: 2 },
    reason: 'docs-blocking',
    findings: [HELP_TEXT_FINDING],
  },
};

const nothingToWrite = [
  'from: tech-writer',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Checked the docs; nothing a user sees changed, so I wrote nothing.',
  'docs: none — nothing user-facing changed',
  'done',
  '',
].join('\n');

const docsOnlyHandoff = [
  'from: tech-writer',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Corrected the install steps in the README.',
  'commit: 5d20c8b',
  'docs:',
  '- README.md',
  'done',
  '',
].join('\n');

const docsOnlyFacts: HandoffFacts = {
  ...STORY_FACTS,
  cardType: 'chore',
  docsOnly: true,
  mustChangeDocs: true,
  designFiles: null,
  changedFiles: ['README.md'],
  committedFiles: ['README.md'],
};

export const techWriter: RoleSpec = {
  role: 'tech-writer',
  skills: ['plain-english-content:plain-english-content', 'avoid-ai-writing:avoid-ai-writing'],
  findingPrefix: 'W',
  keys: () => KEYS,
  validate,
  examples: [
    { text: writtenHandoff, facts: docsFacts, task: 'card', round: 1 },
    {
      text: nothingToWrite,
      facts: { ...STORY_FACTS, changedFiles: [], committedFiles: [] },
      task: 'card',
      round: 1,
    },
    { text: fixRoundHandoff, facts: fixRoundFacts, task: 'card', round: 2 },
    { text: docsOnlyHandoff, facts: docsOnlyFacts, task: 'card', round: 1 },
  ],
};
