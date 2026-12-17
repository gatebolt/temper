type Reply = Response | Error | 'never';
export type Route = (path: string) => Reply | undefined;
export const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });
// A repo's .claude/temper.md, as /temper:setup leaves it.
export const setUp = (repo: string) =>
  new Response(`# temper\n\n- Gates: none\n- Board: kaneo project p1\n- GitHub: ${repo}\n`);

export const repoBody = (repo: string, changes = {}) => ({
  full_name: repo,
  private: true,
  archived: false,
  ...changes,
});

// Kaneo and GitHub in memory: every repo in `repos` is linked, readable and set up, unless a route answers first.
export function web({
  repos = ['gatebolt/links'],
  kaneo,
  github,
}: { repos?: string[]; kaneo?: Route; github?: Route } = {}) {
  const asked: { url: string; token: string | null }[] = [];
  const onKaneo: Route = (path) => {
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
    asked.push({ url, token: new Headers(init.headers).get('authorization') });
    const { origin, pathname, search } = new URL(url);
    const path = pathname + search;
    const reply =
      origin === 'https://api.github.com'
        ? (github?.(path) ?? onGithub(path))
        : (kaneo?.(path) ?? onKaneo(path) ?? undefined);
    if (reply === 'never') return new Promise(() => {});
    if (reply instanceof Error) throw reply;
    return reply ?? json({ message: 'Not Found' }, 404);
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}
