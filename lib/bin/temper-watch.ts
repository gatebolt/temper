import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import os from 'node:os';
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
    await run(parseFlags(rest, {}) as Record<string, string | undefined>);
  } else {
    throw new UsageError('usage: temper-watch <run|install|uninstall|status>');
  }
} catch (err) {
  exitWith('temper-watch', err as Error);
}

async function run(flags: Record<string, string | undefined>) {
  const { createClient } = await load('kaneo.ts') as typeof import('../kaneo.ts');
  const { readKaneoKey } = await load('keyfile.ts') as typeof import('../keyfile.ts');
  const { requireGh } = await load('service.ts') as typeof import('../service.ts');
  requireGh((cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  const { githubHost } = await load('githost/github.ts') as typeof import('../githost/github.ts');
  const { runWatcher, UNSANDBOXED_WARNING, VersionChanged } = await load('watch.ts') as typeof import('../watch.ts');
  const { appendEvent, redact } = await load('events.ts') as typeof import('../events.ts');
  const { url, key } = readKaneoKey({ home: os.homedir() });
  const controller = new AbortController();
  let signalled: string | null = null;
  for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) {
    process.on(sig, () => { signalled ??= sig; controller.abort(); });
  }
  if (process.platform !== 'darwin') process.stderr.write(`temper-watch: ${UNSANDBOXED_WARNING.replace(/^watch: /, '')}\n`);
  try {
    await runWatcher({
      client: createClient({ url, token: key }),
      hostFor: (repo: string) => githubHost({ repo }),
      pluginDir: root,
      version,
      claude: flags.claude,
      signal: controller.signal,
    });
  } catch (caught) {
    // Any failure makes systemd start the watcher again, on the new version; the watcher has logged why.
    if (caught instanceof VersionChanged) process.exit(75);
    const err = caught as Error & { detail?: string };
    const message = redact(err.detail ? `${err.message}: ${err.detail}` : err.message, [key]);
    try { appendEvent(`watch: stopped — ${message}`, { secrets: [key] }); } catch { /* no state dir to write to */ }
    process.stderr.write(`temper-watch: ${message}\n`);
    process.exit(1);
  }
  process.exit(0);
}
