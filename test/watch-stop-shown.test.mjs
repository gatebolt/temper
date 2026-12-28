import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { showStop } from '../lib/vm/show-stop.ts';
import { readStopSteps } from '../lib/watch/stop-steps.ts';
import { CODE, writeFile } from './helpers/build-rig.mjs';
import { fakeVm } from './helpers/fake-vm.ts';
import { architectAtWork, DOWN, moveUnseen, roleAtWork } from './helpers/stopped-watcher.mjs';
import { stopWatchers } from './helpers/team-watcher.mjs';
import { waitFor } from './helpers/wait-for.mjs';

afterEach(stopWatchers);

async function shown(t, stop) {
  const { vm, output } = fakeVm();
  const aboutCards = await showStop({ ...vm, home: t.home }, stop, { isRunning: true, startsAgain: false });
  return [...output().split('\n'), ...aboutCards];
}

test('what a real watcher writes is shown in the agreed words', async () => {
  const { t, stop } = await roleAtWork('engineer 1', [writeFile(CODE, 'export const half = 1;')]);
  assert.deepEqual(await shown(t, stop), [
    'KAN-1 is being built: the Engineer is on task 1.',
    'Stopping the Engineer... stopped.',
    'Saving its unfinished work... saved on the branch and on GitHub.',
    'Writing PROGRESS on the card... written.',
    'KAN-1 is in Blocked. To go on: type temper start, then move the card to Ready.',
  ]);
  assert.equal(t.columnNow('s'), 'Blocked');
});

test('a card that the user had moved, and Kaneo down before temper could say so: it is told where it was', async () => {
  const { t, net, stop } = await architectAtWork();
  let refusals = 0;
  net.answer = (_url, { method = 'GET' } = {}) => {
    if (method === 'GET') return undefined;
    refusals += 1;
    return DOWN();
  };
  moveUnseen(t, 'Backlog');
  await waitFor(() => refusals > 0, 'temper to see the move and to meet the outage');
  const lines = await shown(t, () => stop(() => { net.answer = DOWN; }));
  const left = readStopSteps(t.home).filter(({ kind }) => kind === 'card-left').map(({ how }) => how);
  assert.deepEqual(left, [{ kind: 'not-told', isBegun: true, isMoveTried: false, lastSeenIn: 'Backlog' }]);
  assert.equal(
    lines.at(-1),
    'KAN-1 was in Backlog when temper last read the board. Type temper start, and temper looks again.',
  );
});
