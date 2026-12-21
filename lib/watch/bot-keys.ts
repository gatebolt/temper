import path from 'node:path';
import { BotLoginError } from '../kaneo-auth.ts';
import { keyManager } from '../keys.ts';
import type { KeyManager } from '../keys.ts';
import { KeyFileError, readBotLogin, readKaneoKey } from '../keyfile.ts';
import { firstLine, oneLine } from './text.ts';
import { WatchRefused } from './refusals.ts';
import type { Memo, Options } from './types.ts';
import { writeStatus } from './status.ts';
import { readGithubTokens } from './github-tokens.ts';

// Signs in as the bot once per memo: accepts its invites, clears leftover keys and makes the watcher's key. A bot
// file or login that can't be used is a WatchRefused.
export async function startKeys(o: Options, m: Memo) {
  readGithubTokens(o, m);
  if (!m.started) {
    // Neither the watcher nor its card sessions use the user's key; it is redacted in case a session finds it.
    try {
      const { key } = readKaneoKey({ home: o.home });
      if (!m.secrets.includes(key)) m.secrets.push(key);
    } catch {
      /* no usable key file: nothing of it to redact */
    }
    try {
      m.login ??= readBotLogin({ home: o.home });
    } catch (err) {
      if (err instanceof KeyFileError) throw new WatchRefused(oneLine(err.message));
      throw err;
    }
    o.kaneo = { url: m.login.url };
    m.keys ??= keyManager({
      login: m.login,
      now: o.now,
      post: o.post,
      secrets: m.secrets,
      keysDir: path.join(o.paths.state, 'keys'),
      board: (projectId) => m.ctxs?.find((c) => c.projectId === projectId)?.board,
      fetch: o.fetch,
      sleep: m.kaneoUntil.sleep,
      perMinute: o.perMinute,
      onJoin: (workspaceId) => m.rights.delete(workspaceId),
    });
    try {
      await m.keys.start();
    } catch (err) {
      if (err instanceof BotLoginError && err.code === 'SIGN_IN' && /\bINVALID_ORIGIN\b/.test(err.message)) {
        throw new WatchRefused(
          `could not sign in as ${m.login.email}: ${err.message}. The url in ` +
            '~/.config/temper/kaneo-bot must be the address Kaneo is set up with (KANEO_CLIENT_URL or KANEO_API_URL)',
        );
      }
      if (err instanceof BotLoginError && err.code === 'SIGN_IN') {
        throw new WatchRefused(
          `could not sign in as ${m.login.email}: ${err.message}. Check the email and password ` +
            'in ~/.config/temper/kaneo-bot',
        );
      }
      if (err instanceof BotLoginError && err.code === 'NETWORK') throw new WatchRefused(err.message);
      throw err;
    }
    m.started = true;
    // Reading the boards can take minutes, with clones to make.
    writeStatus(o, m);
  }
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
