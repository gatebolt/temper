import { UsageError } from '../cli.ts';
import { appendEvent } from '../events.ts';
import { quietMsFrom } from '../team/core/decisions/quiet-role.ts';
import { DEFAULT_LIMIT, limitInUse, LOWEST_LIMIT } from '../team/core/memory-limit.ts';
import { readWatchSettings } from '../watch/settings.ts';
import type { Vm } from './context.ts';
import { isLink } from './disk.ts';
import { locked } from './lock.ts';
import type { Command } from './main.ts';
import { WATCH_SHOWN, watchFile, writeWatchKey } from './watch-file.ts';

type Which = 'stall' | 'cost' | 'context';
type Settings = { stallMinutes: number | null; cardCostLimitUsd: number | null; contextTokens: number | null };

const MINUTE = 60_000;
const MAX_DOLLARS = 1e9;
const KEYS = { stall: 'stallMinutes', cost: 'cardCostLimitUsd', context: 'contextTokens' } as const;
const SHAPE = { stall: /^\d+$/, cost: /^\d+(\.\d{1,2})?$/, context: /^\d+$/ } as const;
const FITS: Record<Which, (value: number) => boolean> = {
  stall: Number.isSafeInteger,
  cost: (value) => Number.isFinite(value) && value < MAX_DOLLARS,
  context: (value) => Number.isSafeInteger(value) && value >= LOWEST_LIMIT,
};
const BAD = {
  stall: 'stall must be a positive whole number of minutes, or off',
  cost: 'cost must be a positive number of US dollars, in whole cents, or off',
  context: `context must be a whole number of tokens, or off. The lowest is ${LOWEST_LIMIT.toLocaleString('en-US')}, as Claude Code accepts no less`,
} as const;
const ZERO = {
  stall: "0 isn't a stall time: temper limits stall off sets it back to 15 min",
  cost: "0 isn't a limit: temper limits cost off removes it",
} as const;
const USAGE =
  'say which: temper limits stall <minutes>|off, temper limits cost <dollars>|off or temper limits context <tokens>|off';
const LATER = 'A running watcher uses it from its next card.';

const isWhich = (text: string): text is Which => Object.hasOwn(KEYS, text);

export function said(which: Which, value: number | null): string {
  if (which === 'stall') return `${quietMsFrom(value) / MINUTE} min`;
  if (which === 'context') return `${limitInUse(value).toLocaleString('en-US')} tokens`;
  return value === null ? 'off' : `$${value.toFixed(2)}`;
}

function saidInAnswer(which: Which, value: number | null): string {
  const isDefault = which !== 'cost' && value === null;
  return `${said(which, value)}${isDefault ? ', the default' : ''}`;
}

function stallAnswer(value: number | null): string {
  return `Stall set to ${saidInAnswer('stall', value)}. ${LATER}`;
}

function costAnswer(value: number | null): string {
  return `${value === null ? 'Cost limit off' : `Cost per card set to ${said('cost', value)}`}. ${LATER}`;
}

function contextAnswer(value: number | null): string {
  return `Context limit set to ${saidInAnswer('context', value)}. ${LATER}`;
}

const ANSWER = { stall: stallAnswer, cost: costAnswer, context: contextAnswer } as const;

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
  return FITS[which](value) ? value : undefined;
}

function zeroProblem(which: Which, value: number | null): string | null {
  return value === 0 && which !== 'context' ? ZERO[which] : null;
}

async function setLimit(vm: Vm, which: Which, text: string): Promise<number> {
  const value = parseValue(which, text);
  if (value === undefined) {
    vm.err(BAD[which]);
    return 1;
  }
  const zero = zeroProblem(which, value);
  if (zero !== null) {
    vm.err(zero);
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
    vm.out(`The ${which} limit is already ${saidInAnswer(which, value)}.`);
    return 0;
  }
  await locked(vm, 'limits', async (own) => {
    writeWatchKey(own.home, key, value ?? undefined);
    appendEvent(`limits: ${which} ${said(which, value)} — set by temper limits ${which} ${text}`, {
      home: own.home,
      now: () => new Date(own.now()),
    });
  });
  vm.out(ANSWER[which](value));
  return 0;
}

export const limits: Command = {
  name: 'limits',
  summary: 'Show or set the stall time, the cost limit per card and the context limit.',
  help: `Usage: temper limits [stall <minutes>|off | cost <dollars>|off | context <tokens>|off]

Show the stall time, the cost limit per card and the context limit, or set one.

  stall <minutes>   How long a role is quiet before temper looks at it, and then between
                    looks: a whole number from 1. Off means 15.
  cost <dollars>    Stops building a card once its sessions have cost that much.
  context <tokens>  How full a role's memory may get: a whole number from ${LOWEST_LIMIT}, the
                    lowest that Claude Code accepts. Off means ${DEFAULT_LIMIT}.
  off               Removes the cost limit, or sets the stall time back to 15 and the
                    context limit to ${DEFAULT_LIMIT}.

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
        [
          `Stall: ${said('stall', current.stallMinutes)}.`,
          `Cost per card: ${said('cost', current.cardCostLimitUsd)}.`,
          `Context: ${said('context', current.contextTokens)}.`,
        ].join(' '),
      );
      return 0;
    }
    const [which, value, ...more] = args;
    if (more.length || value === undefined || !isWhich(which)) throw new UsageError(USAGE);
    return setLimit(vm, which, value);
  },
};
