import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UPLOAD_LIMIT } from '../transcripts.ts';
import { parseWatchList } from '../watch-list.ts';
import type { WatchList } from '../watch-list.ts';

export type AutoUpdate = 'on' | 'off';
export const isAutoUpdate = (v: unknown): v is AutoUpdate => v === 'on' || v === 'off';
const DEFAULT_SETTINGS: {
  cardCostLimitUsd: number | null;
  stallMinutes: number | null;
  uploadLimitBytes: number;
  watch: WatchList;
  autoUpdate: AutoUpdate;
} = {
  cardCostLimitUsd: null,
  stallMinutes: null,
  uploadLimitBytes: UPLOAD_LIMIT,
  watch: null,
  autoUpdate: 'on',
};
export const KNOWN_SETTINGS: readonly string[] = Object.keys(DEFAULT_SETTINGS);
const positiveInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v > 0;

export function readWatchSettings({ home = os.homedir() } = {}): typeof DEFAULT_SETTINGS {
  const file = path.join(home, '.config', 'temper', 'watch.json');
  if (!existsSync(file)) return { ...DEFAULT_SETTINGS };
  let given;
  try {
    given = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`~/.config/temper/watch.json is not valid JSON: ${(err as Error).message}`);
  }
  if (typeof given !== 'object' || given === null || Array.isArray(given)) {
    throw new Error('~/.config/temper/watch.json must hold a JSON object');
  }
  const unknown = Object.keys(given).filter((key) => !KNOWN_SETTINGS.includes(key));
  if (unknown.length > 0) {
    const [what, remove] = unknown.length === 1 ? ["isn't a setting", 'it'] : ["aren't settings", 'them'];
    throw new Error(
      `~/.config/temper/watch.json: ${unknown.join(', ')} ${what} temper knows; remove ${remove} (the settings are ${KNOWN_SETTINGS.join(', ')})`,
    );
  }
  const settings = { ...DEFAULT_SETTINGS, ...given, watch: parseWatchList(given.watch) };
  const limit = settings.cardCostLimitUsd;
  if (limit !== null && (typeof limit !== 'number' || !(limit > 0) || !Number.isFinite(limit))) {
    throw new Error('~/.config/temper/watch.json: cardCostLimitUsd must be a positive number of US dollars');
  }
  if (
    settings.stallMinutes !== null &&
    !(positiveInt(settings.stallMinutes) && Number.isSafeInteger(settings.stallMinutes))
  ) {
    throw new Error('~/.config/temper/watch.json: stallMinutes must be a positive whole number of minutes');
  }
  const upload = settings.uploadLimitBytes;
  if (typeof upload !== 'number' || !(upload > 0)) {
    throw new Error('~/.config/temper/watch.json: uploadLimitBytes must be a positive number of bytes');
  }
  if (!isAutoUpdate(settings.autoUpdate)) {
    throw new Error('~/.config/temper/watch.json: autoUpdate must be on or off');
  }
  return settings;
}
