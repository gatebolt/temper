// The Flow lead's board writes, one at a time and in order, at most `perMinute` in any rolling minute: Kaneo allows
// 100. A write that fails for a while (a server error, a rate limit, the network) is said and tried again after a
// growing wait, and the writes behind it wait. One refused for good (any other 4xx: a 403, a deleted card's 404) is
// said once, recorded and dropped.
const MINUTE = 60_000;
const FIRST_RETRY_MS = 1000;
const LAST_RETRY_MS = MINUTE;

export type Write = () => Promise<void>;

export type FailedWrite = { at: number; error: string };

export type WriteQueue = {
  push(write: Write): void;
  // The writes dropped as refused for good, oldest first.
  failed(): FailedWrite[];
  // Resolves once every write pushed so far is done.
  flush(): Promise<void>;
};

const firstLine = (err: unknown) => String((err as Error)?.message ?? err).split('\n')[0];

// A status Kaneo (or the board, for a card it can't find) gave: 4xx but a timeout or a rate limit won't change.
const refusedForGood = (err: unknown) => {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 408 && status !== 429;
};

export function createWriteQueue({
  perMinute = 100,
  now,
  sleep,
  say,
}: {
  perMinute?: number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  say: (line: string) => void;
}): WriteQueue {
  const queue: Write[] = [];
  // When each write in the last minute was tried, oldest first; a retry is a request too.
  const tried: number[] = [];
  const dropped: FailedWrite[] = [];
  let draining: Promise<void> | null = null;

  async function roomForOne() {
    for (;;) {
      while (tried.length && tried[0] <= now() - MINUTE) tried.shift();
      if (tried.length < perMinute) return;
      await sleep(tried[0] + MINUTE - now());
    }
  }

  async function writeOne(write: Write) {
    for (let wait = FIRST_RETRY_MS; ; wait = Math.min(wait * 2, LAST_RETRY_MS)) {
      await roomForOne();
      tried.push(now());
      try {
        return await write();
      } catch (err) {
        if (refusedForGood(err)) {
          dropped.push({ at: now(), error: firstLine(err) });
          say(`watch: note — a board write was refused (${firstLine(err)}); dropped it`);
          return;
        }
        say(`watch: note — a board write failed (${firstLine(err)}); trying again in ${wait / 1000} s`);
        await sleep(wait);
      }
    }
  }

  async function drain() {
    while (queue.length) {
      await writeOne(queue[0]);
      queue.shift();
    }
    draining = null;
  }

  return {
    push(write) {
      queue.push(write);
      draining ??= drain();
    },
    failed: () => [...dropped],
    flush: () => draining ?? Promise.resolve(),
  };
}
