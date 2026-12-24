import { UsageError } from '../cli.ts';
import { appendEvent } from '../events.ts';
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
const MAX_DOLLARS = 1e9;
const USAGE = 'say which: temper limits stall <minutes>|off or temper limits cost <dollars>|off';
const NO_EFFECT_YET = '(no effect yet)';
const LATER = 'A running watcher uses it from its next card.';

export function said(which: Which, value: number | null): string {
  if (value === null) return 'off';
  return which === 'stall' ? `${value} min ${NO_EFFECT_YET}` : `$${value.toFixed(2)}`;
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
  const value = parseValue(which, text);
  if (value === undefined) {
    vm.err(BAD[which]);
    return 1;
  }
  if (value === 0) {
    vm.err(`0 isn't a limit: temper limits ${which} off removes it`);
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
  if (current[key] === value) {
    vm.out(`The ${which} limit is already ${said(which, value)}.`);
    return 0;
  }
  await locked(vm, 'limits', async (own) => {
    writeWatchKey(own.home, key, value ?? undefined);
    appendEvent(`limits: ${which} ${said(which, value)} — set by temper limits ${which} ${text}`, {
      home: own.home,
      now: () => new Date(own.now()),
    });
  });
  if (which === 'stall') vm.out(value === null ? 'Stall limit off.' : `Stall set to ${said(which, value)}.`);
  else vm.out(`${value === null ? 'Cost limit off' : `Cost per card set to ${said(which, value)}`}. ${LATER}`);
  return 0;
}

export const limits: Command = {
  name: 'limits',
  summary: 'Show or set the stall time and the cost limit per card.',
  help: `Usage: temper limits [stall <minutes>|off | cost <dollars>|off]

Show the stall time and the cost limit per card, or set one.

  stall <minutes>  Has no effect yet: temper does not stop a quiet session.
                   A hung session holds the watcher until \`temper stop\`.
  cost <dollars>   Stops building a card once its sessions have cost that much.
  off              Removes the limit. Both are off by default.

Type the dollars without a $: in a shell, $40 is read as 0.

The other settings in ~/.config/temper/watch.json are kept.

The watcher needs no restart. It uses a new cost limit from its next card.`,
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
