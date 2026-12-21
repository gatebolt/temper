// The time entries the watcher writes, and the `## Time and cost` table it adds up from them.
import type { Card } from './board.ts';
import { sectionOf } from './description.ts';
import type { Usage } from './relay.ts';
import { treeOf } from './workflow.ts';

export const MINUTE_MS = 60_000;

type Entry = { description?: string | null; duration?: number | null };

const SESSION = 'temper: card session — ';
const LANDING = 'temper: landing — ';
const HEADING = 'Time and cost';

// A figure the session never reported (it was killed, say) is unknown, not zero.
export function sessionFigures(usage?: Partial<Usage> | null) {
  const { input_tokens: input, output_tokens: output, cost_usd: cost } = usage ?? {};
  return {
    tokens: Number.isFinite(input) && Number.isFinite(output) ? `tokens in ${input} / out ${output}` : 'tokens unknown',
    cost: Number.isFinite(cost) ? `$${(cost as number).toFixed(2)}` : 'unknown',
  };
}

export function sessionEntry(usage?: Partial<Usage> | null) {
  const { tokens, cost } = sessionFigures(usage);
  return `${SESSION}${tokens}, ${cost === 'unknown' ? 'cost unknown' : cost}`;
}
export const landingEntry = (how: string) => `${LANDING}${how}`;

type Totals = { sessions: number; landings: number; seconds: number; input: number; output: number; noTokens: number; cents: number; noCost: number };
const NOTHING: Totals = { sessions: 0, landings: 0, seconds: 0, input: 0, output: 0, noTokens: 0, cents: 0, noCost: 0 };
const add = (a: Totals, b: Totals) =>
  Object.fromEntries(Object.keys(NOTHING).map((k) => [k, a[k as keyof Totals] + b[k as keyof Totals]])) as Totals;
const sum = (list: Totals[]) => list.reduce(add, NOTHING);

// An entry that isn't temper's, such as time a person logged, counts as nothing.
function read({ description, duration }: Entry): Totals {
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

function formatTime(seconds: number) {
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return [h && `${h}h`, (h || m) && `${m}m`, `${s}s`].filter(Boolean).join(' ');
}

function figure(text: string, sessions: number, unknown: number) {
  if (!sessions) return '—';
  if (unknown === sessions) return 'unknown';
  return unknown ? `${text} + ${unknown} unknown` : text;
}

const count = (n: number) => n.toLocaleString('en-US');
const cells = (t: Totals) => [
  t.landings ? `${t.sessions} + ${t.landings} landing${t.landings === 1 ? '' : 's'}` : String(t.sessions),
  formatTime(t.seconds),
  figure(`${count(t.input)} / ${count(t.output)}`, t.sessions, t.noTokens),
  figure(`$${(t.cents / 100).toFixed(2)}`, t.sessions, t.noCost),
];
const row = (list: string[]) => `| ${list.join(' | ')} |`;
const inCell = (text: string) => text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\s+/g, ' ');

// The cards under `top`, each followed by its own.
function under(top: Card, cards: Card[], seen = new Set([top.id])): Card[] {
  return cards.filter((c) => c.parentId === top.id && !seen.has(c.id)).flatMap((c) => {
    seen.add(c.id);
    return [c, ...under(c, cards, seen)];
  });
}

// `entries` maps a card's id to its time entries. The total adds each card's own entries, never an epic's subtotal.
export function timeAndCostTable(initiative: Card, cards: Card[], entries: Map<string, Entry[]>) {
  const own = (card: Card) => sum((entries.get(card.id) ?? []).map(read));
  const cardRow = (card: Card, mark: string, total: Totals) =>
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
export function withTimeAndCost(description: string, table: string[]) {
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
