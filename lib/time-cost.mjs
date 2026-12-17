// The time entries the watcher writes, and the `## Time and cost` table it adds up from them.
import { sectionOf } from './description.mjs';
import { treeOf } from './workflow.mjs';

const SESSION = 'temper: card session — ';
const LANDING = 'temper: landing — ';
const HEADING = 'Time and cost';

// A figure the session never reported (it was killed, say) is unknown, not zero.
export function sessionFigures(usage) {
  const { input_tokens: input, output_tokens: output, cost_usd: cost } = usage ?? {};
  return {
    tokens: Number.isFinite(input) && Number.isFinite(output) ? `tokens in ${input} / out ${output}` : 'tokens unknown',
    cost: Number.isFinite(cost) ? `$${cost.toFixed(2)}` : 'unknown',
  };
}

export function sessionEntry(usage) {
  const { tokens, cost } = sessionFigures(usage);
  return `${SESSION}${tokens}, ${cost === 'unknown' ? 'cost unknown' : cost}`;
}
export const landingEntry = (how) => `${LANDING}${how}`;

const NOTHING = { sessions: 0, landings: 0, seconds: 0, input: 0, output: 0, noTokens: 0, cents: 0, noCost: 0 };
const add = (a, b) => Object.fromEntries(Object.keys(NOTHING).map((k) => [k, a[k] + b[k]]));
const sum = (list) => list.reduce(add, NOTHING);

// An entry that isn't temper's, such as time a person logged, counts as nothing.
function read({ description, duration }) {
  const text = String(description ?? '');
  const seconds = duration ?? 0;
  if (text.startsWith(LANDING)) return { ...NOTHING, landings: 1, seconds };
  if (!text.startsWith(SESSION)) return NOTHING;
  const tokens = text.match(/tokens in (\d+) \/ out (\d+)/);
  const cost = text.match(/\$(\d+\.\d+)$/);
  return {
    ...NOTHING, sessions: 1, seconds,
    ...(tokens ? { input: Number(tokens[1]), output: Number(tokens[2]) } : { noTokens: 1 }),
    ...(cost ? { cents: Math.round(Number(cost[1]) * 100) } : { noCost: 1 }),
  };
}

function formatTime(seconds) {
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return [h && `${h}h`, (h || m) && `${m}m`, `${s}s`].filter(Boolean).join(' ');
}

function figure(text, sessions, unknown) {
  if (!sessions) return '—';
  if (unknown === sessions) return 'unknown';
  return unknown ? `${text} + ${unknown} unknown` : text;
}

const count = (n) => n.toLocaleString('en-US');
const cells = (t) => [
  t.landings ? `${t.sessions} + ${t.landings} landing${t.landings === 1 ? '' : 's'}` : String(t.sessions),
  formatTime(t.seconds),
  figure(`${count(t.input)} / ${count(t.output)}`, t.sessions, t.noTokens),
  figure(`$${(t.cents / 100).toFixed(2)}`, t.sessions, t.noCost),
];
const row = (list) => `| ${list.join(' | ')} |`;
const inCell = (text) => text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\s+/g, ' ');

// The cards under `top`, each followed by its own.
function under(top, cards, seen = new Set([top.id])) {
  return cards.filter((c) => c.parentId === top.id && !seen.has(c.id)).flatMap((c) => {
    seen.add(c.id);
    return [c, ...under(c, cards, seen)];
  });
}

// `entries` maps a card's id to its time entries. The total adds each card's own entries, never an epic's subtotal.
export function timeAndCostTable(initiative, cards, entries) {
  const own = (card) => sum((entries.get(card.id) ?? []).map(read));
  const cardRow = (card, mark, total) =>
    row([card.ticket, `${inCell(card.title)}${mark}`, card.type ?? '—', card.column, ...cells(total)]);
  const tree = under(initiative, cards);
  const rows = tree.map((card) => {
    const mine = own(card);
    if (card.type !== 'epic') return cardRow(card, '', mine);
    const mark = mine.sessions || mine.landings ? " (subtotal, with the epic's own sessions)" : ' (subtotal)';
    return cardRow(card, mark, sum(treeOf(card, cards).map(own)));
  });
  return [
    row(['Ticket', 'Title', 'Type', 'Status', 'Sessions', 'Time', 'Tokens in / out', 'Cost']),
    row(Array(8).fill('---')),
    ...rows,
    cardRow(initiative, ' (wrap-up)', own(initiative)),
    row(['**Total**', '', '', '', ...cells(sum([initiative, ...tree].map(own)))]),
  ];
}

// Only the table is replaced, so text a person adds beside it stays.
export function withTimeAndCost(description, table) {
  const { lines, start, end } = sectionOf(description, HEADING);
  if (start < 0) {
    return [...(description.trim() ? [description.trimEnd(), ''] : []), `## ${HEADING}`, '', ...table].join('\n');
  }
  const at = lines.findIndex((l, i) => i > start && i < end && /^\|\s*Ticket\s*\|/.test(l));
  if (at < 0) lines.splice(start + 1, 0, '', ...table);
  else {
    let after = at;
    while (after < end && lines[after].startsWith('|')) after += 1;
    lines.splice(at, after - at, ...table);
  }
  return lines.join('\n');
}
