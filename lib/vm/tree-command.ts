import { drawTree, readTree, TreeFormatError } from '../agent-tree.ts';
import type { Tree } from '../agent-tree.ts';
import { readWatchSettings } from '../watch.ts';
import { chooseBuild, parseAsk, placeBuilds, stillRunning } from './builds.ts';
import type { Build } from './builds.ts';
import type { Vm } from './context.ts';
import { said } from './limits-command.ts';
import type { Command } from './main.ts';
import { Cancelled } from './terminal.ts';

const REDRAW_MS = 2000;

// Never throws: limits that can't be read are left out.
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
    const ask = parseAsk(args, 'tree');
    if (ask.kind === 'ticket' && vm.platform === 'darwin') {
      vm.err(`card builds run on the watcher VM: run temper tree ${ask.ticket} there`);
      return 1;
    }
    const all = await placeBuilds(vm, 'tree');
    if (typeof all === 'string') {
      vm.err(all);
      return 1;
    }
    const build = await chooseBuild(vm, ask, all, 'tree');
    return typeof build === 'number' ? build : show(vm, build);
  },
};
