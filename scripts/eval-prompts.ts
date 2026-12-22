import { EVALS_DIR, staleFiles, writeCaseFiles } from './eval-files.ts';

const CHECK = '--check';
const args = process.argv.slice(2);

if (args.length > 1 || (args.length === 1 && args[0] !== CHECK)) {
  console.error(`usage: node scripts/eval-prompts.ts [${CHECK}]`);
  process.exit(2);
}

if (args[0] === CHECK) {
  const stale = staleFiles(EVALS_DIR);
  for (const path of stale) console.error(`stale: ${path}`);
  if (stale.length > 0) {
    console.error('Run node scripts/eval-prompts.ts to write them again.');
    process.exit(1);
  }
} else {
  writeCaseFiles(EVALS_DIR);
}
