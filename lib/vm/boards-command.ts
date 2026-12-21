import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createBoard, linkedIn } from '../board.ts';
import { UsageError } from '../cli.ts';
import { createClient } from '../kaneo.ts';
import { KNOWN_SETTINGS, readWatchSettings } from '../watch/settings.ts';
import { parseWatchList, resolveWatchList, watchListText } from '../watch-list.ts';
import type { WatchList } from '../watch-list.ts';
import { COLUMN } from '../workflow.ts';
import { kaneoCheck, printChecks, watchedBoards } from './checks.ts';
import type { Vm } from './context.ts';
import { isLink } from './disk.ts';
import { lockedInTurn } from './lock.ts';
import type { Command } from './main.ts';
import { Cancelled } from './terminal.ts';
import { watchFile, writeWatchKey } from './watch-file.ts';

const UNCHANGED = 'Nothing was changed.';
const PICKED_UP = "A running watcher uses it after the card it's building.";
const UNFINISHED = new Set<string>([COLUMN.inProgress, COLUMN.inReview]);

function readList(vm: Vm): WatchList | Error {
  try {
    return readWatchSettings({ home: vm.home }).watch;
  } catch (err) {
    return err as Error;
  }
}

// Whether watch.json is a JSON object of known keys whose `watch` key alone is wrong.
function isWatchWrong(home: string) {
  let given;
  try {
    given = JSON.parse(readFileSync(watchFile(home), 'utf8'));
  } catch {
    return false;
  }
  if (typeof given !== 'object' || given === null || Array.isArray(given)) return false;
  if (Object.keys(given).some((key) => !KNOWN_SETTINGS.includes(key))) return false;
  try {
    parseWatchList(given.watch);
    return false;
  } catch {
    return true;
  }
}

// The list as it is, or undefined when it can't be changed, which is said. `orWrong` takes a wrong `watch` key as an
// empty one, for --all to remove.
function changeable(vm: Vm, { orWrong = false } = {}): WatchList | undefined {
  // A card session may have left it.
  if (isLink(watchFile(vm.home))) {
    vm.err('~/.config/temper/watch.json is a link; nothing was changed.');
    return undefined;
  }
  const current = readList(vm);
  if (!(current instanceof Error)) return current;
  if (orWrong && isWatchWrong(vm.home)) return [];
  vm.err(current.message);
  vm.err(UNCHANGED);
  return undefined;
}

async function save(vm: Vm, list: WatchList) {
  await lockedInTurn(vm, 'boards', async (own) => writeWatchKey(own.home, 'watch', list ?? undefined));
  vm.out(`Saved: builds from ${watchListText(list)}. ${PICKED_UP}`);
  return 0;
}

async function show(vm: Vm): Promise<number> {
  const list = readList(vm);
  if (list instanceof Error) {
    vm.err(list.message);
    return 1;
  }
  const check = await kaneoCheck(vm);
  if (!check.seen) {
    printChecks(vm, [check]);
    return 1;
  }
  const { boards, problems } = resolveWatchList(list, check.seen);
  const watched = new Set(boards.map((b) => b.id));
  vm.out(`Builds from: ${watchListText(list)}`);
  for (const ws of check.seen) {
    vm.out(`${ws.name}:`);
    const linked = linkedIn([ws]);
    if (!linked.length) vm.out('  (no linked boards)');
    for (const b of linked) vm.out(`${watched.has(b.id) ? '  * ' : '    '}${ws.name}/${b.slug}`);
  }
  if (!problems.length) return 0;
  printChecks(
    vm,
    watchedBoards(vm, check).checks.filter((c) => c.result === 'broken'),
  );
  return 1;
}

const sameSet = (a: WatchList, b: string[]) =>
  a !== null && new Set(a).size === new Set(b).size && b.every((e) => a.includes(e));

// Asks only when there are warnings; nothing is written before a yes.
async function agreed(vm: Vm, warnings: string[], yes: boolean) {
  for (const line of warnings) vm.out(line);
  if (!warnings.length || yes) return true;
  if (!vm.term.isTTY) {
    vm.err("There's no terminal to ask in: run it in a terminal, or pass --yes.");
  } else if (await vm.term.confirm('Save the new list?')) return true;
  vm.err(UNCHANGED);
  return false;
}

