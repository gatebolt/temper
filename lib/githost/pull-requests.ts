import type { GhCalls } from './gh.ts';
import {
  DraftsUnavailable, HostError, NO_DRAFTS, refusedUnlessOutOfReach, stderrOf, type HostErrorKind,
} from './host-error.ts';

const PRS_SEARCHED = 100;

export type FoundPr = { number: number; url: string; state: string; isDraft: boolean };
export type NewPr = { head: string; base: string; title: string; body: string; draft?: boolean };

export const prBase = (gh: GhCalls, repo: string, number: number) =>
  gh.run(['api', `repos/${repo}/pulls/${number}`, '--jq', '.base.ref']).trim();

export function pullRequestsOn(repo: string, gh: GhCalls) {
  const { run, json } = gh;
  const runForDraft = (args: string[], input?: string, kindOf?: (err: unknown) => HostErrorKind) => {
    try {
      return run(args, input, kindOf);
    } catch (err) {
      throw NO_DRAFTS.test(stderrOf(err)) ? new DraftsUnavailable(err) : err;
    }
  };
  const createPr = ({ head, base, title, body, draft = false }: NewPr) => {
    const args = ['pr', 'create', '--repo', repo, '--head', head, '--base', base, '--title', title, '--body-file', '-'];
    return draft ? runForDraft([...args, '--draft'], body) : run(args, body);
  };

  const changePr = (number: number) =>
    ['api', `repos/${repo}/pulls/${number}`, '--method', 'PATCH', '--silent', '--input', '-'];

  const headSha = (number: number | string) => {
    const sha = run(['api', `repos/${repo}/pulls/${number}`, '--jq', '.head.sha']).trim();
    if (!/^[0-9a-f]{40,64}$/.test(sha)) throw new HostError(`pull request ${number} has no head commit`);
    return sha;
  };

  return {
    headSha,
    findPr(head: string) {
      type Found = FoundPr & { isCrossRepository: boolean };
      const found = json<Found[]>(['pr', 'list', '--repo', repo, '--head', head, '--state', 'all',
        '--json', 'number,url,state,isDraft,isCrossRepository', '--limit', String(PRS_SEARCHED)]);
      // A fork's branch can have the same name.
      const own = found.filter((p) => !p.isCrossRepository);
      const pr = own.find((p) => p.state === 'OPEN') ?? own[0];
      return pr ? { number: pr.number, url: pr.url, state: pr.state, isDraft: pr.isDraft } : null;
    },
    openPr(pr: NewPr) {
      const url = createPr(pr).trim().split('\n').pop()!;
      const number = Number(url.match(/\/pull\/(\d+)/)?.[1]);
      if (!number) throw new HostError(`gh pr create printed no pull request url: ${url}`);
      return { number, url };
    },
    // Through the REST API, which needs no more than a fine-grained token's Pull requests permission.
    describePr(number: number, { title, body }: { title: string; body: string }) {
      run(changePr(number), JSON.stringify({ title, body }));
    },
    prBase: (number: number) => prBase(gh, repo, number),
    retarget(number: number, base: string) {
      gh.write(changePr(number), JSON.stringify({ base }));
    },
    markReady(number: number) {
      run(['pr', 'ready', String(number), '--repo', repo]);
    },
    markDraft(number: number) {
      runForDraft(['pr', 'ready', String(number), '--repo', repo, '--undo'], undefined, refusedUnlessOutOfReach);
    },
    prState(number: number | string) {
      const { state } = json<{ state: 'OPEN' | 'MERGED' | 'CLOSED' }>(['pr', 'view', String(number), '--repo', repo, '--json', 'state']);
      const mapped = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' }[state];
      if (!mapped) throw new Error(`unknown pull request state ${state}`);
      return mapped as 'open' | 'merged' | 'closed';
    },
  };
}
