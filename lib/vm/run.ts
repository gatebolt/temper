// The watcher's own process, as the service starts it. The caller reads the version before it loads this module, since
// npm may replace both while the watcher starts.
import { execFileSync } from 'node:child_process';
import { appendEvent, redact } from '../events.ts';
import { githubHost } from '../githost/github.ts';
import { readBotLogin, readKaneoKey } from '../keyfile.ts';
import { checkGh } from '../preflight.cjs';
import { runWatcher } from '../watch.ts';
import { UNSANDBOXED_WARNING, VersionChanged } from '../watch/refusals.ts';
import { readWatchSettings } from '../watch/settings.ts';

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

// The bot password and the user's key, where their files can be read, kept out of the stop message.
function knownSecrets() {
  const secrets: string[] = [];
  try {
    secrets.push(readBotLogin().password);
  } catch {
    /* no usable bot file */
  }
  try {
    secrets.push(readKaneoKey().key);
  } catch {
    /* no usable key file */
  }
  return secrets;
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
  const controller = new AbortController();
  for (const sig of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(sig, () => controller.abort());
  // Only "off" runs cards on the VM. Any other sandbox, or a watch.json that can't be read, is runWatcher's to refuse.
  let unsandboxed = false;
  try {
    unsandboxed = readWatchSettings().sandbox === 'off';
  } catch {
    // unreadable
  }
  if (process.platform !== 'darwin' && unsandboxed) {
    process.stderr.write(`temper: ${UNSANDBOXED_WARNING.replace(/^watch: /, '')}\n`);
  }
  try {
    await runWatcher({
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
    const secrets = knownSecrets();
    const message = redact(err.detail ? `${err.message}: ${err.detail}` : err.message, secrets);
    try {
      appendEvent(`watch: stopped — ${message}`, { secrets });
    } catch {
      /* no state dir to write to */
    }
    throw new Error(message);
  }
  return 0;
}
