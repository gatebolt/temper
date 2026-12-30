import type { HandoffFacts } from '../types.ts';

export const STORY_FACTS: HandoffFacts = {
  slug: 'export-csv',
  cardType: 'story',
  docsOnly: false,
  mustChangeDocs: false,
  isAfterCodeFinding: false,
  criteria: ['C1', 'C2'],
  note: null,
  retryNotes: [],
  designFiles: ['lib/export/csv.ts', 'lib/export/rows.ts', 'test/export-csv.test.ts'],
  projectDesign: null,
  changedFiles: ['lib/export/csv.ts', 'test/export-csv.test.ts'],
  committedFiles: ['lib/export/csv.ts', 'test/export-csv.test.ts'],
  changedByCardAndMain: [],
  reviewRange: null,
  gates: ['pnpm typecheck', 'pnpm lint', 'pnpm test'],
};
