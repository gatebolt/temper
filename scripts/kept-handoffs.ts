import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { parseHandoffName } from '../lib/team/core/handoff-name.ts';
import type { Refusal } from '../lib/team/core/types.ts';
import { handoffFacts, type CaseFiles, type EvalCase } from './eval-case.ts';
import { EVAL_START, keptPlanProblem } from './kept-plans.ts';

export type HandoffCheck = { lines: string[]; refused: boolean };
type Verdict = { line: string; refused: boolean };

const SCRATCH = '.scratch/';
const HANDOFF_PATH = /(?:^|\/)\.scratch\/[^/]+\/handoffs\/[^/]+\.md$/;

export function checkKeptHandoffs(keptDir: string, cases: readonly EvalCase[]): HandoffCheck {
  const verdicts = handoffPaths(keptDir).map((path) => handoffVerdict(path, cases));
  return { lines: verdicts.map(({ line }) => line), refused: verdicts.some(({ refused }) => refused) };
}

function handoffPaths(keptDir: string): string[] {
  return readdirSync(keptDir, { recursive: true, encoding: 'utf8' })
    .filter((path) => HANDOFF_PATH.test(path))
    .sort()
    .map((path) => join(keptDir, path));
}

function handoffVerdict(path: string, cases: readonly EvalCase[]): Verdict {
  const name = parseHandoffName(path);
  if ('refused' in name) return { line: `${path}: ${name.refused}`, refused: true };
  const evalCase = cases.find(({ invocation }) => invocation.sessionId === name.sessionId);
  if (evalCase === undefined) return { line: `skip ${path}: no case has session ${name.sessionId}`, refused: false };
  const repo = path.slice(0, path.lastIndexOf(`/${SCRATCH}`));
  const files = filesOf(repo, evalCase.invocation.reviewRange);
  if ('refused' in files) return { line: `${path}: ${files.refused}`, refused: true };
  const read = readHandoff(path, readFileSync(path, 'utf8'), handoffFacts(evalCase, files));
  if ('refused' in read) return { line: `${path}: ${read.refused}`, refused: true };
  const planProblem = read.kind === 'done' ? keptPlanProblem(repo, read, evalCase) : null;
  return planProblem === null
    ? { line: `ok ${path}`, refused: false }
    : { line: `${path}: ${planProblem}`, refused: true };
}

function filesOf(repo: string, reviewRange: string | null): CaseFiles | Refusal {
  const committed = changedFiles(repo, `${EVAL_START}..HEAD`);
  if ('refused' in committed) return committed;
  const changed = reviewRange === null ? committed : changedFiles(repo, reviewRange);
  if ('refused' in changed) return changed;
  return { changedFiles: changed.files, committedFiles: committed.files };
}

function changedFiles(repo: string, range: string): { files: string[] } | Refusal {
  try {
    const names = execFileSync('git', ['-C', repo, 'diff', '--name-only', range], { encoding: 'utf8', stdio: 'pipe' });
    return { files: names.split('\n').filter((file) => file !== '' && !file.startsWith(SCRATCH)) };
  } catch (error) {
    return { refused: `git diff ${range} failed in ${repo}: ${String(error)}` };
  }
}
