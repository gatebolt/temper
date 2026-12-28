import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GATE, HANG, teamScript } from './build-rig.mjs';
import { watch } from './team-watcher.mjs';
import { waitFor } from './wait-for.mjs';
import { fake, setup, sleep, story } from './watch-setup.mjs';

export const DOWN = () => { throw new TypeError('ECONNREFUSED'); };

// `stop` waits for the end of a poll, makes the change that the watcher has not seen, and tells it to stop.
export function watchUntilStopped(t, { limits } = {}) {
  const net = { answer: null };
  let atEndOfPoll = null;
  const watcher = watch(t, {
    limits,
    fetch: async (url, init) => (await net.answer?.(url, init)) ?? globalThis.fetch(url, init),
    sleep: (ms) => (atEndOfPoll === null ? sleep(ms) : atEndOfPoll()),
  });
  const stop = (change = () => {}) => new Promise((resolve) => {
    atEndOfPoll = async () => {
      atEndOfPoll = null;
      await change();
      resolve(watcher.stop());
    };
  });
  return { net, stop };
}

export async function roleAtWork(worker, actions, options) {
  const t = await setup({ cards: [story()], gates: GATE });
  const reached = join(t.base, 'role-at-work');
  const work = { [worker]: [...actions, { sh: `touch '${reached}'` }, HANG] };
  writeFileSync(t.env.FAKE_CLAUDE_SCRIPT, JSON.stringify(teamScript('KAN-1', { work })));
  const watched = watchUntilStopped(t, options);
  await waitFor(() => existsSync(reached), `${worker} to be at work`);
  return { t, ...watched };
}
export const architectAtWork = (actions = [], options) => roleAtWork('architect card', actions, options);

// As the user does, between two polls.
export function moveUnseen(t, column) {
  const card = fake.state.tasks.find(({ id }) => id === t.tasks.s.id);
  card.status = fake.state.columns.find(({ projectId, name }) => projectId === card.projectId && name === column).slug;
}
