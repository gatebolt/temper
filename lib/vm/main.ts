import { UsageError } from '../cli.ts';
import { readVersion, versionText } from '../version.ts';
import { boards } from './boards-command.ts';
import { OutputClosed, hide, refusal } from './context.ts';
import type { Vm } from './context.ts';
import { pause, resume, start, stop } from './control.ts';
import { autoUpdate } from './auto-update-command.ts';
import { limits } from './limits-command.ts';
import { install } from './install.ts';
import { CommandRunning } from './lock.ts';
import { logs } from './logs.ts';
import { checkPermissions } from './permissions-command.ts';
import { prune } from './prune.ts';
import { rotate } from './rotate.ts';
import { sandbox } from './sandbox-command.ts';
import { status } from './status.ts';
import { Cancelled } from './terminal.ts';
import { tree } from './tree-command.ts';
import { uninstall } from './uninstall.ts';
import { scheduledUpdate } from './scheduled-update.ts';
import { finishUpdate, update } from './update.ts';

export interface Command {
  name: string;
  summary: string;
  help: string;
  // Also runs on a Mac, where every other command is refused.
  runsOnMac?: true;
  run(args: string[], vm: Vm): Promise<number>;
}

const COMMANDS: Command[] = [
  install,
  status,
  pause,
  resume,
  stop,
  start,
  update,
  rotate,
  sandbox,
  boards,
  autoUpdate,
  limits,
  logs,
  tree,
  prune,
  uninstall,
];

const help = () =>
  [
    'Usage: temper <command>',
    '',
    ...COMMANDS.map((c) => `  ${c.name.padEnd(13)}${c.summary}`),
    '',
    'temper <command> --help says more about a command.',
  ].join('\n');

const isHelp = (arg: string) => arg === '--help' || arg === '-h';

// parseArgs's own errors are wrong usage too.
const isUsage = (err: unknown) =>
  err instanceof UsageError || String((err as NodeJS.ErrnoException)?.code).startsWith('ERR_PARSE_ARGS_');

// 0 fine, 1 failed or a check broken, 2 wrong usage, 130 cancelled.
export async function main(argv: string[], vm: Vm): Promise<number> {
  try {
    return await dispatch(argv, vm);
  } finally {
    vm.term.close();
  }
}

async function dispatch(argv: string[], vm: Vm): Promise<number> {
  const [name, ...args] = argv;
  if (name === undefined || isHelp(name)) {
    vm.out(help());
    return 0;
  }
  if (name === '--version') {
    vm.out(versionText(readVersion(vm.pluginDir)));
    return 0;
  }
  const command = [...COMMANDS, finishUpdate, scheduledUpdate, checkPermissions].find((c) => c.name === name);
  if (!command) {
    vm.err(`temper: there is no ${name.startsWith('-') ? 'option' : 'command'} ${name}. temper --help lists them.`);
    return 2;
  }
  if (args.some(isHelp)) {
    vm.out(command.help);
    return 0;
  }
  const refused = command.runsOnMac && vm.platform === 'darwin' ? null : refusal(vm);
  if (refused) {
    vm.err(refused);
    return 1;
  }
  try {
    return await command.run(args, vm);
  } catch (err) {
    if (err instanceof Cancelled) {
      if (!(vm.signal.reason instanceof OutputClosed)) vm.err('Cancelled.');
      return 130;
    }
    if (err instanceof CommandRunning) {
      vm.err(err.message);
      return 1;
    }
    // Hidden first: a secret cut in two by the split would no longer be found.
    const line = hide(vm.secrets, String((err as Error)?.message || err)).split('\n')[0];
    vm.err(`temper: ${line}`);
    if (!isUsage(err)) return vm.signal.aborted ? 130 : 1;
    vm.err(`temper ${name} --help says how to use it.`);
    return 2;
  }
}
