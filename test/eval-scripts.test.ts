import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { HandoffFacts, Invocation } from '../lib/team/core/types.ts';
import { readEvalCase, type EvalCase } from '../scripts/eval-case.ts';
import { staleFiles, writeCaseFiles } from '../scripts/eval-files.ts';
import { checkKeptHandoffs } from '../scripts/kept-handoffs.ts';
import { tempDir } from './helpers/temp-dir.ts';

const invocation: Invocation = {
  role: 'architect',
  ticket: 'EVAL-1',
  slug: 'greet-name',
  task: 'card',
  round: 1,
  sessionId: 'eval-architect',
  base: 'main',
  cardType: 'story',
  note: null,
  notePath: null,
  reviewRange: null,
  gates: ['node --test'],
};

const facts: HandoffFacts = {
  cardType: 'story',
  criteria: ['C1'],
  note: null,
  designFiles: null,
  changedFiles: ['.scratch/greet-name/design.md'],
  reviewRange: null,
  gates: ['node --test'],
};

const architectCase: EvalCase = { invocation, facts, model: 'opus' };

function caseFile(contents: unknown): string {
  const file = join(tempDir('eval-case-'), 'invocation.json');
  writeFileSync(file, JSON.stringify(contents));
  return file;
}

function evalsWith(name: string, evalCase: EvalCase): string {
  const evals = tempDir('evals-');
  mkdirSync(join(evals, name));
  writeFileSync(join(evals, name, 'invocation.json'), JSON.stringify(evalCase));
  return evals;
}

test('a case file is read as its invocation, facts and model', () => {
  assert.deepEqual(readEvalCase(caseFile(architectCase)), architectCase);
});

test('a case file with an unknown key is refused, naming the file and the key', () => {
  const file = caseFile({ ...architectCase, invocation: { ...invocation, colour: 'red' } });
  assert.throws(() => readEvalCase(file), { message: `${file}: invocation has an unknown key colour` });
});

test('a case file with a wrong value is refused, naming the key', () => {
  const file = caseFile({ ...architectCase, model: 'gpt' });
  assert.throws(() => readEvalCase(file), { message: `${file}: model is not haiku, sonnet or opus` });
});

test('a case whose facts disagree with its invocation is refused', () => {
  const file = caseFile({ ...architectCase, facts: { ...facts, cardType: 'bug' } });
  assert.throws(() => readEvalCase(file), { message: `${file}: facts.cardType differs from the invocation` });
});

test('a case with no prompt is stale until its files are written', () => {
  const evals = evalsWith('architect-one', architectCase);
  assert.deepEqual(staleFiles(evals), [join(evals, 'architect-one', 'prompt.md')]);
  writeCaseFiles(evals);
  assert.deepEqual(staleFiles(evals), []);
});

test('a note beside a case whose invocation has none is stale', () => {
  const evals = evalsWith('architect-one', architectCase);
  writeCaseFiles(evals);
  writeFileSync(join(evals, 'architect-one', 'note.md'), 'Answer:\nyes\n');
  assert.deepEqual(staleFiles(evals), [join(evals, 'architect-one', 'note.md')]);
});

test('a case with a note gets the note its invocation names', () => {
  const note = { reason: 'answer', text: 'Greet with a comma.' } as const;
  const withNote: EvalCase = {
    ...architectCase,
    invocation: { ...invocation, note, notePath: '.scratch/greet-name/notes/eval-architect.md' },
    facts: { ...facts, note },
  };
  const evals = evalsWith('architect-one', withNote);
  writeCaseFiles(evals);
  assert.deepEqual(staleFiles(evals), []);
});

function keptHandoff(kept: string, name: string, text: string): string {
  const dir = join(kept, 'run-1', '.scratch', 'greet-name', 'handoffs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), text);
  return join(dir, name);
}

test('kept handoffs are read with their case facts, and a refusal fails the check', () => {
  const kept = tempDir('kept-');
  const good = keptHandoff(
    kept,
    'card.architect.r1.eval-architect.md',
    'design: .scratch/greet-name/design.md\nfiles: 2\ndone\n',
  );
  const bad = keptHandoff(kept, 'card.architect.r2.eval-architect.md', 'design: x.md\nfiles: two\ndone\n');
  const result = checkKeptHandoffs(kept, [architectCase]);
  assert.deepEqual(result.lines, [`ok ${good}`, `${bad}: architect handoff: files: a whole number above 0: two`]);
  assert.equal(result.refused, true);
});

test('a kept handoff of no case is skipped, not refused', () => {
  const kept = tempDir('kept-');
  const fixture = keptHandoff(kept, '1.engineer.r1.scaffold.md', 'anything\n');
  assert.deepEqual(checkKeptHandoffs(kept, [architectCase]), {
    lines: [`skip ${fixture}: no case has session scaffold`],
    refused: false,
  });
});
