// Why a QA card waits for the user.
import { asCell, DOCS_ROW, failuresIn, nameOfTest, type Run, type TestResult } from '../project/run-table.ts';
import type { NeedsYou } from '../ticket/needs-you.ts';
import { failedTestsChoices, putTestsRight } from './choices.ts';
import { withDetails } from './stops.ts';
import { WAY_ON } from './ways-on.ts';

// For a run of a QA card, which must be redacted already, as its texts are cut to size here.
export function testsFailed(run: Run, projectBranch: string): NeedsYou {
  const failures = failuresIn(run);
  const countTests = (rows: readonly TestResult[]): number => rows.filter(({ id }) => id !== DOCS_ROW).length;
  const failedTests = countTests(failures);
  const what = [
    ...(failedTests > 0 ? [`${failedTests} of ${countTests(run.tests)} tests did not pass`] : []),
    ...(failures.length > failedTests ? ['the docs are wrong'] : []),
  ].join(', and ');
  return {
    happened: withDetails(`Run ${run.n} failed: ${what}`, failures.map(failureInWords)),
    wayOn: WAY_ON.toPutRight,
    choices: failedTestsChoices(projectBranch),
  };
}

function failureInWords(test: TestResult): string {
  const name = asCell(nameOfTest(test));
  if (test.failedAt === null) return `${name}: ${asCell(test.saw)}`;
  return `${name}: failed at ${test.failedAt}. Expected: ${asCell(test.expected)}. Saw: ${asCell(test.saw)}`;
}

// `card`: the finished link of the card that has these tests.
export function testsUnreadable(card: string, why: string): NeedsYou {
  return {
    happened: withDetails(`temper cannot read the tests on ${card}`, [why]),
    wayOn: WAY_ON.toPutRight,
    choices: [putTestsRight(card)],
  };
}
