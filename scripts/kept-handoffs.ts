import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readHandoff } from '../lib/team/core/handoff.ts';
import { parseHandoffName } from '../lib/team/core/handoff-name.ts';
import type { EvalCase } from './eval-case.ts';

export type HandoffCheck = { lines: string[]; refused: boolean };

const HANDOFF_PATH = /(?:^|\/)\.scratch\/[^/]+\/handoffs\/[^/]+\.md$/;

export function checkKeptHandoffs(keptDir: string, cases: readonly EvalCase[]): HandoffCheck {
  const lines: string[] = [];
  let refused = false;
  for (const path of handoffPaths(keptDir)) {
    const verdict = handoffVerdict(path, cases);
    lines.push(verdict.line);
    refused ||= verdict.refused;
  }
  return { lines, refused };
}

function handoffPaths(keptDir: string): string[] {
  return readdirSync(keptDir, { recursive: true, encoding: 'utf8' })
    .filter((path) => HANDOFF_PATH.test(path))
    .sort()
    .map((path) => join(keptDir, path));
}

function handoffVerdict(path: string, cases: readonly EvalCase[]): { line: string; refused: boolean } {
  const name = parseHandoffName(path);
  if ('refused' in name) return { line: `${path}: ${name.refused}`, refused: true };
  const evalCase = cases.find(({ invocation }) => invocation.sessionId === name.sessionId);
  if (evalCase === undefined) return { line: `skip ${path}: no case has session ${name.sessionId}`, refused: false };
  const read = readHandoff(path, readFileSync(path, 'utf8'), evalCase.facts);
  return 'refused' in read
    ? { line: `${path}: ${read.refused}`, refused: true }
    : { line: `ok ${path}`, refused: false };
}
