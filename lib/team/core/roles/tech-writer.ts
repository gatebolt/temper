import { itemsOf } from '../handoff-lines.ts';
import { DASH } from '../proof.ts';
import type { DoneHandoff, Fields, HandoffFacts, KeyRule, RoleSpec } from '../types.ts';
import { commitProblem } from './field-checks.ts';

const KEYS: readonly KeyRule[] = [
  { key: 'commit', shape: 'value-or-list', required: false },
  { key: 'docs', shape: 'value-or-list', required: true },
  { key: 'findings', shape: 'list', required: false },
];

const NO_DOCS = new RegExp(`^none ${DASH} .+$`);
const DOC_FILE = /\.md$|^(?:docs|examples)\//;

function noDocsProblem(docs: string, { commit }: Fields): string | null {
  if (!NO_DOCS.test(docs)) return 'docs: expected "docs:" then "- <path>" lines, or "docs: none — <why>"';
  return commit === undefined ? null : 'commit: leave it out when docs is "none — <why>"';
}

function writtenDocsProblem(fields: Fields, changedFiles: readonly string[]): string | null {
  if (fields.commit === undefined) return 'commit is missing, expected "commit: <sha>"';
  const unchanged = itemsOf(fields.docs).find((path) => !changedFiles.includes(path));
  return unchanged === undefined ? commitProblem(fields) : `docs: ${unchanged} is not among the changed files`;
}

function docFileProblem(changedFiles: readonly string[]): string | null {
  const other = changedFiles.find((file) => !DOC_FILE.test(file));
  return other === undefined ? null : `${other} is not a doc file: a doc is *.md, or under docs/ or examples/`;
}

function check({ fields }: DoneHandoff, { changedFiles }: HandoffFacts): string | null {
  const { docs } = fields;
  const docsProblem = typeof docs === 'string' ? noDocsProblem(docs, fields) : writtenDocsProblem(fields, changedFiles);
  return docFileProblem(changedFiles) ?? docsProblem;
}

const storyFacts: HandoffFacts = {
  cardType: 'story',
  criteria: ['C1', 'C2'],
  note: null,
  designFiles: ['lib/export/csv.ts', 'lib/export/rows.ts', 'test/export-csv.test.ts'],
  changedFiles: ['README.md', 'docs/export.md'],
  reviewRange: null,
  gates: ['pnpm typecheck', 'pnpm lint', 'pnpm test'],
};

const writtenHandoff = ['commit: c07d5e9', 'docs:', '- README.md', '- docs/export.md', 'done', ''].join('\n');

const nothingToWrite = ['docs: none — nothing user-facing changed', 'done', ''].join('\n');

export const techWriter: RoleSpec = {
  role: 'tech-writer',
  skills: ['plain-english-content:plain-english-content', 'avoid-ai-writing:avoid-ai-writing'],
  findingPrefix: 'W',
  keys: () => KEYS,
  check,
  examples: [
    { text: writtenHandoff, facts: storyFacts },
    { text: nothingToWrite, facts: { ...storyFacts, changedFiles: [] } },
  ],
};
