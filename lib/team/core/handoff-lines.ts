import { HEADER_KEYS } from './header.ts';
import { shapeOf } from './key-shape.ts';
import type { Fields, Refusal } from './types.ts';

type Header = Record<(typeof HEADER_KEYS)[number], string>;
export type HandoffLines = { header: Header; fields: Fields; questions: string[]; stuck: { error: string } | null };

type Entry = { key: string; value: string; items: string[] };

const KEY = /^([A-Za-z][A-Za-z0-9-]*):(?: +(.*))?$/;
const ITEM = /^- +(.*)$/;
export const STUCK = 'stuck';
export const QUESTION = 'question';
const STUCK_KEY = `${STUCK}:`;

export function readLines(text: string): HandoffLines | Refusal {
  const lines = withoutTrailingBlankLines(text.split('\n'));
  const last = lines.pop();
  if (last?.trimEnd() !== 'done') return { refused: 'no done line at the end' };
  const stuckAt = lines.findIndex((line) => line.startsWith(STUCK_KEY));
  const entries = readEntries(stuckAt === -1 ? lines : lines.slice(0, stuckAt));
  if ('refused' in entries) return entries;
  const collected = collectEntries(entries);
  if ('refused' in collected) return collected;
  const header = readHeaderEntries(entries);
  if ('refused' in header) return header;
  const { fields, questions } = collected;
  const read = { header, fields: withoutHeader(fields), questions };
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
    return { refused: 'a handoff starts with from, to and about' };
  const [from, to, about] = entries;
  const listed = [from, to, about].find(({ value }) => value === '');
  if (listed !== undefined)
    return { refused: `${listed.key}: expected ${shapeOf({ key: listed.key, shape: 'value', required: true })}` };
  return { from: from.value, to: to.value, about: about.value };
}

function withoutHeader(fields: Fields): Fields {
  return Object.fromEntries(Object.entries(fields).filter(([key]) => !HEADER_KEYS.some((known) => known === key)));
}

function collectEntries(entries: Entry[]): { fields: Fields; questions: string[] } | Refusal {
  const fields = new Map<string, string | string[]>();
  const questions: string[] = [];
  for (const { key, value, items } of entries) {
    if (value === '' && items.length === 0) return { refused: `${key} is empty` };
    if (value !== '' && items.length > 0) return { refused: `${key} has a value and items` };
    if (key === QUESTION) questions.push(...(value === '' ? items : [value]));
    else if (fields.has(key)) return { refused: `${key} is given twice` };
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
