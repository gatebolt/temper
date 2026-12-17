// Signs in as the bot account and manages its short-lived API keys. Key management needs a signed-in
// session; an API key can't do it. Plain fetch, no throttle: a use makes only a handful of calls.
const TIMEOUT_MS = 30_000;
const KEY_LIFETIME_SECONDS = 86400;

export class BotLoginError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BotLoginError';
    this.code = code;
  }
}

// Only a refused sign-in is SIGN_IN (a 5xx or 429 one is NETWORK); any other refusal, once signed in, is REQUEST.
async function call({ url, fetch: fetchFn = fetch }, path, { method = 'GET', token, body, refused = 'REQUEST' } = {}) {
  let res;
  try {
    res = await fetchFn(`${url}/api/auth/${path}`, {
      method,
      // Node's fetch sends Sec-Fetch-Mode, so better-auth checks a sign-in's origin: it must be one Kaneo trusts, which
      // its own address is.
      headers: {
        origin: new URL(url).origin,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new BotLoginError('NETWORK', `could not reach Kaneo at ${url}: ${err.name}`);
  }
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = payload?.code ?? 'ERROR';
    // A busy or failing server says nothing about the email and password.
    const busy = refused === 'SIGN_IN' && (res.status >= 500 || res.status === 429);
    throw new BotLoginError(busy ? 'NETWORK' : refused, `Kaneo refused ${method} ${path}: ${res.status} ${code}`);
  }
  return payload;
}

// Names the call, rather than leaving an odd answer to a TypeError later.
function shaped(payload, ok, method, path) {
  if (!ok(payload)) throw new BotLoginError('REQUEST', `Kaneo answered ${method} ${path} with an unexpected shape`);
  return payload;
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const LIST_PAGE = 100;

export async function withSession({ url, email, password, fetch: fetchFn }, fn) {
  const ctx = { url, fetch: fetchFn };
  const { token, user } = shaped(
    await call(ctx, 'sign-in/email', { method: 'POST', body: { email, password }, refused: 'SIGN_IN' }),
    (p) => typeof p?.token === 'string' && isObject(p.user), 'POST', 'sign-in/email');
  // better-auth 1.7 answers { apiKeys, total, limit, offset }; every page is read, so clean-up never misses a key.
  async function listKeys() {
    const keys = [];
    for (;;) {
      // Sorted, so a page can't skip a key another page moved.
      const path = `api-key/list?limit=${LIST_PAGE}&offset=${keys.length}&sortBy=createdAt&sortDirection=asc`;
      const { apiKeys, total } = shaped(await call(ctx, path, { token }),
        (p) => Array.isArray(p?.apiKeys) && Number.isInteger(p.total), 'GET', 'api-key/list');
      keys.push(...apiKeys.map(({ id, name, start }) => ({ id, name, start })));
      if (!apiKeys.length || keys.length >= total) return keys;
    }
  }
  const session = {
    user,
    createKey: async (name) => {
      const { id, key, start, expiresAt } = shaped(
        await call(ctx, 'api-key/create', { method: 'POST', token, body: { name, expiresIn: KEY_LIFETIME_SECONDS } }),
        (p) => typeof p?.id === 'string' && typeof p.key === 'string', 'POST', 'api-key/create');
      return { id, key, start, expiresAt };
    },
    listKeys,
    deleteKey: async (id) => { await call(ctx, 'api-key/delete', { method: 'POST', token, body: { keyId: id } }); },
    listInvites: async () => shaped(await call(ctx, 'organization/list-user-invitations', { token }),
      Array.isArray, 'GET', 'organization/list-user-invitations')
      .map(({ id, organizationId, role }) => ({ id, organizationId, role })),
    acceptInvite: async (id) => { await call(ctx, 'organization/accept-invitation', { method: 'POST', token, body: { invitationId: id } }); },
  };
  try {
    return await fn(session);
  } finally {
    await call(ctx, 'sign-out', { method: 'POST', token }).catch(() => {});
  }
}
