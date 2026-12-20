import path from 'node:path';
import { UsageError } from '../cli.ts';
import { drawTree, readTree, TreeFormatError } from '../agent-tree.ts';
import type { Tree } from '../agent-tree.ts';
import { readWatchSettings } from '../watch.ts';
import { cardBuilds, isCardRunning, isLocalRunning, localBuilds, recentBuilds } from './builds.ts';
import type { Build } from './builds.ts';
import type { Vm } from './context.ts';
import { said } from './limits-command.ts';
import type { Command } from './main.ts';
import { Cancelled } from './terminal.ts';

const REDRAW_MS = 2000;
const USAGE = 'say which build: temper tree, temper tree <ticket>, temper tree --list or temper tree <number>';
const TICKET = /^[A-Za-z][A-Za-z0-9]*-\d+$/;
const NUMBER = /^[1-9]\d*$/;

type Ask = { kind: 'running' } | { kind: 'list' } | { kind: 'ticket'; ticket: string } | { kind: 'number'; n: number };

function parse(args: string[]): Ask {
  if (args.length > 1) throw new UsageError(USAGE);
  const [arg] = args;
  if (arg === undefined) return { kind: 'running' };
  if (arg === '--list') return { kind: 'list' };
  if (TICKET.test(arg)) return { kind: 'ticket', ticket: arg };
  if (NUMBER.test(arg) && Number.isSafeInteger(Number(arg))) return { kind: 'number', n: Number(arg) };
  throw new UsageError(USAGE);
}

const two = (n: number) => String(n).padStart(2, '0');

