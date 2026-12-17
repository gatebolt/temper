import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

type Reply = Response | Error | 'never';
// `body` is what was sent, if anything.
export type Route = (path: string, body?: Record<string, unknown>) => Reply | undefined;
export const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });
// A refusal as Kaneo words it.
export const refusal = (status: number, code: string) => json({ message: code, code }, status);

export const BOT = { url: 'https://kaneo.test', email: 'ai-snr-dev@gatebolt.com', password: 'bot-password-1' };
export const SIGN_IN = '/api/auth/sign-in/email';
// The session that signing in to Kaneo gives.
export const SESSION = 'kaneo-session-1';
export const botText = (changes: Partial<typeof BOT> = {}) =>
  Object.entries({ ...BOT, ...changes })
    .map(([name, value]) => `${name}=${value}\n`)
    .join('');
export const botFile = (home: string) => join(home, '.config', 'temper', 'kaneo-bot');
// The bot's sign-in as temper install saves it. Returns its file.
export function saveBot(home: string, changes?: Partial<typeof BOT>) {
  const file = botFile(home);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, botText(changes), { mode: 0o600 });
  return file;
}

// A repo's .claude/temper.md, as /temper:setup leaves it.
export const setUp = (repo: string) =>
  new Response(`# temper\n\n- Gates: none\n- Board: kaneo project p1\n- GitHub: ${repo}\n`);

export const repoBody = (repo: string, changes = {}) => ({
  full_name: repo,
  default_branch: 'main',
  private: true,
  archived: false,
  ...changes,
});

// Kaneo and GitHub in memory: every repo in `repos` is linked, readable and set up, and Kaneo takes any sign-in but one
// with a password in `wrong`, unless a route answers first.
export function web({
  repos = ['gatebolt/links'],
  kaneo,
  github,
  wrong = [],
}: { repos?: string[]; kaneo?: Route; github?: Route; wrong?: string[] } = {}) {
  const asked: { url: string; token: string | null; body?: Record<string, unknown> }[] = [];
  let sessions = 0;
  const onKaneo: Route = (path, body) => {
    if (path === SIGN_IN) {
      if (wrong.includes(String(body?.password))) return refusal(401, 'INVALID_EMAIL_OR_PASSWORD');
      sessions += 1;
      return json({
        token: SESSION,
        user: { id: 'u_bot', name: 'AI Snr Dev', email: String(body?.email).toLowerCase() },
      });
    }
    if (path === '/api/auth/sign-out') {
      sessions -= 1;
      return json({ success: true });
    }
    if (path === '/api/workspace') return json([{ id: 'ws1' }]);
    if (path === '/api/project?workspaceId=ws1') {
      return json([
        ...repos.map((repo, n) => ({ id: `p${n}`, name: repo, slug: `k${n}`, description: `GitHub: ${repo}` })),
        { id: 'other', name: 'Not linked', slug: 'other', description: null },
      ]);
    }
  };
  const onGithub: Route = (path) => {
    if (path === '/user') return json({ login: 'watcher' });
    const repo = repos.find((r) => path === `/repos/${r}` || path.startsWith(`/repos/${r}/`));
    if (repo) return path.endsWith('/contents/.claude/temper.md') ? setUp(repo) : json(repoBody(repo));
  };
  const fetch = (async (url: string, init: RequestInit) => {
    const body = init.body === undefined ? undefined : JSON.parse(String(init.body));
    asked.push({ url, token: new Headers(init.headers).get('authorization'), body });
    const { origin, pathname, search } = new URL(url);
    const path = pathname + search;
    const reply =
      origin === 'https://api.github.com'
        ? (github?.(path) ?? onGithub(path))
        : (kaneo?.(path, body) ?? onKaneo(path, body));
    if (reply === 'never') {
      return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
    }
    if (reply instanceof Error) throw reply;
    return reply ?? json({ message: 'Not Found' }, 404);
  }) as typeof globalThis.fetch;
  // `open` is how many sessions were left signed in.
  return { fetch, asked, open: () => sessions };
}
