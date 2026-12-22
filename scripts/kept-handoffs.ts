import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { changedFiles } from '../lib/team/card-branch.ts';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { parseHandoffName } from '../lib/team/core/handoff-name.ts';
import type { Refusal } from '../lib/team/core/types.ts';
import { handoffFacts, type EvalCase } from './eval-case.ts';

export type HandoffCheck = { lines: string[]; refused: boolean };
type Verdict = { line: string; refused: boolean };

export const EVAL_START = 'eval-start';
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
  const changed = filesChangedIn(repo, evalCase.invocation.reviewRange ?? `${EVAL_START}..HEAD`);
  if ('refused' in changed) return { line: `${path}: ${changed.refused}`, refused: true };
  const read = readHandoff(path, readFileSync(path, 'utf8'), handoffFacts(evalCase, changed.files));
  return 'refused' in read
    ? { line: `${path}: ${read.refused}`, refused: true }
    : { line: `ok ${path}`, refused: false };
}

function filesChangedIn(repo: string, range: string): { files: string[] } | Refusal {
  try {
    return { files: changedFiles(repo, range) };
  } catch (error) {
    return { refused: `reading the files of ${range} failed in ${repo}: ${String(error)}` };
  }
}
