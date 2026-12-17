// The watcher's own process, as the service starts it. The caller reads the version before it loads this module, since
// npm may replace both while the watcher starts.
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { appendEvent, redact } from '../events.ts';
import { githubHost } from '../githost/github.ts';
import { createClient } from '../kaneo.ts';
import { readKaneoKey } from '../keyfile.ts';
import { checkGh } from '../preflight.cjs';
import { UNSANDBOXED_WARNING, VersionChanged, runWatcher } from '../watch.ts';

// The gh the watcher calls is new enough, or an Error saying how to get one.
export function requireGh(run: (cmd: string, args: string[]) => string) {
  let printed = '';
  try {
    printed = run('gh', ['--version']);
  } catch {
    /* no gh on PATH */
  }
  const gh = checkGh(printed);
  if (!gh.ok) throw new Error(gh.message);
}

// Returns the exit code once the watcher is told to stop, or must start again; throws when it can't go on.
export async function run({
  version,
  pluginDir,
  claude,
}: {
  version: string | null;
  pluginDir: string;
  claude?: string;
}): Promise<number> {
  requireGh((cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  const { url, key } = readKaneoKey({ home: os.homedir() });
  const controller = new AbortController();
  for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(sig, () => controller.abort());
  if (process.platform !== 'darwin') {
    process.stderr.write(`temper-watch: ${UNSANDBOXED_WARNING.replace(/^watch: /, '')}\n`);
  }
  try {
    await runWatcher({
      client: createClient({ url, token: key }),
      hostFor: (repo: string) => githubHost({ repo }),
      pluginDir,
      version,
      claude,
      signal: controller.signal,
    });
  } catch (caught) {
    // Any failure makes systemd start the watcher again, on the new version; the watcher has logged why.
    if (caught instanceof VersionChanged) return 75;
    const err = caught as Error & { detail?: string };
    const message = redact(err.detail ? `${err.message}: ${err.detail}` : err.message, [key]);
    try {
      appendEvent(`watch: stopped — ${message}`, { secrets: [key] });
    } catch {
      /* no state dir to write to */
    }
    throw new Error(message);
  }
  return 0;
}
