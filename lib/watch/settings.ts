import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TREE_LIMIT_BYTES } from '../agent-tree.ts';
import { DEFAULT_SANDBOX_LIMITS } from '../card-container.ts';
import type { SandboxLimits } from '../card-container.ts';
import { SANDBOX_TYPES_TEXT, isSandboxType } from '../sandbox.ts';
import type { SandboxType } from '../sandbox.ts';
import { KILL_GRACE_MS } from '../reap.ts';
import { UPLOAD_LIMIT } from '../transcripts.ts';
import { parseWatchList } from '../watch-list.ts';
import type { WatchList } from '../watch-list.ts';
import type { TeamSettings, Tier } from '../team/types.ts';

export type Limits = {
  fixRounds: number;
  killGraceMs: number;
  backoffMs: number;
  backoffMaxMs: number;
  tickMs: number;
  cardCostLimitUsd: number | null;
  refusalWaitMs: number;
  uploadLimitBytes: number;
  stopMs: number;
  treeLimitBytes: number;
};

// How long a watcher that is told to stop may go on talking to Kaneo. Its unit gives it 90 seconds for all it does then.
export const STOP_MS = 60_000;

export const DEFAULT_LIMITS = {
  fixRounds: 3,
  killGraceMs: KILL_GRACE_MS,
  backoffMs: 65_000,
  backoffMaxMs: 600_000,
  refusalWaitMs: 300_000,
  stopMs: STOP_MS,
  treeLimitBytes: TREE_LIMIT_BYTES,
  // How soon the watcher looks again after a cycle with a session running or work done; an idle one waits pollMs.
  tickMs: 30_000,
};
// The Flow lead's caps: questions per task and per card, the quiet limit, and looks at a quiet session.
export const DEFAULT_TEAM_SETTINGS: TeamSettings = {
  questionsPerTask: 3,
  questionsPerCard: 3,
  quietMinutes: 15,
  maxLooks: 3,
};
// The quiet limit: the stall setting (`temper limits stall`), raised to 15 minutes when lower or off, so a quiet
// session is always looked at with evidence first. The Flow lead's timer and the watchdog both judge by it.
const QUIET_FLOOR_MINUTES = 15;
export const quietMinutesOf = (stallMinutes: number | null) =>
  Math.max(QUIET_FLOOR_MINUTES, stallMinutes ?? QUIET_FLOOR_MINUTES);
// The quiet time the watcher uses, as text: the minutes, or the 15-minute default.
export const stallShown = (stallMinutes: number | null) =>
  stallMinutes === null ? `${QUIET_FLOOR_MINUTES} min (default)` : `${quietMinutesOf(stallMinutes)} min`;
type TeamCaps = Pick<TeamSettings, 'questionsPerTask' | 'questionsPerCard' | 'maxLooks'>;
export const teamSettingsOf = (settings: { stallMinutes: number | null } & Partial<TeamCaps>): TeamSettings => ({
  questionsPerTask: settings.questionsPerTask ?? DEFAULT_TEAM_SETTINGS.questionsPerTask,
  questionsPerCard: settings.questionsPerCard ?? DEFAULT_TEAM_SETTINGS.questionsPerCard,
  maxLooks: settings.maxLooks ?? DEFAULT_TEAM_SETTINGS.maxLooks,
  quietMinutes: quietMinutesOf(settings.stallMinutes),
});
export type AutoUpdate = 'on' | 'off';
// The real model each tier runs as; plans and the team speak only in tiers.
export type ModelTiers = Record<Tier, string>;
export const DEFAULT_MODEL_TIERS: ModelTiers = { basic: 'haiku', standard: 'sonnet', strong: 'opus' };
export const isAutoUpdate = (v: unknown): v is AutoUpdate => v === 'on' || v === 'off';
const DEFAULT_SETTINGS: {
  cardCostLimitUsd: number | null;
  stallMinutes: number | null;
  // How old the watcher's last poll may be before the watchdog calls it frozen.
  watchdogFrozenMinutes: number;
  uploadLimitBytes: number;
  sandbox: SandboxType;
  sandboxLimits: SandboxLimits;
  watch: WatchList;
  autoUpdate: AutoUpdate;
  modelTiers: ModelTiers;
} & TeamCaps = {
  cardCostLimitUsd: null,
  stallMinutes: null,
  watchdogFrozenMinutes: 15,
  uploadLimitBytes: UPLOAD_LIMIT,
  sandbox: 'off',
  sandboxLimits: DEFAULT_SANDBOX_LIMITS,
  watch: null,
  autoUpdate: 'on',
  modelTiers: DEFAULT_MODEL_TIERS,
  questionsPerTask: DEFAULT_TEAM_SETTINGS.questionsPerTask,
  questionsPerCard: DEFAULT_TEAM_SETTINGS.questionsPerCard,
  maxLooks: DEFAULT_TEAM_SETTINGS.maxLooks,
};
const SIZE = /^\d+(\.\d+)?(B|kB|MB|GB|TB|KiB|MiB|GiB|TiB)$/;
const positiveInt = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v > 0;
const LIMIT_CHECKS: Record<keyof SandboxLimits, [(v: unknown) => boolean, string]> = {
  memory: [(v) => typeof v === 'string' && SIZE.test(v), 'a size such as "8GiB"'],
  cpus: [positiveInt, 'a positive whole number'],
  disk: [(v) => typeof v === 'string' && SIZE.test(v), 'a size such as "40GiB"'],
  processes: [positiveInt, 'a positive whole number'],
};

