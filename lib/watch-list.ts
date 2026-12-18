import type { LinkedBoard, SeenWorkspace } from './board.ts';

export type { LinkedBoard };
// null: no `watch` key, every linked board.
export type WatchList = string[] | null;

const WHERE = '~/.config/temper/watch.json: watch';

// `where` starts each message; null leaves it out, for entries given on the command line.
export function parseWatchList(given: unknown, where: string | null = WHERE): WatchList {
  const refuse = (text: string) => new Error(where ? `${where} ${text}` : text);
  if (given === undefined) return null;
  if (!Array.isArray(given)) throw refuse('must be a list of "<workspace>/<board>" strings');
  if (given.length === 0) throw refuse('must list at least one entry');
  for (const entry of given) {
    if (typeof entry !== 'string') throw refuse('entries must be strings');
    const sides = entry.split('/');
    if (sides.length !== 2 || !sides[0] || !sides[1]) {
      throw refuse(`entry ${JSON.stringify(entry)} must be <workspace>/<board>`);
    }
    if (sides.some((s) => s.includes('*') && s !== '*')) {
      throw refuse(`entry ${JSON.stringify(entry)}: * must be a whole side`);
    }
  }
  return given;
}

export const watchListText = (list: WatchList) => (list ? list.join(', ') : 'all boards');

const linkedOf = (ws: SeenWorkspace): LinkedBoard[] =>
  ws.projects.flatMap((p) => (p.github ? [{ ...p, github: p.github }] : []));

export function resolveWatchList(list: WatchList, seen: SeenWorkspace[]): { boards: LinkedBoard[]; problems: string[] } {
  if (!list) return { boards: seen.flatMap(linkedOf), problems: [] };
  const wanted = new Set<string>();
  const problems: string[] = [];
  for (const entry of list) {
    const [wsSide, boardSide] = entry.split('/');
    const spaces = wsSide === '*' ? seen : seen.filter((w) => w.name === wsSide);
    const matched = spaces.flatMap((w) => linkedOf(w).filter((b) => boardSide === '*' || b.slug === boardSide));
    for (const b of matched) wanted.add(b.id);
    if (matched.length) continue;
    problems.push(`${entry}: ${whyNone(wsSide, boardSide, spaces)}`);
  }
  return { boards: seen.flatMap(linkedOf).filter((b) => wanted.has(b.id)), problems };
}

function whyNone(wsSide: string, boardSide: string, spaces: SeenWorkspace[]) {
  const slugs = spaces.flatMap((w) => w.projects.map((p) => p.slug));
  const unlinked = slugs.includes(boardSide);
  if (wsSide === '*') {
    if (boardSide === '*') return 'no linked board in any workspace the bot has joined';
    return unlinked ? `board ${boardSide} isn't linked (no GitHub: line)`
      : `no board ${boardSide} in any workspace the bot has joined${hint(boardSide, slugs)}`;
  }
  if (!spaces.length) return `the bot hasn't joined a workspace named ${wsSide}`;
  if (boardSide === '*') return `no linked board in ${wsSide}`;
  return unlinked ? `board ${boardSide} in ${wsSide} isn't linked (no GitHub: line)`
    : `no board ${boardSide} in ${wsSide}${hint(boardSide, slugs)}`;
}

// Matching stays case-sensitive; this only says what was probably meant.
function hint(boardSide: string, slugs: string[]) {
  const near = slugs.find((s) => s.toLowerCase() === boardSide.toLowerCase());
  return near ? ` (did you mean ${near}?)` : '';
}
