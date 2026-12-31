import { missingProblem } from '../conditional-keys.ts';
import { findingLine, FINDINGS_KEY } from '../findings.ts';
import { itemsOf } from '../handoff-lines.ts';
import { DASH, repoPath } from '../line-format.ts';
import { docsCriteriaIn } from '../retry-note.ts';
import type {
  BlockingFinding,
  DoneHandoff,
  Fields,
  HandoffFacts,
  KeyRule,
  Note,
  RoleContext,
  RoleSpec,
  TextFormat,
} from '../types.ts';
import { COMMENTS, commentAnswersIn, commentAnswersProblem } from './comment-answers.ts';
import { docsAnswersKey, docsAnswersProblem } from './docs-answers.ts';
import { STORY_FACTS } from './example-facts.ts';
import { blockingIn, COMMIT } from './field-checks.ts';
import { REWRITTEN, rewrittenProblem } from './rewritten-pages.ts';

export const NO_DOCS: TextFormat = { shape: 'none — <why>', pattern: new RegExp(`^none ${DASH} .+$`) };
const DOC_PATH: TextFormat = { shape: '<path>', pattern: /^\S+$/ };
const OPTIONAL_COMMIT: KeyRule = { ...COMMIT, required: false };

const NO_DOC_YET = 'docs: this card asks for a change in the docs, and none is made yet. Make it, or ask the user';

const KEYS: readonly KeyRule[] = [
  OPTIONAL_COMMIT,
  { key: 'docs', shape: 'value-or-list', required: true, valueFormat: NO_DOCS, itemFormat: DOC_PATH },
  REWRITTEN,
  { key: FINDINGS_KEY, shape: 'list', required: false },
];

const ANSWERS_UNLESS_CODE: KeyRule = { ...COMMENTS, required: { unlessGiven: [FINDINGS_KEY] } };
const ANSWERS_WAIT = `${COMMENTS.key}: leave it out beside a blocking finding: temper asks the user first, and gives you the comments again`;

function keysFor({ docsOnly, note, retryNotes }: RoleContext): readonly KeyRule[] {
  const docsCriteria = docsCriteriaIn(retryNotes);
  if (docsCriteria.length > 0) return [docsAnswersKey(docsCriteria), ...KEYS];
  return docsOnly && isAboutComments(note) ? [ANSWERS_UNLESS_CODE, ...KEYS] : KEYS;
}

function isAboutComments(note: Note | null): boolean {
  return note?.reason === 'changes-requested';
}

function commentsProblem(handoff: DoneHandoff, note: Note | null): string | null {
  if (!isAboutComments(note)) return null;
  const { fields, findings } = handoff;
  const isAnswered = fields[COMMENTS.key] !== undefined;
  if (blockingIn(findings).length > 0) return isAnswered ? ANSWERS_WAIT : null;
  if (!isAnswered) return missingProblem(COMMENTS);
  return commentAnswersProblem(handoff, note) ?? unmadeChangeProblem(handoff);
}

function unmadeChangeProblem(handoff: DoneHandoff): string | null {
  const change = commentAnswersIn(handoff).find(({ kind }) => kind === 'change');
  if (change === undefined || typeof handoff.fields.docs !== 'string') return null;
  return `${COMMENTS.key}: P${change.n} says change, but docs says that nothing changed`;
}

function unsaidChangeProblem(
  handoff: DoneHandoff,
  { mustChangeDocs, isAfterCodeFinding }: HandoffFacts,
): string | null {
  const { docs } = handoff.fields;
  const answers = commentAnswersIn(handoff);
  const isChangeSaid = answers.some(({ kind }) => kind === 'change');
  const hasOtherReason = mustChangeDocs || isAfterCodeFinding;
  if (answers.length === 0 || typeof docs === 'string' || isChangeSaid || hasOtherReason) return null;
  return `${COMMENTS.key}: docs says that ${docs[0]} changed in this round, so say change for the comment that it answers`;
}

