import { findingLine, FINDINGS_KEY } from '../findings.ts';
import { itemsOf } from '../handoff-lines.ts';
import { missingProblem } from '../key-shape.ts';
import { DASH, repoPath } from '../line-parts.ts';
import type { BlockingFinding, DoneHandoff, Fields, HandoffFacts, KeyRule, RoleSpec, TextFormat } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';
import { COMMIT } from './field-checks.ts';

export const NO_DOCS: TextFormat = { shape: 'none — <why>', pattern: new RegExp(`^none ${DASH} .+$`) };
const DOC_PATH: TextFormat = { shape: '<path>', pattern: /^\S+$/ };
const OPTIONAL_COMMIT: KeyRule = { ...COMMIT, required: false };

const KEYS: readonly KeyRule[] = [
  OPTIONAL_COMMIT,
  { key: 'docs', shape: 'value-or-list', required: true, valueFormat: NO_DOCS, itemFormat: DOC_PATH },
  { key: FINDINGS_KEY, shape: 'list', required: false },
];

const DOC_FILE = /\.md$|^(?:docs|examples)\//;

function noDocsProblem({ commit }: Fields, changedFiles: readonly string[]): string | null {
  if (commit !== undefined) return `commit: leave it out when docs is "${NO_DOCS.shape}"`;
  return changedFiles.length === 0 ? null : `docs: "${NO_DOCS.shape}" says nothing changed, but ${changedFiles[0]} did`;
}

function writtenDocsProblem(fields: Fields, changedFiles: readonly string[]): string | null {
  if (fields.commit === undefined) return missingProblem(OPTIONAL_COMMIT);
  const unchanged = itemsOf(fields.docs).find((path) => !changedFiles.includes(repoPath(path)));
  return unchanged === undefined ? null : `docs: ${unchanged} is not among the changed files`;
}

function docFileProblem(changedFiles: readonly string[]): string | null {
  const other = changedFiles.find((file) => !DOC_FILE.test(file));
  return other === undefined ? null : `${other} is not a doc file: a doc is *.md, or under docs/ or examples/`;
}

function validate({ fields }: DoneHandoff, { changedFiles }: HandoffFacts): string | null {
  const { docs } = fields;
  const docsProblem =
    typeof docs === 'string' ? noDocsProblem(fields, changedFiles) : writtenDocsProblem(fields, changedFiles);
  return docFileProblem(changedFiles) ?? docsProblem;
}

const docsFacts: HandoffFacts = { ...STORY_FACTS, changedFiles: ['README.md', 'docs/export.md'] };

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
  'summary: Described the export in two docs, but the --help text still leaves out its flag.',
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
  'summary: The README now matches the corrected --help text, and W1 is fixed.',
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
  note: {
    from: 'tech-writer',
    to: 'tech-writer',
    about: { role: null, task: 'card', round: 2 },
    reason: 'docs-blocking',
    findings: [HELP_TEXT_FINDING],
  },
};

const checkFixHandoff = [
  'from: tech-writer',
  'to: watcher',
  'about: the whole card, round 2',
  'summary: The README now gives the command that works, which fixes C1.',
  'commit: 93fa0b6',
  'docs:',
  '- README.md',
  'previous:',
  '- C1 fixed',
  'done',
  '',
].join('\n');

const checkFixFacts: HandoffFacts = {
  ...STORY_FACTS,
  cardType: 'chore',
  changedFiles: ['README.md'],
  note: {
    from: 'check',
    to: 'tech-writer',
    about: { role: null, task: 'card', round: 2 },
    reason: 'check-blocking',
    findings: [{ id: 'C1', severity: 'blocking', location: 'README.md:12', text: 'npm start is not a script here' }],
  },
};

const nothingToWrite = [
  'from: tech-writer',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: No docs needed a change, because nothing the user sees is different.',
  'docs: none — nothing user-facing changed',
  'done',
  '',
].join('\n');

export const techWriter: RoleSpec = {
  role: 'tech-writer',
  skills: ['plain-english-content:plain-english-content', 'avoid-ai-writing:avoid-ai-writing'],
  findingPrefix: 'W',
  keys: () => KEYS,
  validate,
  examples: [
    { task: 'card', round: 1, text: writtenHandoff, facts: docsFacts },
    { task: 'card', round: 1, text: nothingToWrite, facts: { ...STORY_FACTS, changedFiles: [] } },
    { task: 'card', round: 2, text: fixRoundHandoff, facts: fixRoundFacts },
    { task: 'card', round: 2, text: checkFixHandoff, facts: checkFixFacts },
  ],
};
