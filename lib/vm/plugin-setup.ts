// Puts in place the plugins the watcher needs that are missing, switched off or not at temper's pin, for temper install
// and temper update.
import { PLUGIN_MS } from './checks.ts';
import type { Marketplace, Plugin } from './checks.ts';
import type { Vm } from './context.ts';
import { whyFailed } from './service.ts';
import { Cancelled } from './terminal.ts';

export type SetupProblem = { found: string; fix: string };
// `done` says what changed, one line for each plugin, as far as it got.
export type Setup = { done: string[]; problem: SetupProblem | null };

// `done` is null for a marketplace step: the plugin step after it says what changed.
type Step = { failure: string; args: string[]; done: string | null };

const OUTCOMES = {
  missing: { verb: 'install', done: 'installed', failed: "couldn't be installed" },
  off: { verb: 'enable', done: 'switched on', failed: "couldn't be switched on" },
  unpinned: { verb: 'install', done: "moved to temper's pin", failed: "couldn't be installed at temper's pin" },
} as const;

type NeedsSetup = Plugin & { state: keyof typeof OUTCOMES };

const needsSetup = (plugins: Plugin[]) => plugins.filter((p): p is NeedsSetup => p.state in OUTCOMES);

const marketplacesOf = (plugins: Plugin[]) => [
  ...new Map(plugins.map((p) => [p.marketplace.name, p.marketplace])).values(),
];

const removal = ({ name, repo }: Marketplace): Step => ({
  failure: `The marketplace ${repo} couldn't be removed`,
  args: ['plugin', 'marketplace', 'remove', name],
  done: null,
});

const addition = ({ repo, ref }: Marketplace): Step => ({
  failure: `The marketplace ${repo} couldn't be added`,
  args: ['plugin', 'marketplace', 'add', ref === null ? repo : `${repo}@${ref}`],
  done: null,
});

// The marketplaces come first: a plugin can't be installed without its own, at its pin.
function steps(plugins: Plugin[]): Step[] {
  const unpinned = plugins.filter((p) => p.state === 'unpinned');
  const unlisted = plugins.filter((p) => p.state === 'missing' && !p.isMarketplaceListed);
  const removals = marketplacesOf(unpinned.filter((p) => p.isMarketplaceListed)).map(removal);
  const additions = marketplacesOf([...unlisted, ...unpinned]).map(addition);
  const each = needsSetup(plugins).map(({ id, label, state }) => {
    const { verb, done, failed } = OUTCOMES[state];
    return { failure: `${label} ${failed}`, args: ['plugin', verb, id, '--scope', 'user'], done: `${label} ${done}` };
  });
  return [...removals, ...additions, ...each];
}

// Stops at the first command that fails, and says what it found and the command to run.
export async function setUpPlugins(service: Vm & { claude: string }, plugins: Plugin[]): Promise<Setup> {
  const done: string[] = [];
  for (const step of steps(plugins)) {
    const r = await service.run(service.claude, step.args, { timeoutMs: PLUGIN_MS });
    if (service.signal.aborted) throw new Cancelled();
    if (r.status !== 0) {
      return { done, problem: { found: `${step.failure}: ${whyFailed(r)}`, fix: `claude ${step.args.join(' ')}` } };
    }
    if (step.done !== null) done.push(step.done);
  }
  return { done, problem: null };
}

export const doneLines = ({ done }: Setup) => done.map((line) => `  ✓ ${line}`);
