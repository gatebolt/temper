import { join } from 'node:path';
import { prStore } from '../../lib/prs.ts';
import { runCycle } from '../../lib/watch/cycle.ts';
import { memoOf } from '../../lib/watch/options.ts';
import { GATE, GOOD_WORK, HANG, teamScript } from './build-rig.mjs';
import { session } from './fix-sessions.mjs';
import { answersComments } from './pr-conversation.mjs';
import { now, rolesThatRan } from './team-watcher.mjs';
import { waitFor } from './wait-for.mjs';
import { count, git, sessionTickets, setup, story } from './watch-setup.mjs';

export const BUTTON = 'The button should say "Download"';
export const READY_TO_MERGE = 'the pull request is ready to merge';
export const PLANS = session(...GOOD_WORK['tech-lead card']);
export const CHECKS = session(...GOOD_WORK['check card']);
export const NO_CHANGE = answersComments('no change — the design asks for it');
export const TECH_LEAD_HANGS = { 'tech-lead card': [PLANS, [HANG]] };

export const poll = (t) => runCycle(t.opts);
export const polls = async (t, times) => { for (let i = 0; i < times; i += 1) await poll(t); };
export const pollUntil = (t, isTrue, what) => waitFor(async () => (await poll(t), isTrue()), what, { tries: 400 });
export const heldOf = (t, key = 's') => memoOf(t.opts).finishedCards.get(t.tasks[key].id);
export const recordOf = (t, key = 's') => prStore(join(t.state, 'prs.json')).get(t.tasks[key].id);
export const worktreeOf = (t) => join(t.clone(), '.claude', 'worktrees', 'kan-1-export-csv');
export const progressOf = (t) => t.comment('s', 'PROGRESS');
export const rolesOf = (t, ticket = 'KAN-1') => rolesThatRan(t).filter((_, i) => sessionTickets(t)[i] === ticket);
export const techLeadsOf = (t, ticket) => rolesOf(t, ticket).filter((role) => role === 'tech-lead card').length;
export const saysOnCard = (t, line) => count(progressOf(t), line);

// Built by its team up to In Review, as only then its branch and its PROGRESS prove what was done.
export async function finishedCard({ work = {}, more = {}, ...options } = {}) {
  const t = await setup({ cards: [story()], gates: GATE, script: { ...teamScript('KAN-1', { work }), ...more }, ...options });
  t.fetch = globalThis.fetch;
  t.opts.fetch = (...request) => t.fetch(...request);
  t.setGh({ permissions: { owner: 'admin', ana: 'write' } });
  await pollUntil(t, () => now(t) === READY_TO_MERGE, 'the card to be ready to merge');
  return t;
}

// So that temper can't open it.
export function putOnAnotherBranch(t) {
  git(['-C', worktreeOf(t), 'checkout', '-q', '-b', 'another']);
  return () => git(['-C', worktreeOf(t), 'checkout', '-q', '-']);
}