function noDocsProblem({ commit }: Fields, changedFiles: readonly string[]): string | null {
  if (commit !== undefined) return `commit: leave it out when docs is "${NO_DOCS.shape}"`;
  return changedFiles.length === 0 ? null : `docs: "${NO_DOCS.shape}" says nothing changed, but ${changedFiles[0]} did`;
}

function writtenDocsProblem(fields: Fields, changedFiles: readonly string[]): string | null {
  if (fields.commit === undefined) return missingProblem(OPTIONAL_COMMIT);
  const unchanged = itemsOf(fields.docs).find((path) => !changedFiles.includes(repoPath(path)));
  return unchanged === undefined ? null : `docs: ${unchanged} is not among the changed files`;
}

function validate(handoff: DoneHandoff, facts: HandoffFacts): string | null {
  return (
    commentsProblem(handoff, facts.note) ??
    docsAnswersProblem(handoff, docsCriteriaIn(facts.retryNotes)) ??
    docsProblem(handoff, facts) ??
    rewrittenProblem(handoff) ??
    unsaidChangeProblem(handoff, facts)
  );
}

function docsProblem(
  { fields, findings }: DoneHandoff,
  { changedFiles, mustChangeDocs }: Pick<HandoffFacts, 'changedFiles' | 'mustChangeDocs'>,
): string | null {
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

const commentsHandoff = [
  'from: tech-writer',
  'to: watcher',
  'about: the whole card, round 2',
  'summary: Named the Node version in the install steps, and answered both comments.',
  'comments:',
  '- P1 — change — the install steps now say that Node 26 is needed',
  '- P2 — no change — the repo installs with pnpm, so the steps name it',
  'commit: 9b3f7e2',
  'docs:',
  '- README.md',
  'done',
  '',
].join('\n');

const commentsFacts: HandoffFacts = {
  ...docsOnlyFacts,
  mustChangeDocs: false,
  note: {
    from: 'user',
    to: 'tech-writer',
    about: { role: null, task: 'card', round: 2 },
    reason: 'changes-requested',
    comments: [
      {
        n: 1,
        author: 'ana',
        text: 'Which Node version does this need?',
        place: { file: 'README.md', line: 12 },
        decided: null,
      },
      { n: 2, author: 'ana', text: 'Why pnpm and not npm?', place: null, decided: null },
    ],
  },
};

const docsCriteriaHandoff = [
  'from: tech-writer',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Explained the export in the README, with an example.',
  'criteria:',
  '- C3 — README.md — the Export section shows where the button is, with an example',
  'commit: 7a1d4f0',
  'docs:',
  '- README.md',
  'done',
  '',
].join('\n');

const docsCriteriaFacts: HandoffFacts = {
  ...STORY_FACTS,
  criteria: ['C1', 'C2', 'C3'],
  changedFiles: ['README.md'],
  committedFiles: ['README.md'],
  retryNotes: [
    {
      reason: 'docs-criteria',
      to: 'tech-writer',
      about: { role: 'tech-writer', task: 'card', round: 1 },
      criteria: [{ id: 'C3', file: 'README.md', what: 'explain how to export to CSV, with an example' }],
    },
  ],
};

const rewrittenHandoff = [
  'from: tech-writer',
  'to: watcher',
  'about: the whole card, round 1',
  'summary: Rewrote the README for the command line, which is all that is left.',
  'commit: 3e8a6b1',
  'docs:',
  '- README.md',
  'rewritten:',
  "- README.md — it was the starter template's text, and this card made it wrong — kept: the Releases section",
  'done',
  '',
].join('\n');

export const techWriter: RoleSpec = {
  role: 'tech-writer',
  skills: ['plain-english-content:plain-english-content', 'avoid-ai-writing:avoid-ai-writing'],
  findingPrefix: 'W',
  keys: keysFor,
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
    { text: commentsHandoff, facts: commentsFacts, task: 'card', round: 2 },
    { text: docsCriteriaHandoff, facts: docsCriteriaFacts, task: 'card', round: 1 },
    {
      text: rewrittenHandoff,
      facts: { ...STORY_FACTS, changedFiles: ['README.md'], committedFiles: ['README.md'] },
      task: 'card',
      round: 1,
    },
  ],
};
