import { itemsOf } from '../handoff-lines.ts';
import { missingProblem } from '../key-shape.ts';
import { DASH, repoPath } from '../proof.ts';
import type { DoneHandoff, Fields, HandoffFacts, KeyRule, RoleSpec } from '../types.ts';
import { STORY_FACTS } from './example-facts.ts';
import { COMMIT, commitProblem } from './field-checks.ts';

const OPTIONAL_COMMIT: KeyRule = { ...COMMIT, required: false };

const KEYS: readonly KeyRule[] = [
  OPTIONAL_COMMIT,
  { key: 'docs', shape: 'value-or-list', required: true },
  { key: 'findings', shape: 'list', required: false },
];

const NO_DOCS = new RegExp(`^none ${DASH} .+$`);
const DOC_FILE = /\.md$|^(?:docs|examples)\//;

function noDocsProblem(docs: string, { commit }: Fields, changedFiles: readonly string[]): string | null {
  if (!NO_DOCS.test(docs)) return 'docs: expected "docs:" then "- <path>" lines, or "docs: none — <why>"';
  if (commit !== undefined) return 'commit: leave it out when docs is "none — <why>"';
  return changedFiles.length === 0 ? null : `docs: "none — <why>" says nothing changed, but ${changedFiles[0]} did`;
}

function writtenDocsProblem(fields: Fields, changedFiles: readonly string[]): string | null {
  if (fields.commit === undefined) return missingProblem(OPTIONAL_COMMIT);
  const unchanged = itemsOf(fields.docs).find((path) => !changedFiles.includes(repoPath(path)));
  return unchanged === undefined ? commitProblem(fields) : `docs: ${unchanged} is not among the changed files`;
}

function docFileProblem(changedFiles: readonly string[]): string | null {
  const other = changedFiles.find((file) => !DOC_FILE.test(file));
  return other === undefined ? null : `${other} is not a doc file: a doc is *.md, or under docs/ or examples/`;
}

function check({ fields }: DoneHandoff, { changedFiles }: HandoffFacts): string | null {
  const { docs } = fields;
  const docsProblem =
    typeof docs === 'string' ? noDocsProblem(docs, fields, changedFiles) : writtenDocsProblem(fields, changedFiles);
  return docFileProblem(changedFiles) ?? docsProblem;
}

const docsFacts: HandoffFacts = { ...STORY_FACTS, changedFiles: ['README.md', 'docs/export.md'] };

const writtenHandoff = ['commit: c07d5e9', 'docs:', '- README.md', '- docs/export.md', 'done', ''].join('\n');

const nothingToWrite = ['docs: none — nothing user-facing changed', 'done', ''].join('\n');

export const techWriter: RoleSpec = {
  role: 'tech-writer',
  skills: ['plain-english-content:plain-english-content', 'avoid-ai-writing:avoid-ai-writing'],
  findingPrefix: 'W',
  keys: () => KEYS,
  check,
  examples: [
    { text: writtenHandoff, facts: docsFacts },
    { text: nothingToWrite, facts: { ...STORY_FACTS, changedFiles: [] } },
  ],
};
