// Conventional Commits helpers: the commit-msg hook for card sessions, and the PR titles and watcher commits.
export const TYPES = ['feat', 'fix', 'refactor', 'chore', 'docs', 'test', 'perf', 'build', 'ci', 'style', 'revert'];

const CARD_TYPES = {
  story: 'feat', bug: 'fix', chore: 'chore', improvement: 'refactor', spike: 'chore', epic: 'feat', initiative: 'feat',
};

export const cardType = (card) => CARD_TYPES[card?.type] ?? 'chore';

// Parses `type(scope)!: what` and rewrites the scope to the card's ticket.
export function scopeTitle(title, ticket) {
  const m = /^(\w+)(\([^)]*\))?(!)?: (.+)$/.exec(title);
  if (!m || !TYPES.includes(m[1])) {
    return { ok: false, reason: `commit title must be "<type>: <what>" with type one of ${TYPES.join(', ')}` };
  }
  return { ok: true, title: `${m[1]}(${ticket})${m[3] ?? ''}: ${m[4]}` };
}

// Adds or merges Temper-Card and Temper-Sessions trailers; a repeated session id is kept once.
export function withTrailers(message, { card, sessions }) {
  const lines = message.replace(/\s+$/, '').split('\n');
  const known = [];
  const rest = lines.filter((l) => {
    const m = /^Temper-Sessions: (.*)$/.exec(l);
    if (m) known.push(...m[1].split(',').map((s) => s.trim()).filter(Boolean));
    return !m && !/^Temper-Card: /.test(l);
  });
  while (rest.length && rest[rest.length - 1] === '') rest.pop();
  const ids = [...new Set([...known, ...sessions])];
  const trailers = [`Temper-Card: ${card}`, ...(ids.length ? [`Temper-Sessions: ${ids.join(', ')}`] : [])];
  return `${rest.join('\n')}\n\n${trailers.join('\n')}\n`;
}

// `<type>(<ticket>): <title>`, the title's first letter lowered unless it opens an acronym.
export function prTitle(card) {
  const t = String(card.title).trim();
  const first = /^[A-Z]{2}/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1);
  return `${cardType(card)}(${card.ticket}): ${first}`;
}
