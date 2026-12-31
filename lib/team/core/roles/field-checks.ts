import { DOC_FILES, isDocFile } from '../paths.ts';
import {
  ROLE_NAMES,
  type BlockingFinding,
  type Fields,
  type Finding,
  type KeyRule,
  type Role,
  type TextFormat,
} from '../types.ts';

export const COUNT: TextFormat = { shape: '<a whole number above 0>', pattern: /^[1-9]\d*$/ };

export const VERDICT: KeyRule = { key: 'verdict', shape: 'value', required: true, choices: ['clean', 'blocking'] };

export function askWhen(key: string, value: string): KeyRule {
  return {
    key: 'ask',
    meaning: 'who decides what happens next',
    shape: 'value',
    required: { key, values: [value] },
    choices: ['architect', 'tech-lead'],
  };
}

const SHA: TextFormat = { shape: '<sha>', pattern: /^[0-9a-f]{7,40}$/ };

export const COMMIT: KeyRule = {
  key: 'commit',
  shape: 'value-or-list',
  required: true,
  valueFormat: SHA,
  itemFormat: SHA,
};

type CommitRule = { mayCommit: string; isAllowed: (file: string) => boolean };

const COMMITS_NOTHING: CommitRule = { mayCommit: 'nothing outside .scratch/', isAllowed: () => false };
const COMMITS_DOCS: CommitRule = { mayCommit: `only doc files, which are ${DOC_FILES}`, isAllowed: isDocFile };

export function strayCommitProblem(role: Role, committedFiles: readonly string[]): string | null {
  if (role === 'engineer') return null;
  const { mayCommit, isAllowed } = role === 'tech-writer' ? COMMITS_DOCS : COMMITS_NOTHING;
  const strayFiles = committedFiles.filter((file) => !isAllowed(file));
  if (strayFiles.length === 0) return null;
  const howToUndo =
    'with a new commit, such as git revert <commit>, and never rewrite commits, as they may be on GitHub already';
  return `the ${ROLE_NAMES[role]} commits ${mayCommit}: undo your changes to ${strayFiles.join(', ')} ${howToUndo}`;
}

export function blockingIn(findings: readonly Finding[]): BlockingFinding[] {
  return findings.filter((finding) => finding.severity === 'blocking');
}

export function verdictProblem(fields: Fields, blocking: readonly BlockingFinding[]): string | null {
  if (fields.verdict === 'blocking')
    return blocking.length > 0 ? null : 'verdict: blocking needs at least one blocking finding';
  return blocking.length === 0 ? null : `verdict: clean has no blocking findings, but ${blocking[0].id} is blocking`;
}
