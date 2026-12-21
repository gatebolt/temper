import { statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { BotLoginError } from '../kaneo-auth.ts';
import { keyManager } from '../keys.ts';
import type { KeyManager } from '../keys.ts';
import { KeyFileError, readBotLogin, readKaneoKey } from '../keyfile.ts';
import { type Options, type Memo, firstLine, oneLine } from './options.ts';
import { writeStatus } from './status.ts';
import { WatchRefused, stopFor } from './refusals.ts';

const GITHUB_TOKEN_ENV = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN'];

// The GitHub tokens the watcher can see, for redaction only: a session's transcript may have found one.
function githubTokens(env: NodeJS.ProcessEnv) {
  const tokens = GITHUB_TOKEN_ENV.map((name) => env[name]).filter(Boolean) as string[];
  try {
    const given = execFileSync('gh', ['auth', 'token'], {
      env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000,
    }).trim();
    if (given) tokens.push(given);
  } catch { /* no gh, or not signed in: nothing more to redact */ }
  return tokens;
}

// Changes whenever gh writes the file it keeps its token in. It is looked at before each line the watcher logs, where
// asking gh itself would hold the watcher up.
export function githubStampOf({ env, home }: Options) {
  const config = env.XDG_CONFIG_HOME || path.join(env.HOME ?? home, '.config');
  try {
    const { ino, size, mtimeNs } = statSync(path.join(env.GH_CONFIG_DIR || path.join(config, 'gh'), 'hosts.yml'),
      { bigint: true });
    return `${ino} ${size} ${mtimeNs}`;
  } catch { return 'none'; }
}

// Adds to what is known: an older token can still be in a transcript.
export function readGithubTokens(o: Options, m: Memo) {
  m.githubStamp = githubStampOf(o);
  for (const token of githubTokens(o.env)) if (!m.secrets.includes(token)) m.secrets.push(token);
}

// Neither the watcher nor its card sessions use the user's key; it is redacted in case a session finds it.
function redactUserKey(o: Options, m: Memo) {
  try {
    const { key } = readKaneoKey({ home: o.home });
    if (!m.secrets.includes(key)) m.secrets.push(key);
  } catch { /* no usable key file: nothing of it to redact */ }
}

function readLogin(o: Options, m: Memo) {
  try {
    return (m.login ??= readBotLogin({ home: o.home }));
  } catch (err) {
    if (err instanceof KeyFileError) throw new WatchRefused(oneLine(err.message));
    throw err;
  }
}

// A sign-in or network failure the user can fix is a WatchRefused saying how; any other error goes on as it is.
function refusalForStartFailure(err: unknown, email: string): unknown {
  if (!(err instanceof BotLoginError)) return err;
  if (err.code === 'SIGN_IN' && /\bINVALID_ORIGIN\b/.test(err.message)) {
    return new WatchRefused(`could not sign in as ${email}: ${err.message}. The url in `
      + '~/.config/temper/kaneo-bot must be the address Kaneo is set up with (KANEO_CLIENT_URL or KANEO_API_URL)');
  }
  if (err.code === 'SIGN_IN') {
    return new WatchRefused(`could not sign in as ${email}: ${err.message}. Check the email and password `
      + 'in ~/.config/temper/kaneo-bot');
  }
  return err.code === 'NETWORK' ? new WatchRefused(err.message) : err;
}

async function firstStart(o: Options, m: Memo) {
  redactUserKey(o, m);
  const login = readLogin(o, m);
  o.kaneo = { url: login.url };
  m.keys ??= keyManager({
    login, now: o.now, post: o.post, secrets: m.secrets, keysDir: path.join(o.paths.state, 'keys'),
    board: (projectId) => m.ctxs?.find((c) => c.projectId === projectId)?.board, fetch: o.fetch, sleep: m.kaneoUntil.sleep,
    perMinute: o.perMinute, onJoin: (workspaceId) => m.rights.delete(workspaceId),
  });
  try {
    await m.keys.start();
  } catch (err) {
    throw refusalForStartFailure(err, login.email);
  }
  m.started = true;
  // Reading the boards can take minutes, with clones to make.
  writeStatus(o, m);
}

// Signs in as the bot once per memo: accepts its invites, clears leftover keys and makes the watcher's key. A bot
// file or login that can't be used is a WatchRefused.
export async function startKeys(o: Options, m: Memo) {
  readGithubTokens(o, m);
  if (!m.started) await firstStart(o, m);
  o.keys = m.keys;
  o.client = (m.keys as KeyManager).client();
}

export async function stopKeys(o: Options, m: Memo) {
  if (!m.started) return;
  try {
    await (m.keys as KeyManager).stop();
  } catch (err) {
    o.post(`watch: note — could not delete the watcher's key: ${firstLine(err)}`);
  }
}

// A 401 means Kaneo no longer takes the watcher's key (it was deleted, or expired while the VM slept): one new key
// is tried before the watcher stops.
export async function renewWatcherKey(o: Options, m: Memo) {
  o.post("watch: note — Kaneo rejected the watcher's key (401); signing in again for a new one");
  try {
    await (m.keys as KeyManager).renewWatcherKey();
  } catch (err) {
    if (o.signal?.aborted) return;
    stopFor(o, m, new Error(`Kaneo rejected the watcher's key, and a new one could not be made: ${(err as Error).message}`));
  }
}
