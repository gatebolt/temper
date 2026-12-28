// The watcher's keys on the bot account. Its own key lives only in memory; each card session's lives in a 0600 file
// its temper-board reads. Both are swapped before Kaneo's one-day expiry. Each name carries a hash of the host, so a key
// a crash left on this host is deleted at startup, and another host's watcher, or a person's key, is never touched.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Board } from './board.ts';
import { withSession } from './kaneo-auth.ts';
import type { BotSession, BotUser, ListedKey, NewKey } from './kaneo-auth.ts';
import { createClient } from './kaneo.ts';
import type { Client } from './kaneo.ts';
import { BOT_ROLE } from './rights.ts';

type BotLogin = { url: string; email: string; password: string };
type HeldKey = NewKey & { name: string; createdAt: number; deletedAt?: number };
type WatcherKey = HeldKey & { client: Client };
export type KeyRecord = {
  name: string; id: string; start: string; createdAt: string; expiresAt: string; deletedAt: string | null;
};
type SessionKeys = {
  ticket: string; projectId: string; file: string; current: HeldKey; used: HeldKey[]; swapProblem: string | null;
  // Kaneo may have more keys of this session than `current`.
  hasOldKeys: boolean;
};

export const SWAP_AFTER_MS = 22 * 3_600_000;

// better-auth refuses a key name over 32 characters. The host is a 4-hex hash, the time to the minute, the ticket cut
// to fit and the session id to its first 8: REPORTS on the card has the key's own id, and links files named by the full
// session id.
export const KEY_NAME_MAX = 32;
const TICKET_MAX = 11;
const hostTag = (host: string) => `temper-${createHash('sha256').update(String(host)).digest('hex').slice(0, 4)}`;
const minute = (at: number) => new Date(at).toISOString().replace(/\D/g, '').slice(2, 12);
export function shortTicket(ticket: string) {
  if (ticket.length <= TICKET_MAX) return ticket;
  const [, prefix, number] = /^(.*?)(-\d+)?$/.exec(ticket) as RegExpExecArray;
  return number && number.length < TICKET_MAX ? prefix.slice(0, TICKET_MAX - number.length) + number : ticket.slice(-TICKET_MAX);
}

const keyTempOf = (file: string) => `${file}.tmp`;

// `temper-<hash> watcher <YYMMDDhhmm>` and `temper-<hash> <TICKET> <8 hex>`; `ours` matches only those two.
export const keyNames = (host: string) => {
  const tag = hostTag(host);
  return {
    watcher: (at: number) => `${tag} watcher ${minute(at)}`,
    session: (ticket: string, sessionId: string) => `${tag} ${shortTicket(ticket)} ${String(sessionId).slice(0, 8)}`,
    ours: new RegExp(`^${tag} (watcher \\d{10}|[A-Za-z0-9-]{1,${TICKET_MAX}} [0-9a-f]{8})$`),
  };
};

// Deletes the keys that this host's watchers left on the bot account: never another host's, nor a person's.
export async function deleteHostKeys(s: Pick<BotSession, 'listKeys' | 'deleteKey'>, host: string,
  onDeleted: (key: ListedKey) => void) {
  const { ours } = keyNames(host);
  for (const k of await s.listKeys()) {
    if (!ours.test(k.name ?? '')) continue;
    await s.deleteKey(k.id);
    onDeleted(k);
  }
}

const keyLine = (verb: string, k: { name: string | null; id: string; start: string; expiresAt?: string }) => `watch: key — ${verb} ${k.name} (id ${k.id}, starts ${k.start})`
  + (k.expiresAt ? `, expires ${k.expiresAt}` : '');

