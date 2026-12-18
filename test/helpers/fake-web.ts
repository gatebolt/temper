import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

type Reply = Response | Error | 'never';
// `body` is what was sent, if anything.
export type Route = (path: string, body?: Record<string, unknown>) => Reply | undefined;
export const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });
export const refusal = (status: number, code: string) => json({ message: code, code }, status);

export const BOT = { url: 'https://kaneo.test', email: 'ai-snr-dev@gatebolt.com', password: 'bot-password-1' };
export const SIGN_IN = '/api/auth/sign-in/email';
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

export type Space = {
  id: string;
  name: string;
  projects: { id: string; name: string; slug: string; description: string | null }[];
};
export type FakeCard = { n: number; column: string };

// The cards of a project, as Kaneo's task list gives them: by column.
const taskPage = (id: string, cards: FakeCard[]) => ({
  data: {
    columns: [...new Set(cards.map((c) => c.column))].map((name) => ({
      name,
      tasks: cards.filter((c) => c.column === name).map((c) => ({ id: `${id}-${c.n}`, number: c.n, title: 'a card' })),
    })),
  },
});

// Kaneo and GitHub in memory: every repo in `repos` is linked, readable and set up, and Kaneo takes any sign-in but one
// with a password in `wrong`, unless a route answers first. `spaces`, when given, are the workspaces the bot has joined in
// place of the one that holds `repos`, and `cards` the cards of their projects, by project id.
export function web({
  repos = ['gatebolt/links'],
  spaces,
  cards = {},
  kaneo,
  github,
  wrong = [],
}: {
  repos?: string[];
  spaces?: Space[];
  cards?: Record<string, FakeCard[]>;
  kaneo?: Route;
  github?: Route;
  wrong?: string[];
} = {}) {
  const asked: { url: string; token: string | null; body?: Record<string, unknown> }[] = [];
  let sessions = 0;
  const inSpaces = (spaces: Space[], path: string) => {
    if (path === '/api/workspace') return json(spaces.map(({ id, name }) => ({ id, name })));
    const wsId = /^\/api\/project\?workspaceId=(.+)$/.exec(path)?.[1];
    if (wsId) return json(spaces.find((ws) => ws.id === decodeURIComponent(wsId))?.projects ?? []);
    const [, what, id] =
      /^\/api\/(project|task\/tasks|task-relation\/project)\/([^/?]+)(?:\?page=1&relatedPage=1)?$/.exec(path) ?? [];
    const ws = spaces.find((w) => w.projects.some((p) => p.id === id));
    if (!ws) return undefined;
    if (what === 'project') return json({ ...ws.projects.find((p) => p.id === id), workspaceId: ws.id });
    if (what === 'task-relation/project') return json([]);
    return json(taskPage(id, cards[id] ?? []));
  };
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
    if (spaces) return inSpaces(spaces, path);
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
