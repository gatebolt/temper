// The watcher's keys on the bot account. Its own key lives only in memory; each card session's lives in a 0600 file
// its temper-board reads. Both are swapped before Kaneo's one-day expiry, and every `temper …` key the bot holds is
// temper's, so one left by a crash is deleted at startup.
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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
  const sessions = new Map();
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

  async function createSessionKey(s, name) {
    const made = await s.createKey(name);
    secrets.push(made.key);
    return { ...made, name, createdAt: now() };
  }

  // Written whole under a new name, then renamed over the old: temper-board never reads half a file.
  function writeKeyFile(file, key) {
    mkdirSync(keysDir, { recursive: true, mode: 0o700 });
    const temp = `${file}.tmp`;
    writeFileSync(temp, `url=${login.url}\nkey=${key}\n`, { mode: 0o600 });
    renameSync(temp, file);
  }

  const record = (k) => ({ name: k.name, id: k.id, start: k.start, createdAt: new Date(k.createdAt).toISOString(),
    expiresAt: k.expiresAt, deletedAt: k.deletedAt ? new Date(k.deletedAt).toISOString() : null });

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
    // True when it swapped.
    async maybeSwapWatcherKey() {
      if (!current || now() - current.createdAt < SWAP_AFTER_MS) return false;
      try {
        await session(async (s) => {
          const old = current;
          current = await createWatcherKey(s);
          post(keyLine('swapped', current));
          await s.deleteKey(old.id);
          post(keyLine('deleted', old));
        });
        swapProblem = null;
        return true;
      } catch (err) {
        const why = `watch: note — could not swap the watcher's key: ${err.message}`;
        if (swapProblem !== why) post(why);
        swapProblem = why;
        return false;
      }
    },
    async sessionKey({ ticket, sessionId, projectId }) {
      const file = path.join(keysDir, sessionId);
      const key = await session((s) => createSessionKey(s, `temper ${ticket} ${sessionId}`));
      writeKeyFile(file, key.key);
      sessions.set(sessionId, { ticket, projectId, file, current: key, used: [key], swapProblem: null });
      post(keyLine('created', key));
      return { file, record: record(key) };
    },
    // As the watcher's own swap, and said on the card too: the session goes on with the new key from the same file.
    async maybeSwapSessionKey(sessionId) {
      const held = sessions.get(sessionId);
      if (!held || now() - held.current.createdAt < SWAP_AFTER_MS) return null;
      const old = held.current;
      try {
        await session(async (s) => {
          held.current = await createSessionKey(s, old.name);
          held.used.push(held.current);
          writeKeyFile(held.file, held.current.key);
          post(keyLine('swapped', held.current));
          await s.deleteKey(old.id);
          old.deletedAt = now();
          post(keyLine('deleted', old));
        });
        held.swapProblem = null;
      } catch (err) {
        const why = `watch: note — could not swap ${old.name}'s key: ${err.message}`;
        if (held.swapProblem !== why) post(why);
        held.swapProblem = why;
        return null;
      }
      const next = held.current;
      await board(held.projectId)?.comment(held.ticket, `Key swapped — ${old.name} (${old.id}, starts ${old.start}) → `
        + `${next.id}, starts ${next.start}`).catch((err) => post(`watch: note — could not say the key swap on `
        + `${held.ticket}: ${err.message}`));
      return record(next);
    },
    // Every key the session held, oldest first. A key Kaneo won't delete is said, and the next start deletes it.
    async endSession(sessionId) {
      const held = sessions.get(sessionId);
      if (!held) return [];
      sessions.delete(sessionId);
      rmSync(held.file, { force: true });
      const last = held.current;
      try {
        await session((s) => s.deleteKey(last.id));
        last.deletedAt = now();
        post(keyLine('deleted', last));
      } catch (err) {
        post(`watch: note — could not delete ${last.name}'s key: ${err.message}`);
      }
      return held.used.map(record);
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
