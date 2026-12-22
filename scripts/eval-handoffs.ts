import { join } from 'node:path';
import { readEvalCase } from './eval-case.ts';
import { caseDirs, EVALS_DIR } from './eval-files.ts';
import { checkKeptHandoffs } from './kept-handoffs.ts';

const [keptDir, ...extra] = process.argv.slice(2);

if (keptDir === undefined || extra.length > 0) {
  console.error('usage: node scripts/eval-handoffs.ts <kept-temp-dir>');
  process.exit(2);
}

const cases = caseDirs(EVALS_DIR).map((dir) => readEvalCase(join(dir, 'invocation.json')));
const { lines, refused } = checkKeptHandoffs(keptDir, cases);
for (const line of lines) console.log(line);
if (lines.length === 0) console.log(`no handoffs under ${keptDir}`);
process.exitCode = refused ? 1 : 0;