function sandboxLimitsFrom(given: unknown): SandboxLimits {
  if (given === undefined) return { ...DEFAULT_SANDBOX_LIMITS };
  if (typeof given !== 'object' || given === null || Array.isArray(given)) {
    throw new Error('~/.config/temper/watch.json: sandboxLimits must be an object');
  }
  for (const [key, value] of Object.entries(given)) {
    if (!Object.hasOwn(LIMIT_CHECKS, key))
      throw new Error(`~/.config/temper/watch.json: sandboxLimits.${key} isn't a limit`);
    const [valid, wanted] = LIMIT_CHECKS[key as keyof SandboxLimits];
    if (!valid(value)) throw new Error(`~/.config/temper/watch.json: sandboxLimits.${key} must be ${wanted}`);
  }
  return { ...DEFAULT_SANDBOX_LIMITS, ...given };
}

function modelTiersFrom(given: unknown): ModelTiers {
  if (given === undefined) return { ...DEFAULT_MODEL_TIERS };
  if (typeof given !== 'object' || given === null || Array.isArray(given)) {
    throw new Error('~/.config/temper/watch.json: modelTiers must be an object');
  }
  for (const [tier, model] of Object.entries(given)) {
    if (!Object.hasOwn(DEFAULT_MODEL_TIERS, tier))
      throw new Error(`~/.config/temper/watch.json: modelTiers.${tier} isn't a tier`);
    if (typeof model !== 'string' || !model.trim()) {
      throw new Error(`~/.config/temper/watch.json: modelTiers.${tier} must be a model name`);
    }
  }
  return { ...DEFAULT_MODEL_TIERS, ...given };
}

type Settings = typeof DEFAULT_SETTINGS;

function readGiven(file: string) {
  let given;
  try {
    given = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`~/.config/temper/watch.json is not valid JSON: ${(err as Error).message}`);
  }
  if (typeof given !== 'object' || given === null || Array.isArray(given)) {
    throw new Error('~/.config/temper/watch.json must hold a JSON object');
  }
  return given;
}

// The cost and time limits: each is null (no limit) or a positive number.
function checkCostAndTime(settings: Settings) {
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
  if (!positiveInt(settings.watchdogFrozenMinutes)) {
    throw new Error('~/.config/temper/watch.json: watchdogFrozenMinutes must be a positive whole number of minutes');
  }
}

// The team's caps: questions per task and per card, and looks at a quiet session.
function checkTeamCaps(settings: Settings) {
  for (const key of ['questionsPerTask', 'questionsPerCard', 'maxLooks'] as const) {
    if (!positiveInt(settings[key])) throw new Error(`~/.config/temper/watch.json: ${key} must be a positive whole number`);
  }
}

function checkUploadSandboxUpdate(settings: Settings) {
  const upload = settings.uploadLimitBytes;
  if (typeof upload !== 'number' || !(upload > 0)) {
    throw new Error('~/.config/temper/watch.json: uploadLimitBytes must be a positive number of bytes');
  }
  if (!isSandboxType(settings.sandbox)) {
    throw new Error(`~/.config/temper/watch.json: sandbox must be one of ${SANDBOX_TYPES_TEXT}`);
  }
  if (!isAutoUpdate(settings.autoUpdate)) {
    throw new Error('~/.config/temper/watch.json: autoUpdate must be on or off');
  }
}

export function readWatchSettings({ home = os.homedir() } = {}): Settings {
  const file = path.join(home, '.config', 'temper', 'watch.json');
  if (!existsSync(file)) {
    return {
      ...DEFAULT_SETTINGS,
      sandboxLimits: { ...DEFAULT_SANDBOX_LIMITS },
      modelTiers: { ...DEFAULT_MODEL_TIERS },
    };
  }
  const given = readGiven(file);
  const settings = {
    ...DEFAULT_SETTINGS,
    ...given,
    sandboxLimits: sandboxLimitsFrom(given.sandboxLimits),
    watch: parseWatchList(given.watch),
    modelTiers: modelTiersFrom(given.modelTiers),
  };
  checkCostAndTime(settings);
  checkTeamCaps(settings);
  checkUploadSandboxUpdate(settings);
  return settings;
}
