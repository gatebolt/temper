import assert from 'node:assert/strict';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { docsCriteriaNotes } from '../../lib/team/round.ts';
import { readEvalCase } from '../../scripts/eval-case.ts';
import { startAfterScaffold } from './eval-history.ts';

export function testStartsLikeARealCard(dir: string, givenCriteria: string[]): void {
  test(`${basename(dir)} starts where a real card would, with the notes that code gives there`, () => {
    const { invocation } = readEvalCase(join(dir, 'invocation.json'));
    const { step } = startAfterScaffold(dir);
    const { role, task, round, note, docsCriteria } = step;
    assert.deepEqual(
      { role, task, round, note, retryNotes: docsCriteriaNotes(step) },
      {
        role: invocation.role,
        task: invocation.task,
        round: invocation.round,
        note: invocation.note,
        retryNotes: invocation.retryNotes,
      },
    );
    assert.deepEqual(
      docsCriteria.map(({ id }) => id),
      givenCriteria,
    );
  });
}
