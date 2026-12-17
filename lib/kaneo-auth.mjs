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
      headers: {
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

export async function withSession({ url, email, password, fetch: fetchFn }, fn) {
  const ctx = { url, fetch: fetchFn };
  const { token, user } = await call(ctx, 'sign-in/email', { method: 'POST', body: { email, password }, refused: 'SIGN_IN' });
  const session = {
    user,
    createKey: async (name) => {
      const { id, key, start, expiresAt } = await call(ctx, 'api-key/create', { method: 'POST', token, body: { name, expiresIn: KEY_LIFETIME_SECONDS } });
      return { id, key, start, expiresAt };
    },
    listKeys: async () => (await call(ctx, 'api-key/list', { token })).map(({ id, name, start }) => ({ id, name, start })),
    deleteKey: async (id) => { await call(ctx, 'api-key/delete', { method: 'POST', token, body: { keyId: id } }); },
    listInvites: async () => (await call(ctx, 'organization/list-user-invitations', { token })).map(({ id, organizationId, role }) => ({ id, organizationId, role })),
    acceptInvite: async (id) => { await call(ctx, 'organization/accept-invitation', { method: 'POST', token, body: { invitationId: id } }); },
  };
  try {
    return await fn(session);
  } finally {
    await call(ctx, 'sign-out', { method: 'POST', token }).catch(() => {});
  }
}
