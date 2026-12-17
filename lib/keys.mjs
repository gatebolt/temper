// The watcher's keys on the bot account. Its own key lives only in memory and is swapped before Kaneo's one-day
// expiry; every `temper …` key the bot holds is temper's, so one left by a crash is deleted at startup.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { withSession } from './kaneo-auth.mjs';
import { createClient } from './kaneo.mjs';
import { BOT_ROLE } from './rights.mjs';

export const SWAP_AFTER_MS = 22 * 3_600_000;

const keyLine = (verb, k) => `watch: key — ${verb} ${k.name} (id ${k.id}, starts ${k.start})`
  + (k.expiresAt ? `, expires ${k.expiresAt}` : '');

// `board` is (projectId) => board, for the session keys' records on their cards. `fetch` and `perMinute` go to the
// Kaneo client.
export function keyManager({ login, now = Date.now, post, secrets, keysDir, board, fetch, perMinute }) {
  let user = null;
  let current = null;
  let swapProblem = null;
  if (!secrets.includes(login.password)) secrets.push(login.password);
  const session = (fn) => withSession({ ...login, fetch }, fn);

  async function createWatcherKey(s) {
    const name = `temper watcher ${new Date(now()).toISOString()}`;
    const made = await s.createKey(name);
    secrets.push(made.key);
    const client = createClient({ url: login.url, token: made.key, ...(fetch ? { fetch } : {}),
      ...(perMinute ? { perMinute } : {}) });
    return { ...made, name, createdAt: now(), client };
  }

  // A board built on client() keeps working across a swap: each request goes to the key current at the time.
  const client = {
    request: (...args) => current.client.request(...args),
    recentRequests: () => current?.client.recentRequests() ?? 0,
  };

  return {
    board,
    async start() {
      const lines = [];
      await session(async (s) => {
        user = s.user;
        for (const invite of await s.listInvites()) {
          if (invite.role !== BOT_ROLE) continue;
          await s.acceptInvite(invite.id);
          lines.push(`watch: joined workspace ${invite.organizationId} as ${BOT_ROLE}`);
        }
        for (const k of await s.listKeys()) {
          if (!k.name?.startsWith('temper ')) continue;
          await s.deleteKey(k.id);
          lines.push(keyLine('deleted', k));
        }
        if (existsSync(keysDir)) for (const f of readdirSync(keysDir)) rmSync(path.join(keysDir, f), { force: true });
        current = await createWatcherKey(s);
      });
      post(`watch: acting as ${user.name} (${user.email})`);
      for (const line of lines) post(line);
      post(keyLine('created', current));
      return { user };
    },
    client: () => client,
    botUser: () => user,
    // New key first, then the old one goes: a request never finds no key. A failure is said once and tried again.
    async maybeSwapWatcherKey() {
      if (!current || now() - current.createdAt < SWAP_AFTER_MS) return;
      try {
        await session(async (s) => {
          const old = current;
          current = await createWatcherKey(s);
          post(keyLine('swapped', current));
          await s.deleteKey(old.id);
          post(keyLine('deleted', old));
        });
        swapProblem = null;
      } catch (err) {
        const why = `watch: note — could not swap the watcher's key: ${err.message}`;
        if (swapProblem !== why) post(why);
        swapProblem = why;
      }
    },
    async stop() {
      if (!current) return;
      const old = current;
      await session((s) => s.deleteKey(old.id));
      current = null;
      post(keyLine('deleted', old));
    },
  };
}
