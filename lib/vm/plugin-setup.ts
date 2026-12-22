// Puts in place the plugins the watcher needs that are missing, switched off or not at temper's pin, for temper install
// and temper update.
import { PLUGIN_MS } from './checks.ts';
import type { Marketplace, Plugin } from './checks.ts';
import type { Vm } from './context.ts';
import { whyFailed } from './service.ts';
import { Cancelled } from './terminal.ts';

export type SetupProblem = { found: string; fix: string };

type Step = { failure: string; args: string[] };

const marketplacesOf = (plugins: Plugin[]) => [
  ...new Map(plugins.map((p) => [p.marketplace.name, p.marketplace])).values(),
];

const removal = ({ name, repo }: Marketplace): Step => ({
  failure: `The marketplace ${repo} couldn't be removed`,
  args: ['plugin', 'marketplace', 'remove', name],
});

const addition = ({ repo, ref }: Marketplace): Step => ({
  failure: `The marketplace ${repo} couldn't be added`,
  args: ['plugin', 'marketplace', 'add', ref === null ? repo : `${repo}@${ref}`],
});

// The marketplaces come first: a plugin can't be installed without its own, at its pin.
function steps(plugins: Plugin[]): Step[] {
  const unpinned = plugins.filter((p) => p.state === 'unpinned');
  const unlisted = plugins.filter((p) => p.state === 'missing' && !p.isMarketplaceListed);
  const removals = marketplacesOf(unpinned.filter((p) => p.isMarketplaceListed)).map(removal);
  const additions = marketplacesOf([...unlisted, ...unpinned]).map(addition);
  const each = needsSetup(plugins).map(({ id, label, state }) => {
    const [verb, done] = state === 'off' ? ['enable', 'switched on'] : ['install', 'installed'];
    return { failure: `${label} couldn't be ${done}`, args: ['plugin', verb, id, '--scope', 'user'] };
  });
  return [...removals, ...additions, ...each];
}

const NEEDS_SETUP: readonly Plugin['state'][] = ['missing', 'off', 'unpinned'];

export const needsSetup = (plugins: Plugin[]) => plugins.filter((p) => NEEDS_SETUP.includes(p.state));

// Stops at the first command that fails, and says what it found and the command to run. Null when all worked.
export async function setUpPlugins(service: Vm & { claude: string }, plugins: Plugin[]): Promise<SetupProblem | null> {
  for (const { failure, args } of steps(plugins)) {
    const r = await service.run(service.claude, args, { timeoutMs: PLUGIN_MS });
    if (service.signal.aborted) throw new Cancelled();
    if (r.status !== 0) return { found: `${failure}: ${whyFailed(r)}`, fix: `claude ${args.join(' ')}` };
  }
  return null;
}
