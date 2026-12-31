// Why a QA card waits for the user.
import { listInWords } from '../../../watch/text.ts';
import { asCell, nameOfTest, type Run, type TestResult } from '../project/run-table.ts';
import type { NeedsYou } from '../ticket/needs-you.ts';
import { failedTestsChoices, putTestsRight } from './choices.ts';
import { withDetails } from './stops.ts';
import { WAY_ON } from './ways-on.ts';

// What failed again after two fixes. `fixes` and `others` are finished links: of the cards that did not help, and of those
// for what else failed in the run.
export type Asked = { tests: readonly TestResult[]; fixes: readonly string[]; others: readonly string[] };

// Everything must be redacted already, as the texts of the tests are cut to size here.
export function testsFailed({ n }: Run, { tests, fixes, others }: Asked, projectBranch: string): NeedsYou {
  const what = `Run ${n} failed, and the fixes on ${listInWords(fixes)} did not help`;
  const failures = withDetails(what, tests.map(failureInWords));
  const are = others.length === 1 ? 'is' : 'are';
  const alsoFailed = others.length === 0 ? '' : `\n${listInWords(others)} ${are} for what else failed in this run.`;
  return {
    happened: `${failures}${alsoFailed}`,
    wayOn: WAY_ON.fixFailedAfterDecision,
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
