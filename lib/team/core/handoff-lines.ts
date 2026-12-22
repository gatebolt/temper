import { expectedLine, HEADER_SHAPES, startingLine, type HeaderKey, type StartingKey } from './parties.ts';
import type { Fields, Refusal } from './types.ts';

type Header = Record<HeaderKey, string>;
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
export const SUMMARY_LINE = startingLine(SUMMARY, SUMMARY_PLACEHOLDER);
const STARTING_SHAPES: Record<StartingKey, string> = { ...HEADER_SHAPES, [SUMMARY]: SUMMARY_PLACEHOLDER };
const STARTING_KEYS = Object.keys(STARTING_SHAPES) as StartingKey[];

export function readLines(text: string): HandoffLines | Refusal {
  const lines = withoutTrailingBlankLines(text.split('\n'));
  const last = lines.pop();
  if (last?.trimEnd() !== 'done') return { refused: 'no done line at the end' };
  const stuckAt = lines.findIndex((line) => line.startsWith(STUCK_KEY));
  const entries = readEntries(stuckAt === -1 ? lines : lines.slice(0, stuckAt));
  if ('refused' in entries) return entries;
  const start = readStartingEntries(entries);
  if ('refused' in start) return start;
  const collected = collectEntries(entries.slice(STARTING_KEYS.length));
  if ('refused' in collected) return collected;
  const read = { ...start, ...collected };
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

function readStartingEntries(entries: readonly Entry[]): { header: Header; summary: string } | Refusal {
  for (const [index, key] of STARTING_KEYS.entries()) {
    const entry = entries[index];
    if (entry?.key !== key)
      return { refused: `line ${index + 1} of a handoff is "${startingLine(key, STARTING_SHAPES[key])}"` };
    if (entry.items.length > 0) return expectedLine(key, STARTING_SHAPES[key]);
  }
  const [from, to, about, summary] = entries.map(({ value }) => value);
  if (['', SUMMARY_PLACEHOLDER].includes(summary)) return expectedLine(SUMMARY, SUMMARY_PLACEHOLDER);
  return { header: { from, to, about }, summary };
}

function collectEntries(entries: Entry[]): { fields: Fields; questions: string[] } | Refusal {
  const fields = new Map<string, string | string[]>();
  const questions: string[] = [];
  for (const { key, value, items } of entries) {
    if (value === '' && items.length === 0) return { refused: `${key} is empty` };
    if (value !== '' && items.length > 0) return { refused: `${key} has a value and items` };
    if (key === QUESTION) questions.push(...(value === '' ? items : [value]));
    else if (fields.has(key) || Object.hasOwn(STARTING_SHAPES, key)) return { refused: `${key} is given twice` };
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
