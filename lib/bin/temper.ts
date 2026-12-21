import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readVersion } from '../version.ts';

const root = join(dirname(realpathSync(fileURLToPath(import.meta.url))), '..', '..');
// Read before the code it names is loaded: npm may replace both while this starts. So every other module of temper's
// is imported below, never at the top.
const version = readVersion(root);
const RUN_HELP = `Usage: temper run [--claude <path>]

The watcher itself, as its service runs it. To switch the service on, use
temper start.
`;
const { exitWith, UsageError } = await import('../cli.ts');

try {
  const argv = process.argv.slice(2);
  if (argv[0] === 'run') process.exit(await run(argv.slice(1)));
  process.exit(argv[0] === 'watchdog' ? await watchdog() : await command(argv));
} catch (err) {
  exitWith('temper', err as Error);
}

async function command(argv: string[]) {
  const { main } = await import('../vm/main.ts');
  const { realVm } = await import('../vm/context.ts');
  return main(argv, realVm());
}

// What the watchdog's service runs. The help leaves it out.
async function watchdog() {
  const { homedir } = await import('node:os');
  const { serve } = await import('../watchdog/run.ts');
  return serve({ home: homedir() });
}

// What the service runs. The help leaves it out.
async function run(args: string[]) {
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(RUN_HELP);
    return 0;
  }
  const { refusal, surroundings } = await import('../vm/context.ts');
  const refused = refusal(surroundings());
  if (refused) {
    process.stderr.write(`${refused}\n`);
    return 1;
  }
  let claude;
  try {
    ({ claude } = parseArgs({ args, options: { claude: { type: 'string' } } }).values);
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  const { run: runWatcher } = await import('../vm/run.ts');
  return runWatcher({ version, pluginDir: root, claude });
}