async function setList(vm: Vm, given: string[], yes: boolean): Promise<number> {
  // A wrong `watch` key is replaced whole, and none of its boards count as watched.
  const current = changeable(vm, { orWrong: true });
  if (current === undefined) return 1;
  let list: string[];
  try {
    list = parseWatchList(given, null) as string[];
  } catch (err) {
    vm.err((err as Error).message);
    vm.err(UNCHANGED);
    return 1;
  }
  let problems: string[] = [];
  const warnings: string[] = [];
  const check = await kaneoCheck(vm, undefined, async (session, _projects, seen) => {
    const wanted = resolveWatchList(list, seen);
    problems = wanted.problems;
    if (problems.length || sameSet(current, list)) return;
    const kept = new Set(wanted.boards.map((b) => b.id));
    const was = new Set(resolveWatchList(current, seen).boards.map((b) => b.id));
    const fetch: typeof vm.fetch = (input, init) =>
      vm.fetch(input, { ...init, signal: AbortSignal.any([vm.signal, ...(init?.signal ? [init.signal] : [])]) });
    const client = createClient({ ...session, fetch, sleep: vm.sleep });
    for (const ws of seen) {
      for (const board of linkedIn([ws]).filter((b) => was.has(b.id) && !kept.has(b.id))) {
        if (vm.signal.aborted) throw new Cancelled();
        let cards;
        try {
          cards = await createBoard({ client, projectId: board.id, workspaceId: ws.id }).listCards();
        } catch (err) {
          if (vm.signal.aborted) throw new Cancelled();
          warnings.push(
            `couldn't count the cards on ${ws.name}/${board.slug}: ${(err as Error).message.split('\n')[0]}`,
          );
          continue;
        }
        const n = cards.filter((c) => UNFINISHED.has(c.column)).length;
        if (n) {
          warnings.push(
            `${ws.name}/${board.slug} has ${n} unfinished ${n === 1 ? 'card' : 'cards'} (In Progress or In Review) that this watcher will stop looking after.`,
          );
        }
      }
    }
  });
  if (vm.signal.aborted) throw new Cancelled();
  if (!check.seen) {
    printChecks(vm, [check]);
    vm.err(UNCHANGED);
    return 1;
  }
  if (problems.length) {
    for (const line of problems) vm.err(line);
    vm.err(UNCHANGED);
    return 1;
  }
  if (sameSet(current, list)) {
    vm.out('The watch list is already that.');
    return 0;
  }
  if (!(await agreed(vm, warnings, yes))) return 1;
  return save(vm, list);
}

async function setAll(vm: Vm): Promise<number> {
  const current = changeable(vm, { orWrong: true });
  if (current === undefined) return 1;
  if (current === null) {
    vm.out('It already builds from all boards.');
    return 0;
  }
  return save(vm, null);
}

export const boards: Command = {
  name: 'boards',
  summary: 'Set which boards the watcher builds from, or show them.',
  help: `Usage: temper boards [<workspace>/<board>...] [--all] [--yes]

Show the boards the bot can see, starred where the watcher builds from them,
or set the boards it builds from.

  <workspace>/<board>  A workspace's name and a board's key, written
                       as Kaneo shows them on cards: GateBolt/TEMPER.
                       The board key matches in any case; the
                       workspace doesn't. * as a whole side means
                       every one, as in GateBolt/* or */TEMPER.
  --all                Build from every linked board again, and clear a
                       malformed list.

Each entry has to match a linked board, or nothing is changed. When a board
left out has cards In Progress or In Review, it says so and asks first. --yes
answers that, for when there is no terminal.

The other settings in ~/.config/temper/watch.json are kept. A running watcher
uses the new list after the card it's building, without a restart.`,
  async run(args, vm) {
    const { values, positionals } = parseArgs({
      args,
      options: { all: { type: 'boolean', default: false }, yes: { type: 'boolean', default: false } },
      allowPositionals: true,
    });
    if (values.all && positionals.length) {
      throw new UsageError('give boards or --all, not both');
    }
    if (values.all) return setAll(vm);
    if (positionals.length) return setList(vm, positionals, values.yes);
    return show(vm);
  },
};
