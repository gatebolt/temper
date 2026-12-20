import { parseArgs } from 'node:util';
import { UsageError } from '../cli.ts';
import { githubHost } from '../githost/github.ts';
import { isRepo, mirrorDir } from '../paths.ts';
import type { Command } from './main.ts';

// Left out of the help. temper status runs it, in its own process, so a GitHub that never answers is cut off on time.
export const checkPermissions: Command = {
  name: 'check-permissions',
  summary: "Checks the GitHub token's permissions on a repo, for temper status.",
  help: `Usage: temper check-permissions <owner/repo>

Checks the GitHub token's permissions on a repo, for temper status.`,
  runsOnMac: true,
  async run(args, vm) {
    const { positionals } = parseArgs({ args, options: {}, allowPositionals: true });
    const repo = positionals.length === 1 ? positionals[0]! : '';
    if (!isRepo(repo)) throw new UsageError('give one repo, as owner/repo');
    vm.out(JSON.stringify(githubHost({ repo, env: vm.env, mirror: mirrorDir(vm.home, repo) }).checkPermissions()));
    return 0;
  },
};
