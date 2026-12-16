import { redact } from './events.mjs';

const MAX_RETRIES = 5;
const TIMEOUT_MS = 30_000;
const WINDOW_MS = 60_000;
const PER_MINUTE = 80;

export class KaneoError extends Error {
  constructor({ status, code, message }) {
    super(message);
    this.name = 'KaneoError';
    this.status = status;
    this.code = code;
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createClient({ url, token, fetch = globalThis.fetch, sleep = defaultSleep, timeoutMs = TIMEOUT_MS, now = Date.now, perMinute = PER_MINUTE }) {
  const secrets = [token];
  const fail = (status, code, message) =>
    new KaneoError({ status, code, message: redact(message, secrets) });

  // Start times of recent attempts: Kaneo allows 100 a minute, so the client stays under it on its own.
  let starts = [];
  const prune = () => { starts = starts.filter((s) => s > now() - WINDOW_MS); };

  async function admit() {
    for (;;) {
      prune();
      // A start that would make `perMinute` in the window waits.
      if (starts.length < perMinute - 1) break;
      await sleep(Math.max(1, starts[0] + WINDOW_MS - now()));
    }
    starts.push(now());
  }

  async function request(method, path, body) {
    for (let attempt = 0; ; attempt++) {
      let res;
      let text;
      await admit();
      try {
        res = await fetch(`${url}/api${path}`, {
          method,
          // A server that takes the connection and never answers would hold the loop's budget checks.
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          // Card and comment bodies are written by sessions that hold the token: it never reaches the board.
          body: body === undefined ? undefined : JSON.stringify(body, (k, v) => (typeof v === 'string' ? redact(v, secrets) : v)),
        });
        text = await res.text();
      } catch (err) {
        if (err.name === 'TimeoutError') throw fail(0, 'NETWORK', `Kaneo did not answer ${method} ${path} within ${timeoutMs / 1000} s`);
        throw fail(0, 'NETWORK', `Kaneo request failed: ${err.message}`);
      }
      if (res.status === 429 && attempt < MAX_RETRIES) {
        const seconds = Number(res.headers.get('retry-after'));
        await sleep((Number.isFinite(seconds) && seconds > 0 ? seconds : 1) * 1000);
        continue;
      }
      let data;
      try { data = text ? JSON.parse(text) : undefined; } catch { data = undefined; }
      if (res.ok) return data;
      if (res.status === 401) throw fail(401, data?.code ?? 'UNAUTHORIZED', 'Kaneo rejected the token (401)');
      throw fail(res.status, data?.code, data?.message ?? `Kaneo answered ${res.status} for ${method} ${path}`);
    }
  }

  return {
    request,
    recentRequests() { prune(); return starts.length; },
  };
}
