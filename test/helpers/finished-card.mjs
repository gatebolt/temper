import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prStore } from '../../lib/prs.ts';
import { cardNames, makeWorktree } from '../../lib/team/card-worktree.ts';
import { newStory } from '../../lib/team/core/ticket/story.ts';
import { runCycle } from '../../lib/watch/cycle.ts';
import { memoOf } from '../../lib/watch/options.ts';
import { BRANCH, CODE, GATE, HANG, teamScript, TEST } from './build-rig.mjs';
import { commitFiles } from './card-repo.mjs';
import { pullRequests, TEAM } from './team-watcher.mjs';
import { waitFor } from './wait-for.mjs';
import { setup, story } from './watch-setup.mjs';
import { planWith } from './follow-card.ts';

export const setPullRequest = (t, changes) => t.setGh({ prs: pullRequests(t).map((pr) => ({ ...pr, ...changes })) });

const PLAN = planWith([{ n: 1, name: 'Export', model: 'Sonnet', reason: 'ordinary', files: [CODE, TEST], tests: [TEST], criteria: ['C1', 'C2'] }]);
const EVENTS = TEAM.map((worker) => {
  const [role, task] = worker.split(' ');
  const handoff = { kind: 'done', role, task: task === 'card' ? task : Number(task), round: 1, sessionId: worker,
    summary: 'Did the job.', fields: {}, proof: [], findings: [], previous: [] };
  return { kind: 'round', handoff, startCommit: '', endCommit: '' };
});

// As its team leaves it, with no session run. `poll` is one cycle of the watcher that holds it. A test can put its own
// `t.fetch` between the watcher and Kaneo.
export async function heldCard({
  card = { column: 'In Review' }, phase = 'review', gates = GATE, files = {}, others = [], isDraft = false,
  work = { 'engineer card': [HANG] },
} = {}) {
  const t = await setup({ cards: [story(card), ...others], gates, files,
    script: teamScript('KAN-1', { work }) });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  const { id, projectId } = t.tasks.s;
  const host = t.hosts['o/app'];
  host.fetch();
  host.ensureClone(t.clone(), 'main');
  const names = cardNames(await t.card('s'));
  const worktree = makeWorktree({ host, clone: t.clone(), main: 'main' }, names);
  commitFiles(worktree.path, { [CODE]: 'export const done = 1;\n' });
  host.pushBranch(t.clone(), BRANCH);
  const pullRequest = { number: 1, url: 'https://github.com/o/app/pull/1' };
  t.setGh({ prs: [{ ...pullRequest, head: BRANCH, base: 'main', state: 'OPEN', draft: isDraft, checks: ['pass'] }] });
  const prs = prStore(join(t.state, 'prs.json'));
  prs.track({ ...pullRequest, cardId: id, projectId, repo: 'o/app', branch: BRANCH, kind: 'ticket', phase });
  mkdirSync(join(t.state, 'cards'), { recursive: true });
  writeFileSync(join(t.state, 'cards', 'KAN-1.story.json'), JSON.stringify({ ...newStory(0), prUrl: pullRequest.url }));
  const onTeam = { ticket: names.ticket, slug: names.slug, base: 'main', criteria: ['C1', 'C2'], gates: [GATE], designFiles: [CODE, TEST] };
  memoOf(t.opts).finishedCards.set(id, { onTeam, names, worktree, progress: { plan: PLAN, events: EVENTS }, isToFix: false,
    tipAtHandOver: { commit: worktree.tip() }, wasOnGithub: true, isInstalled: true, installCommand: null });
  const poll = () => runCycle(t.opts);
  return { t, poll, pollUntil: (isTrue, what) => waitFor(async () => (await poll(), isTrue()), what) };
}
