import { UsageError } from '../cli.ts';
import { appendEvent } from '../events.ts';
import { quietMsFrom } from '../team/core/decisions/quiet-role.ts';
import { readWatchSettings } from '../watch/settings.ts';
import type { Vm } from './context.ts';
import { isLink } from './disk.ts';
import { locked } from './lock.ts';
import type { Command } from './main.ts';
import { WATCH_SHOWN, watchFile, writeWatchKey } from './watch-file.ts';

type Which = 'stall' | 'cost';
type Settings = { stallMinutes: number | null; cardCostLimitUsd: number | null };

const KEYS = { stall: 'stallMinutes', cost: 'cardCostLimitUsd' } as const;
const SHAPE = { stall: /^\d+$/, cost: /^\d+(\.\d{1,2})?$/ } as const;
const BAD = {
  stall: 'stall must be a positive whole number of minutes, or off',
  cost: 'cost must be a positive number of US dollars, in whole cents, or off',
} as const;
const ZERO = {
  stall: "0 isn't a stall time: temper limits stall off sets it back to 15 min",
  cost: "0 isn't a limit: temper limits cost off removes it",
} as const;
const MINUTE = 60_000;
const MAX_DOLLARS = 1e9;
const USAGE = 'say which: temper limits stall <minutes>|off or temper limits cost <dollars>|off';
const SHORTEST_STALL = ': temper looks at a quiet role after 15 minutes at the earliest.';
const LATER = 'A running watcher uses it from its next card.';

export function said(which: Which, value: number | null): string {
  if (which === 'stall') return `${stallInUse(value)} min`;
  return value === null ? 'off' : `$${value.toFixed(2)}`;
}

function stallInUse(minutes: number | null): number {
  return quietMsFrom(minutes) / MINUTE;
}

const isTooShort = (minutes: number): boolean => minutes < stallInUse(minutes);

function stallAnswer(asked: number | null): string {
  if (asked === null) return `Stall set to ${said('stall', null)}, the shortest time.`;
  return `Stall set to ${said('stall', asked)}${isTooShort(asked) ? SHORTEST_STALL : `. ${LATER}`}`;
}

function costAnswer(value: number | null): string {
  return `${value === null ? 'Cost limit off' : `Cost per card set to ${said('cost', value)}`}. ${LATER}`;
}

function readSettings(vm: Vm): Settings | Error {
  try {
    return readWatchSettings({ home: vm.home });
  } catch (err) {
    return err as Error;
  }
}

// null is off; undefined is text that isn't a value.
function parseValue(which: Which, text: string): number | null | undefined {
  if (text === 'off') return null;
  if (!SHAPE[which].test(text)) return undefined;
  const value = Number(text);
  const fits = which === 'stall' ? Number.isSafeInteger(value) : Number.isFinite(value) && value < MAX_DOLLARS;
  return fits ? value : undefined;
}

async function setLimit(vm: Vm, which: Which, text: string): Promise<number> {
  const asked = parseValue(which, text);
  if (asked === undefined) {
    vm.err(BAD[which]);
    return 1;
  }
  if (asked === 0) {
    vm.err(ZERO[which]);
    return 1;
  }
  const current = readSettings(vm);
  if (current instanceof Error) {
    vm.err(current.message);
    vm.err('Nothing was changed.');
    return 1;
  }
  if (isLink(watchFile(vm.home))) {
    vm.err(`${WATCH_SHOWN} is a link; nothing was changed.`);
    return 1;
  }
  const key = KEYS[which];
  const value = which === 'stall' && asked !== null ? stallInUse(asked) : asked;
  if (current[key] === value) {
    const why = which === 'stall' && asked !== null && isTooShort(asked) ? SHORTEST_STALL : '.';
    vm.out(`The ${which} limit is already ${said(which, value)}${why}`);
    return 0;
  }
  await locked(vm, 'limits', async (own) => {
    writeWatchKey(own.home, key, value ?? undefined);
    appendEvent(`limits: ${which} ${said(which, value)} — set by temper limits ${which} ${text}`, {
      home: own.home,
      now: () => new Date(own.now()),
    });
  });
  vm.out(which === 'stall' ? stallAnswer(asked) : costAnswer(value));
  return 0;
}

export const limits: Command = {
  name: 'limits',
  summary: 'Show or set the stall time and the cost limit per card.',
  help: `Usage: temper limits [stall <minutes>|off | cost <dollars>|off]

Show the stall time and the cost limit per card, or set one.

  stall <minutes>  How long a role is quiet before temper looks at it: at least 15. Off means 15.
  cost <dollars>   Stops building a card once its sessions have cost that much.
  off              Removes the cost limit, or sets the stall time back to 15.

Type the dollars without a $: in a shell, $40 is read as 0.

The other settings in ~/.config/temper/watch.json are kept.

The watcher needs no restart. A running watcher uses new limits from its next card.`,
  async run(args, vm) {
    if (args.length === 0) {
      const current = readSettings(vm);
      if (current instanceof Error) {
        vm.err(current.message);
        return 1;
      }
      vm.out(
        `Stall: ${said('stall', current.stallMinutes)}. Cost per card: ${said('cost', current.cardCostLimitUsd)}.`,
      );
      return 0;
    }
    const [which, value, ...more] = args;
    if (more.length || value === undefined || (which !== 'stall' && which !== 'cost')) throw new UsageError(USAGE);
    return setLimit(vm, which, value);
  },
};