// Local time; the date too when it isn't today.
function startedText(at: number, now: number) {
  const date = new Date(at);
  const time = `${two(date.getHours())}:${two(date.getMinutes())}`;
  if (date.toDateString() === new Date(now).toDateString()) return time;
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${time}`;
}

const row = (build: Build, n: number, now: number) =>
  `${n}  ${build.label}  ${startedText(build.startedAt, now)}  ${build.running ? 'running' : 'finished'}`;

// The limits from watch.json, or none when it can't be read.
function limitsText(vm: Vm) {
  try {
    const { stallMinutes, cardCostLimitUsd } = readWatchSettings({ home: vm.home });
    return ` · stall ${said('stall', stallMinutes)} · cost ${said('cost', cardCostLimitUsd)}`;
  } catch {
    return '';
  }
}

function header(vm: Vm, build: Build, tree: Tree, running: boolean) {
  const end = running ? vm.now() : tree.lastWrite;
  const minutes = tree.root.startedAt === null ? '?' : String(Math.round((end - tree.root.startedAt) / 60000));
  const top = `${build.label} · ${minutes} min · ${tree.agents} agents`;
  return build.ticket === null ? top : top + limitsText(vm);
}

// Whether the build shown still runs. Only that build is checked: the list is read once per command.
function stillRunning(vm: Vm, build: Build) {
  if (build.ticket === null) return isLocalRunning({ sessionFile: build.sessionFile, now: vm.now() });
  const session = path.basename(build.sessionFile, '.jsonl');
  return isCardRunning({ home: vm.home, ticket: build.ticket, session });
}

// A read that may only have met a file Claude Code was rewriting: a meta caught empty or partial, an Agent line not yet
// flushed, or a file gone between lstat and open.
const mayPass = (err: unknown) =>
  err instanceof TreeFormatError || (err instanceof Error && 'code' in err && err.code === 'ENOENT');
const READS_IN_A_ROW = 3;

// Draws the build once, or on a terminal again every 2 s while it runs, and once more when it ends. Once a live view
// has drawn a frame, a failed read keeps that frame up and tries again, until three fail in a row.
async function show(vm: Vm, build: Build): Promise<number> {
  const isLive = vm.screen.isTTY && build.running;
  let running = build.running;
  let drawn = false;
  let failed = 0;
  for (;;) {
    let tree: Tree | null = null;
    try {
      tree = readTree(build.sessionFile);
      failed = 0;
    } catch (err) {
      const retry = isLive && drawn && mayPass(err);
      if (!retry && !(err instanceof TreeFormatError)) throw err;
      failed += 1;
      if (!retry || failed >= READS_IN_A_ROW) {
        vm.err((err as Error).message);
        return 1;
      }
    }
    if (tree) {
      const lines = drawTree(tree, { now: vm.now(), header: header(vm, build, tree, running), finished: !running });
      if (isLive) vm.screen.clear();
      lines.forEach((line) => vm.out(line));
      drawn = true;
      if (!isLive || !running) return 0;
    }
    try {
      await vm.sleep(REDRAW_MS);
    } catch (err) {
      if (err instanceof Cancelled) return 0;
      throw err;
    }
    running = stillRunning(vm, build);
  }
}

// The builds of this place: the watcher's cards on the VM, the repo you're in on a Mac. A string is what went wrong.
async function builds(vm: Vm): Promise<Build[] | string> {
  if (vm.platform !== 'darwin') return cardBuilds({ home: vm.home, env: vm.env });
  const repoTop = await mainCheckout(vm);
  if (!repoTop) return "temper tree: run it from inside a git repo: it shows the builds of the repo you're in";
  return localBuilds({ home: vm.home, env: vm.env, repoTop, now: vm.now() });
}

// The main checkout, also from one of its worktrees: the folder that holds the common .git. A submodule's or a bare
// repo's common dir is no such .git, so there it is the checkout you're in. Null outside a repo.
async function mainCheckout(vm: Vm): Promise<string | null> {
  const git = async (args: string[]) => {
    const { status, stdout } = await vm.run('git', ['rev-parse', ...args], { cwd: vm.cwd });
    return status === 0 ? stdout.trim() || null : null;
  };
  const common = await git(['--path-format=absolute', '--git-common-dir']);
  if (!common) return null;
  return path.basename(common) === '.git' ? path.dirname(common) : git(['--show-toplevel']);
}

export const tree: Command = {
  name: 'tree',
  summary: "Show a build's agents as a live tree.",
  runsOnMac: true,
  help: `Usage: temper tree [<ticket> | --list | <number>]

Show a build's agents as a live tree.

  temper tree           The build that is running. With several, lists them to pick from.
  temper tree <ticket>  That card's most recent build, such as temper tree LINK-20.
  temper tree --list    Numbers the 20 most recent builds, newest first, then
                        any running build older than those.
  temper tree <number>  Opens that build from the list.

In a terminal, a running build is drawn again every 2 s until it ends; Ctrl-C
stops watching. Elsewhere it is drawn once.

Each agent's line is marked ✓ done, ⏳ running or ✗ failed or stopped, with its
minutes, model and tool calls; ? stands for what Claude Code's files don't say.

It also runs on a Mac, from inside a git repo: there it shows the builds of that
repo and its worktrees, named by branch. Card builds run on the watcher VM, so a
ticket works only there.`,
  async run(args, vm) {
    const ask = parse(args);
    if (ask.kind === 'ticket' && vm.platform === 'darwin') {
      vm.err(`card builds run on the watcher VM: run temper tree ${ask.ticket} there`);
      return 1;
    }
    const all = await builds(vm);
    if (typeof all === 'string') {
      vm.err(all);
      return 1;
    }
    const recent = recentBuilds(all);
    const now = vm.now();
    if (ask.kind === 'list') {
      if (!recent.length) vm.out('no builds yet');
      recent.forEach((build, i) => vm.out(row(build, i + 1, now)));
      return 0;
    }
    if (ask.kind === 'number') {
      const build = recent[ask.n - 1];
      if (build) return show(vm, build);
      vm.err(`there is no build ${ask.n}: temper tree --list lists them`);
      return 1;
    }
    if (ask.kind === 'ticket') {
      const wanted = ask.ticket.toUpperCase();
      const [build] = recentBuilds(all.filter((b) => b.ticket?.toUpperCase() === wanted));
      if (build) return show(vm, build);
      vm.err(`no build of ${ask.ticket} found`);
      return 1;
    }
    const running = all.filter((b) => b.running);
    if (!running.length) {
      vm.out('no build is running. temper tree --list lists recent ones.');
      return 0;
    }
    if (running.length === 1) return show(vm, running[0]);
    recent.forEach((build, i) => {
      if (build.running) vm.out(row(build, i + 1, now));
    });
    vm.out('temper tree <number> opens one.');
    return 0;
  },
};
