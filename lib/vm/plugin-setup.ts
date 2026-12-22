// Puts in place the plugins the watcher needs that are missing or switched off, for temper install and temper update.
import { PLUGIN_MS } from './checks.ts';
import type { Plugin } from './checks.ts';
import type { Vm } from './context.ts';
import { whyFailed } from './service.ts';
import { Cancelled } from './terminal.ts';

export type SetupProblem = { found: string; fix: string };

type Step = { failure: string; args: string[] };

// The marketplaces that aren't listed come first: a plugin can't be installed without its own.
function steps(plugins: Plugin[]): Step[] {
  const unlisted = plugins.filter((p) => p.state === 'missing' && !p.isMarketplaceListed).map((p) => p.marketplace);
  const marketplaces = [...new Map(unlisted.map((m) => [m.name, m])).values()].map(({ repo, ref }) => ({
    failure: `The marketplace ${repo} couldn't be added`,
    args: ['plugin', 'marketplace', 'add', ref === null ? repo : `${repo}@${ref}`],
  }));
  const each = needsSetup(plugins).map(({ id, label, state }) => {
    const verb = state === 'off' ? 'enable' : 'install';
    return { failure: `${label} couldn't be ${DONE[state]}`, args: ['plugin', verb, id, '--scope', 'user'] };
  });
  return [...marketplaces, ...each];
}

type Unset = Plugin & { state: 'missing' | 'off' };
export const DONE: Record<Unset['state'], string> = { missing: 'installed', off: 'switched on' };
export const needsSetup = (plugins: Plugin[]) =>
  plugins.filter((p): p is Unset => p.state === 'missing' || p.state === 'off');

// Stops at the first command that fails, and says what it found and the command to run. Null when all worked.
export async function setUpPlugins(service: Vm & { claude: string }, plugins: Plugin[]): Promise<SetupProblem | null> {
  for (const { failure, args } of steps(plugins)) {
    const r = await service.run(service.claude, args, { timeoutMs: PLUGIN_MS });
    if (service.signal.aborted) throw new Cancelled();
    if (r.status !== 0) return { found: `${failure}: ${whyFailed(r)}`, fix: `claude ${args.join(' ')}` };
  }
  return null;
}
