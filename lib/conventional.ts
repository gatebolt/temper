export const TYPES = ['feat', 'fix', 'refactor', 'chore', 'docs', 'test', 'perf', 'build', 'ci', 'style', 'revert'];

// A squash merge makes the PR title main's history: an Improvement changes behaviour, so it is feat, and only a Chore,
// which changes none, is refactor.
export const CARD_TYPES: Record<string, string> = {
  story: 'feat', improvement: 'feat', epic: 'feat', initiative: 'feat', bug: 'fix', chore: 'refactor', spike: 'chore',
};

export const cardType = (card: { type?: string | null } | null | undefined) => CARD_TYPES[card?.type as string] ?? 'chore';

// Rewrites the title's scope to the card's ticket.
export function scopeTitle(title: string, ticket: string): { ok: true; title: string } | { ok: false; reason: string } {
  const m = /^(\w+)(\([^)]*\))?(!)?: (.+)$/.exec(title);
  if (!m || !TYPES.includes(m[1])) {
    return { ok: false, reason: `commit title must be "<type>: <what>" with type one of ${TYPES.join(', ')}` };
  }
  return { ok: true, title: `${m[1]}(${ticket})${m[3] ?? ''}: ${m[4]}` };
}

// Adds or merges Temper-Card and Temper-Sessions trailers; a repeated session id is kept once.
export function withTrailers(message: string, { card, sessions }: { card: string; sessions: string[] }) {
  const lines = message.replace(/\s+$/, '').split('\n');
  const known: string[] = [];
  const rest = lines.filter((l) => {
    const m = /^Temper-Sessions: (.*)$/.exec(l);
    if (m) known.push(...m[1].split(',').map((s) => s.trim()).filter(Boolean));
    return !m && !/^Temper-Card: /.test(l);
  });
  while (rest.length && rest[rest.length - 1] === '') rest.pop();
  const ids = [...new Set([...known, ...sessions])];
  const trailers = [`Temper-Card: ${card}`, ...(ids.length ? [`Temper-Sessions: ${ids.join(', ')}`] : [])];
  return `${rest.join('\n')}${endsInTrailers(rest) ? '\n' : '\n\n'}${trailers.join('\n')}\n`;
}

// Drops Claude's Co-Authored-By lines, so a card's commits carry no Claude attribution; a person's stay.
export function withoutClaudeCoAuthor(message: string) {
  return message.split('\n').filter((l) => !/^co-authored-by:\s*claude(\s|<|$)/i.test(l)).join('\n');
}

// Whether the message's last paragraph, below the title, is all trailers (a person's Co-Authored-By, say): git
// reads only the last paragraph as trailers, so temper's join it.
function endsInTrailers(lines: string[]) {
  const blank = lines.lastIndexOf('');
  if (blank < 1) return false;
  const last = lines.slice(blank + 1);
  return last.length > 0 && last.every((l) => /^[\w-]+: \S/.test(l));
}

// `<type>(<ticket>): <title>`, the title's first letter lowered unless it opens an acronym.
export function prTitle(card: { type?: string | null; title: string; ticket: string }) {
  const t = String(card.title).trim();
  const first = /^[A-Z]{2}/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);
  return `${cardType(card)}(${card.ticket}): ${first}`;
}

// A branch's slug from a card's title: lower case, dashes between words, at most 40 characters.
export const slugOf = (title: string) => String(title).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'project';
