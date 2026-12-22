import { EVALS_DIR, readCases } from './eval-files.ts';
import { checkKeptHandoffs } from './kept-handoffs.ts';

const [keptDir, ...extra] = process.argv.slice(2);

if (keptDir === undefined || extra.length > 0) {
  console.error('usage: node scripts/eval-handoffs.ts <kept-temp-dir>');
  process.exit(2);
}

const { lines, refused } = checkKeptHandoffs(keptDir, readCases(EVALS_DIR));
for (const line of lines) console.log(line);
if (lines.length === 0) console.error(`no handoffs under ${keptDir}`);
process.exitCode = refused || lines.length === 0 ? 1 : 0;
