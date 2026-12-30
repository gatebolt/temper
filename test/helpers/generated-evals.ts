import { cpSync } from 'node:fs';
import { join } from 'node:path';
import { EVALS_DIR, writeCaseFiles } from '../../scripts/eval-files.ts';
import { tempDir } from './temp-dir.ts';

const RESULTS = join(EVALS_DIR, 'results');

function generateEvals(): string {
  const evals = join(tempDir('generated-evals-'), 'evals');
  cpSync(EVALS_DIR, evals, { recursive: true, filter: (source) => source !== RESULTS });
  writeCaseFiles(evals);
  return evals;
}

// A copy of evals/ with the files that git does not keep.
export const GENERATED_EVALS = generateEvals();
