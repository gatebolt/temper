import { DOCS_CRITERION, docsPathProblem, idsOf, writtenDocsCriterion } from '../docs-criteria.ts';
import { FINDINGS_KEY } from '../findings.ts';
import { itemsOf } from '../handoff-lines.ts';
import { isDocFile } from '../paths.ts';
import type { DocsCriterion, DoneHandoff, KeyRule } from '../types.ts';
import { blockingIn } from './field-checks.ts';

export const DOCS_ANSWERS = {
  key: 'criteria',
  shape: 'list',
  itemFormat: DOCS_CRITERION,
} as const;

// Names the criteria, for the start message and for a report without the key.
export function docsAnswersKey(given: readonly DocsCriterion[]): KeyRule {
  return { ...DOCS_ANSWERS, required: { unlessGiven: [FINDINGS_KEY], items: idsOf(given) } };
}

export function docsAnswersIn({ fields }: DoneHandoff): DocsCriterion[] {
  return itemsOf(fields[DOCS_ANSWERS.key]).flatMap((item) => writtenDocsCriterion(item) ?? []);
}

export function unansweredIn(handoff: DoneHandoff, docsCriteria: readonly DocsCriterion[]): string[] {
  const answered = idsOf(docsAnswersIn(handoff));
  return idsOf(docsCriteria).filter((id) => !answered.includes(id));
}

export function docsAnswersProblem(handoff: DoneHandoff, given: readonly DocsCriterion[]): string | null {
  const wrong = docsAnswersIn(handoff).flatMap((answer) => answerProblem(answer, idsOf(given)) ?? []);
  // The code has to change first.
  const mayWait = blockingIn(handoff.findings).length > 0;
  const unanswered = mayWait ? [] : unansweredIn(handoff, given);
  const problems = [...wrong, ...unanswered.map((id) => `${id} has no line: say where in the docs it is met`)];
  return problems.length === 0 ? null : `${DOCS_ANSWERS.key}: ${problems.join('; ')}`;
}

function answerProblem({ id, file }: DocsCriterion, given: readonly string[]): string | null {
  if (!given.includes(id)) return `${id} is not one of the criteria given to you`;
  const problem = docsPathProblem(file);
  if (problem !== null) return `${id} takes ${problem}`;
  return isDocFile(file) ? null : `${file} is not a doc`;
}
