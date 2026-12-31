// How often temper has tried to fix what a test on a QA card found.
import { didFail, isSameTest, type PlacedRun, type TestResult } from './run-table.ts';

export type TriedRun = { n: number; row: TestResult };
export type Tries = {
  runs: readonly TriedRun[]; // that had this test, since the last run that passed as a whole, oldest first
  tickets: readonly string[]; // of its failed rows, since temper last asked about it
  askedAt: number | null; // when the run was written after which temper asked. Null: not since that pass
};

// The user is asked after them.
export const MOST_TRIES = 2;

// A test that passes alone keeps its tries: two fixes that break each other would go on for ever.
export function triesOf(test: TestResult, before: readonly PlacedRun[]): Tries {
  const sinceLastPass = before.slice(before.findLastIndex(({ result }) => result === 'passed') + 1);
  const tried = sinceLastPass.flatMap(({ n, writtenAt, tests }) => {
    const row = tests.find((other) => isSameTest(other, test));
    return row === undefined ? [] : [{ n, writtenAt, row }];
  });
  const asked = tried.findLastIndex(({ row }) => didFail(row) && row.ticket === null);
  return {
    runs: tried.map(({ n, row }) => ({ n, row })),
    tickets: tried.slice(asked + 1).flatMap(({ row }) => (row.ticket === null ? [] : [row.ticket])),
    askedAt: tried[asked]?.writtenAt ?? null,
  };
}
