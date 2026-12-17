import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(realpathSync(fileURLToPath(import.meta.url))), '..', '..');
// tsc leaves a .ts name in a string alone, so the compiled copy swaps the extension here.
const ext = import.meta.url.endsWith('.ts') ? '.ts' : '.js';
const load = (name: string) => import(pathToFileURL(join(root, 'lib', name.replace(/\.ts$/, ext))).href);
// Read before the code it names is loaded: npm may replace both while this starts.
const version = (await load('version.ts') as typeof import('../version.ts')).readVersion(root);
const { exitWith, parseFlags, UsageError } = await load('cli.ts') as typeof import('../cli.ts');

const [verb, ...rest] = process.argv.slice(2);
try {
  if (verb === 'install') {
    const file = (await load('service.ts') as typeof import('../service.ts')).install();
    process.stdout.write(`installed ${file} and started temper-watch\n`);
  } else if (verb === 'uninstall') {
    (await load('service.ts') as typeof import('../service.ts')).uninstall();
    process.stdout.write('temper-watch stopped and its unit removed\n');
  } else if (verb === 'status') {
    process.stdout.write(`${(await load('service.ts') as typeof import('../service.ts')).status()}\n`);
  } else if (verb === 'run') {
    const { claude } = parseFlags(rest, {}) as Record<string, string | undefined>;
    const { run } = await load('vm/run.ts') as typeof import('../vm/run.ts');
    process.exit(await run({ version, pluginDir: root, claude }));
  } else {
    throw new UsageError('usage: temper-watch <run|install|uninstall|status>');
  }
} catch (err) {
  exitWith('temper-watch', err as Error);
}
