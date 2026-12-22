import { HEADER_KEYS, type HeaderKey } from './header.ts';
import type { Fields, Refusal } from './types.ts';

type Header = Record<HeaderKey, Fields[string]>;
export type HandoffLines = {
  header: Header;
  summary: string;
  fields: Fields;
  questions: string[];
  stuck: { error: string } | null;
};

type Entry = { key: string; value: string; items: string[] };

const KEY = /^([A-Za-z][A-Za-z0-9-]*):(?: +(.*))?$/;
const ITEM = /^- +(.*)$/;
export const STUCK = 'stuck';
export const QUESTION = 'question';
const STUCK_KEY = `${STUCK}:`;
export const SUMMARY = 'summary';
const SUMMARY_PLACEHOLDER = '<one plain sentence: what you did and how it came out, then each ruling on the same line>';
export const SUMMARY_LINE = `${SUMMARY}: ${SUMMARY_PLACEHOLDER}`;
const START_KEYS: readonly string[] = [...HEADER_KEYS, SUMMARY];

export function readLines(text: string): HandoffLines | Refusal {
  const lines = withoutTrailingBlankLines(text.split('\n'));
  const last = lines.pop();
  if (last?.trimEnd() !== 'done') return { refused: 'no done line at the end' };
  const stuckAt = lines.findIndex((line) => line.startsWith(STUCK_KEY));
  const entries = readEntries(stuckAt === -1 ? lines : lines.slice(0, stuckAt));
  if ('refused' in entries) return entries;
  const header = readHeaderEntries(entries);
  if ('refused' in header) return header;
  const summary = readSummary(entries[HEADER_KEYS.length]);
  if (typeof summary !== 'string') return summary;
  const collected = collectEntries(entries.slice(START_KEYS.length));
  if ('refused' in collected) return collected;
  const read = { header, summary, ...collected };
  if (stuckAt === -1) return { ...read, stuck: null };
  const error = stuckError(lines.slice(stuckAt));
  return error === '' ? { refused: 'stuck is empty' } : { ...read, stuck: { error } };
}

function readEntries(lines: string[]): Entry[] | Refusal {
  const entries: Entry[] = [];
  for (const line of lines.map((raw) => raw.trimEnd())) {
    if (line === '') continue;
    const item = ITEM.exec(line);
    if (item) {
      const entry = entries.at(-1);
      if (!entry) return { refused: `item under no key: ${line}` };
      entry.items.push(item[1]);
      continue;
    }
    const match = KEY.exec(line);
    if (!match) return { refused: `not a key, item or blank line: ${line}` };
    const [, key, value = ''] = match;
    if (key !== key.toLowerCase()) return { refused: `keys are lowercase: ${key}` };
    entries.push({ key, value, items: [] });
  }
  return entries;
}

function readHeaderEntries(entries: readonly Entry[]): Header | Refusal {
  if (HEADER_KEYS.some((key, index) => entries[index]?.key !== key))
    return { refused: `a handoff starts with ${START_KEYS.join(', ')}` };
  const [from, to, about] = entries.map(headerValue);
  return { from, to, about };
}

function readSummary(entry: Entry | undefined): string | Refusal {
  if (entry?.key !== SUMMARY || ['', SUMMARY_PLACEHOLDER].includes(entry.value) || entry.items.length > 0)
    return { refused: `${SUMMARY}: expected "${SUMMARY_LINE}" right after ${HEADER_KEYS.at(-1)}` };
  return entry.value;
}

function headerValue({ value, items }: Entry): Fields[string] {
  if (value === '') return items;
  return items.length === 0 ? value : [value, ...items];
}

function collectEntries(entries: Entry[]): { fields: Fields; questions: string[] } | Refusal {
  const fields = new Map<string, Fields[string]>();
  const questions: string[] = [];
  for (const { key, value, items } of entries) {
    if (value === '' && items.length === 0) return { refused: `${key} is empty` };
    if (value !== '' && items.length > 0) return { refused: `${key} has a value and items` };
    if (key === QUESTION) questions.push(...(value === '' ? items : [value]));
    else if (fields.has(key) || START_KEYS.includes(key)) return { refused: `${key} is given twice` };
    else fields.set(key, value === '' ? items : value);
  }
  return { fields: Object.fromEntries(fields), questions };
}

// The error is pasted output, so it is kept as written.
function stuckError([first, ...following]: string[]): string {
  const rest = first.slice(STUCK_KEY.length).trimStart();
  const lines = rest === '' ? following : [rest, ...following];
  return withoutTrailingBlankLines(lines).join('\n');
}

function withoutTrailingBlankLines(lines: string[]): string[] {
  return lines.slice(0, lines.findLastIndex((line) => line.trim() !== '') + 1);
}

export function itemsOf(value: Fields[string] | undefined): string[] {
  return value === undefined ? [] : [value].flat();
}
