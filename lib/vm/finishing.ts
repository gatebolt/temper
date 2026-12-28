import type { Vm } from './context.ts';

// A stop alone can take the 90 s systemd gives a service to end.
const FINISH_MS = 120_000;

// The same VM for what must be finished once the watcher is off: Ctrl-C ends none of it, so everything has a limit.
export const finishing = (vm: Vm): Vm => ({
  ...vm,
  run: (cmd, args, options) => vm.run(cmd, args, { timeoutMs: FINISH_MS, ...options, evenCancelled: true }),
  sleep: (ms) => vm.sleep(ms, { evenCancelled: true }),
});
