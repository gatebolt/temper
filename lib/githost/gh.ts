import { execFileSync } from 'node:child_process';
import { hostCall, refusedUnlessOutOfReach, type HostErrorKind } from './host-error.ts';

export type GhCalls = {
  run(args: string[], input?: string, kindOf?: (err: unknown) => HostErrorKind): string;
  write(args: string[], input: string): string;
  json<T>(args: string[]): T;
  everyPage<T>(route: string): T[];
};

export const defaultBranchOf = (gh: GhCalls, repo: string) =>
  gh.run(['repo', 'view', repo, '--json', 'defaultBranchRef', '-q', '.defaultBranchRef.name']).trim();

export function ghCalls(gh: string, env: NodeJS.ProcessEnv): GhCalls {
  const run = (args: string[], input?: string, kindOf?: (err: unknown) => HostErrorKind) => hostCall(() =>
    execFileSync(gh, args, { encoding: 'utf8', env, input, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }), kindOf);
  const json = <T>(args: string[]): T => JSON.parse(run(args));
  return {
    run,
    write: (args, input) => run(args, input, refusedUnlessOutOfReach),
    json,
    everyPage: <T>(route: string) => json<T[]>(['api', route, '--paginate', '--slurp']),
  };
}
