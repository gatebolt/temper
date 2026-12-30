import { basename } from 'node:path';
import { caseDirs, EVALS_DIR, promptOf } from './eval-files.ts';

function fail(message: string, status: number): never {
  console.error(message);
  process.exit(status);
}

const [name, ...extra] = process.argv.slice(2);
if (name === undefined || extra.length > 0) fail('usage: pnpm evals:prompt <name>', 2);
const dir = caseDirs(EVALS_DIR).find((each) => basename(each) === name);
if (dir === undefined) fail(`no eval is called ${name}`, 1);
process.stdout.write(promptOf(dir));
