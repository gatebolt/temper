// A real watcher that builds cards of watch-setup with a whole team, and what a test sees of them.
import { runWatcher } from '../../lib/watch.ts';
import { waitFor } from './wait-for.mjs';
import { git } from './watch-setup.mjs';

const watchers = new Set();
export const stopWatchers = async () => { for (const watcher of [...watchers]) await watcher.stop().catch(() => {}); };

export function watch(t, opts = {}) {
  const controller = new AbortController();
  const ended = runWatcher({ ...t.opts, pollMs: () => 50, ...opts, signal: controller.signal,
    limits: { ...t.opts.limits, backoffMs: 100, backoffMaxMs: 100, ...opts.limits } });
  ended.catch(() => {});
  const watcher = {
    ended,
    async stop() {
      watchers.delete(watcher);
      controller.abort();
      await ended;
    },
  };
  watchers.add(watcher);
  return watcher;
}

export const rolesThatRan = (t) => t.prompts().map((prompt) => /\/handoffs\/([^./]+)\.([^./]+)\.r/.exec(prompt)).map(([, task, role]) => `${role} ${task}`);
export const roleStarted = (t, role) => waitFor(() => rolesThatRan(t).includes(role), `${role} to start`);
export const inColumn = (t, column, key = 's') => waitFor(() => t.columnNow(key) === column, `${key} in ${column}`);
export const now = (t, key = 's') => /\*\*Now:\*\* (.*)\. \*\*Next:\*\*/.exec(t.comment(key, 'STATUS'))?.[1];
export const pullRequests = (t) => t.ghState().prs;
export const filesAt = (t, ref) => git(['--git-dir', t.repos['o/app'].remote, 'ls-tree', '-r', '--name-only', ref]).split('\n');

export const TEAM = ['architect card', 'tech-lead card', 'engineer 1', 'reviewer 1', 'tech-writer card', 'qa card', 'check card'];