// `board` is (projectId) => board, for the session keys' records on their cards.
export function keyManager({ login, now = Date.now, post, secrets, keysDir, board, fetch, sleep, perMinute,
  host = os.hostname(), onJoin = () => {} }: {
  login: BotLogin; now?: () => number; post: (line: string) => void; secrets: string[]; keysDir: string;
  board: (projectId: string) => Pick<Board, 'comment'> | undefined; fetch?: typeof globalThis.fetch;
  sleep?: (ms: number) => Promise<void>; perMinute?: number;
  host?: string; onJoin?: (workspaceId: string) => void;
}) {
  const names = keyNames(host);
  let user: BotUser | null = null;
  let current: WatcherKey | null = null;
  let swapProblem: string | null = null;
  let signedIn: number | null = null;
  let inviteProblem: string | null = null;
  const sessions = new Map<string, SessionKeys>();
  if (!secrets.includes(login.password)) secrets.push(login.password);

  // Only ai-snr-dev invites: the bot never joins with other rights. A failure is said once and doesn't stop the
  // sign-in's own work.
  async function acceptInvites(s: BotSession, say: (line: string) => void) {
    try {
      for (const invite of await s.listInvites()) {
        if (invite.role !== BOT_ROLE) continue;
        await s.acceptInvite(invite.id);
        say(`watch: joined workspace ${invite.organizationId} as ${BOT_ROLE}`);
        onJoin(invite.organizationId);
      }
      inviteProblem = null;
    } catch (err) {
      const why = `watch: note — could not accept the bot's invites: ${(err as Error).message}`;
      if (inviteProblem !== why) say(why);
      inviteProblem = why;
    }
  }

  // Every sign-in accepts the bot's open invites first, so a newly linked board is picked up without a restart.
  const session = <T>(fn: (s: BotSession) => Promise<T>, say = post) => withSession({ ...login, fetch }, async (s) => {
    signedIn = now();
    await acceptInvites(s, say);
    return fn(s);
  });

  async function createWatcherKey(s: BotSession): Promise<WatcherKey> {
    const name = names.watcher(now());
    const made = await s.createKey(name);
    secrets.push(made.key);
    const client = createClient({ url: login.url, token: made.key, ...(fetch ? { fetch } : {}), ...(sleep ? { sleep } : {}),
      ...(perMinute ? { perMinute } : {}) });
    return { ...made, name, createdAt: now(), client };
  }

  async function createSessionKey(s: BotSession, name: string): Promise<HeldKey> {
    const made = await s.createKey(name);
    secrets.push(made.key);
    return { ...made, name, createdAt: now() };
  }

  // Written whole under a new name, then renamed over the old: temper-board never reads half a file.
  function writeKeyFile(file: string, key: string) {
    mkdirSync(keysDir, { recursive: true, mode: 0o700 });
    const temp = keyTempOf(file);
    writeFileSync(temp, `url=${login.url}\nkey=${key}\n`, { mode: 0o600 });
    renameSync(temp, file);
  }

  function deleteKeyFile(file: string, name: string, say: (line: string) => void) {
    try {
      rmSync(file, { force: true });
    } catch (err) {
      say(`watch: note — could not delete ${name}'s key file: ${(err as Error).message}`);
    }
  }

  // The session reads its key from the file, so the new one counts only once it is there.
  async function swapSessionKey(s: BotSession, held: SessionKeys) {
    // First, as Kaneo can make a key and its answer is lost.
    held.hasOldKeys = true;
    const made = await createSessionKey(s, held.current.name);
    held.used.push(made);
    writeKeyFile(held.file, made.key);
    held.current = made;
    post(keyLine('swapped', made));
  }

  // By name, as Kaneo can have one whose id temper never got.
  async function deleteOldKeys(s: BotSession, held: SessionKeys, say: (line: string) => void) {
    const { current: newest } = held;
    for (const k of await s.listKeys()) {
      if (k.name !== newest.name || k.id === newest.id) continue;
      await s.deleteKey(k.id);
      say(keyLine('deleted', k));
    }
    for (const k of held.used) if (k !== newest) k.deletedAt ??= now();
    held.hasOldKeys = false;
  }

  const record = (k: HeldKey): KeyRecord => ({ name: k.name, id: k.id, start: k.start, createdAt: new Date(k.createdAt).toISOString(),
    expiresAt: k.expiresAt, deletedAt: k.deletedAt ? new Date(k.deletedAt).toISOString() : null });

  // A board built on client() keeps working across a swap: each request goes to the key current at the time.
  const client: Client = {
    request: (...args) => (current as WatcherKey).client.request(...args),
    recentRequests: () => current?.client.recentRequests() ?? 0,
  };

  return {
    board,
    async start() {
      const lines: string[] = [];
      await session(async (s) => {
        user = s.user;
        await deleteHostKeys(s, host, (k) => lines.push(keyLine('deleted', k)));
        if (existsSync(keysDir)) for (const f of readdirSync(keysDir)) rmSync(path.join(keysDir, f), { force: true });
        current = await createWatcherKey(s);
      }, (line) => lines.push(line));
      post(`watch: acting as ${(user as unknown as BotUser).name} (${(user as unknown as BotUser).email})`);
      for (const line of lines) post(line);
      post(keyLine('created', current as unknown as WatcherKey));
      return { user: user as unknown as BotUser };
    },
    // A sign-in only to accept invites, when none has happened for `everyMs`: an idle watcher still finds a
    // workspace it was invited to.
    async maybeAcceptInvites(everyMs: number) {
      if (signedIn !== null && now() - signedIn < everyMs) return;
      try {
        await session(async () => {});
      } catch (err) {
        const why = `watch: note — could not accept the bot's invites: ${(err as Error).message}`;
        if (inviteProblem !== why) post(why);
        inviteProblem = why;
      }
    },
    client: () => client,
    botUser: () => user,
    // New key first, then the old one goes: a request never finds no key. A failure is said once and tried again.
    async maybeSwapWatcherKey() {
      if (!current || now() - current.createdAt < SWAP_AFTER_MS) return false;
      try {
        await session(async (s) => {
          const old = current as WatcherKey;
          current = await createWatcherKey(s);
          post(keyLine('swapped', current));
          await s.deleteKey(old.id);
          post(keyLine('deleted', old));
        });
        swapProblem = null;
        return true;
      } catch (err) {
        const why = `watch: note — could not swap the watcher's key: ${(err as Error).message}`;
        if (swapProblem !== why) post(why);
        swapProblem = why;
        return false;
      }
    },
    // For a watcher key Kaneo no longer takes (deleted by hand, say): a new one, and the old one deleted if it can be.
    async renewWatcherKey() {
      const old = current;
      await session(async (s) => {
        current = await createWatcherKey(s);
        post(keyLine('created', current));
        if (old) await s.deleteKey(old.id).then(() => post(keyLine('deleted', old)), () => {});
      });
    },
    async sessionKey({ ticket, sessionId, projectId }: { ticket: string; sessionId: string; projectId: string }) {
      const file = path.join(keysDir, sessionId);
      const key = await session((s) => createSessionKey(s, names.session(ticket, sessionId)));
      // Held before its file is written: when that fails, endSession still finds the key to delete.
      sessions.set(sessionId, { ticket, projectId, file, current: key, used: [key], swapProblem: null, hasOldKeys: false });
      post(keyLine('created', key));
      writeKeyFile(file, key.key);
      return { file, record: record(key) };
    },
    // As the watcher's own swap, and said on the card too: the session goes on with the new key from the same file. The
    // old key goes at a later call when Kaneo does not delete it now.
    async maybeSwapSessionKey(sessionId: string) {
      const held = sessions.get(sessionId);
      if (!held) return null;
      const old = held.current;
      const isDue = now() - old.createdAt >= SWAP_AFTER_MS;
      if (!isDue && !held.hasOldKeys) return null;
      try {
        await session(async (s) => {
          // Before another one is made, as a swap that fails at each call would leave a key each time.
          if (held.hasOldKeys) await deleteOldKeys(s, held, post);
          if (!isDue) return;
          await swapSessionKey(s, held);
          await deleteOldKeys(s, held, post);
        });
        held.swapProblem = null;
      } catch (err) {
        const failed = isDue && held.current === old ? `swap ${old.name}'s key` : `delete ${old.name}'s old key`;
        const why = `watch: note — could not ${failed}: ${(err as Error).message}`;
        if (held.swapProblem !== why) post(why);
        held.swapProblem = why;
      }
      const next = held.current;
      if (next === old) return null;
      await board(held.projectId)?.comment(held.ticket, `Key swapped — ${old.name} (${old.id}, starts ${old.start}) → `
        + `${next.id}, starts ${next.start}`).catch((err) => post(`watch: note — could not say the key swap on `
        + `${held.ticket}: ${(err as Error).message}`));
      return record(next);
    },
    // Every key the session held, oldest first. A key Kaneo won't delete is said, and the next start deletes it.
    async endSession(sessionId: string): Promise<KeyRecord[]> {
      const held = sessions.get(sessionId);
      if (!held) return [];
      sessions.delete(sessionId);
      const last = held.current;
      const lines: string[] = [];
      const postLater = (line: string) => lines.push(line);
      for (const file of [held.file, keyTempOf(held.file)]) deleteKeyFile(file, last.name, postLater);
      try {
        await session(async (s) => {
          await s.deleteKey(last.id);
          last.deletedAt = now();
          postLater(keyLine('deleted', last));
          if (held.hasOldKeys) await deleteOldKeys(s, held, postLater);
        }, postLater);
      } catch (err) {
        postLater(`watch: note — could not delete ${last.name}'s key: ${(err as Error).message}`);
      }
      for (const line of lines) {
        try {
          post(line);
        } catch {
          // A full disk refuses the event log: the caller still has to get the records.
        }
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
export type KeyManager = ReturnType<typeof keyManager>;
