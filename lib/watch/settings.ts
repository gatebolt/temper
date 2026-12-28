import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LOWEST_LIMIT } from '../team/core/memory-limit.ts';
import { UPLOAD_LIMIT } from '../transcripts.ts';
import { parseWatchList } from '../watch-list.ts';
import type { WatchList } from '../watch-list.ts';

export type AutoUpdate = 'on' | 'off';
export const isAutoUpdate = (v: unknown): v is AutoUpdate => v === 'on' || v === 'off';
export type WatchSettings = {
  cardCostLimitUsd: number | null;
  stallMinutes: number | null;
  contextTokens: number | null;
  uploadLimitBytes: number;
  watch: WatchList;
  autoUpdate: AutoUpdate;
};
const DEFAULT_SETTINGS: WatchSettings = {
  cardCostLimitUsd: null,
  stallMinutes: null,
  contextTokens: null,
  uploadLimitBytes: UPLOAD_LIMIT,
  watch: null,
  autoUpdate: 'on',
};
export const KNOWN_SETTINGS: readonly string[] = Object.keys(DEFAULT_SETTINGS);
const SHOWN_PATH = '~/.config/temper/watch.json';
const positiveInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v > 0;

// Checked in this order: the first value that breaks its rule is the one reported.
const VALUE_RULES: { key: keyof WatchSettings; valid: (v: unknown) => boolean; rule: string }[] = [
  {
    key: 'cardCostLimitUsd',
    valid: (v) => v === null || (typeof v === 'number' && v > 0 && Number.isFinite(v)),
    rule: 'must be a positive number of US dollars',
  },
  {
    key: 'stallMinutes',
    valid: (v) => v === null || (positiveInt(v) && Number.isSafeInteger(v)),
    rule: 'must be a positive whole number of minutes',
  },
  {
    key: 'contextTokens',
    valid: (v) => v === null || (typeof v === 'number' && Number.isSafeInteger(v) && v >= LOWEST_LIMIT),
    rule: `must be a whole number of tokens, ${LOWEST_LIMIT.toLocaleString('en-US')} or more`,
  },
  { key: 'uploadLimitBytes', valid: (v) => typeof v === 'number' && v > 0, rule: 'must be a positive number of bytes' },
  { key: 'autoUpdate', valid: isAutoUpdate, rule: 'must be on or off' },
];

function parseSettingsFile(file: string): Record<string, unknown> {
  let given;
  try {
    given = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`${SHOWN_PATH} is not valid JSON: ${(err as Error).message}`);
  }
  if (typeof given !== 'object' || given === null || Array.isArray(given)) {
    throw new Error(`${SHOWN_PATH} must hold a JSON object`);
  }
  return given;
}

function refuseUnknownKeys(given: Record<string, unknown>) {
  const unknown = Object.keys(given).filter((key) => !KNOWN_SETTINGS.includes(key));
  if (unknown.length === 0) return;
  const [what, remove] = unknown.length === 1 ? ["isn't a setting", 'it'] : ["aren't settings", 'them'];
  throw new Error(
    `${SHOWN_PATH}: ${unknown.join(', ')} ${what} temper knows; remove ${remove} (the settings are ${KNOWN_SETTINGS.join(', ')})`,
  );
}

function refuseBadValues(settings: WatchSettings) {
  const broken = VALUE_RULES.find(({ key, valid }) => !valid(settings[key]));
  if (broken) throw new Error(`${SHOWN_PATH}: ${broken.key} ${broken.rule}`);
}

export function readWatchSettings({ home = os.homedir() } = {}): WatchSettings {
  const file = path.join(home, '.config', 'temper', 'watch.json');
  if (!existsSync(file)) return { ...DEFAULT_SETTINGS };
  const given = parseSettingsFile(file);
  refuseUnknownKeys(given);
  const settings = { ...DEFAULT_SETTINGS, ...given, watch: parseWatchList(given.watch) };
  refuseBadValues(settings);
  return settings;
}
