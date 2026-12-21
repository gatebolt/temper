import { statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { Memo, Options } from './types.ts';

const GITHUB_TOKEN_ENV = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN'];

// The GitHub tokens the watcher can see, for redaction only: a session's transcript may have found one.
function githubTokens(env: NodeJS.ProcessEnv) {
  const tokens = GITHUB_TOKEN_ENV.map((name) => env[name]).filter(Boolean) as string[];
  try {
    const given = execFileSync('gh', ['auth', 'token'], {
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10_000,
    }).trim();
    if (given) tokens.push(given);
  } catch {
    /* no gh, or not signed in: nothing more to redact */
  }
  return tokens;
}

// Changes whenever gh writes the file it keeps its token in. It is looked at before each line the watcher logs, where
// asking gh itself would hold the watcher up.
export function githubStampOf({ env, home }: Options) {
  const config = env.XDG_CONFIG_HOME || path.join(env.HOME ?? home, '.config');
  try {
    const { ino, size, mtimeNs } = statSync(path.join(env.GH_CONFIG_DIR || path.join(config, 'gh'), 'hosts.yml'), {
      bigint: true,
    });
    return `${ino} ${size} ${mtimeNs}`;
  } catch {
    return 'none';
  }
}

// Adds to what is known: an older token can still be in a transcript.
export function readGithubTokens(o: Options, m: Memo) {
  m.githubStamp = githubStampOf(o);
  for (const token of githubTokens(o.env)) if (!m.secrets.includes(token)) m.secrets.push(token);
}
