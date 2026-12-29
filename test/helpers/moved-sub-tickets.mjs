import { commit, DESCRIPTION, engineerOf, HANG, report, TEST, TWO_TASKS, writeFile } from './build-rig.mjs';
import { session } from './fix-sessions.mjs';
import { building, inRepo, poll, pollUntil, statusOf, untilRole } from './full-memory.mjs';
import { TWO_PIECES } from './split-card-work.mjs';
import { count, fake } from './watch-setup.mjs';

const [FIRST_TASK, SECOND_TASK] = TWO_TASKS;
export const BUILDS_FIRST = session(...engineerOf(FIRST_TASK));
export const BUILDS_SECOND = session(...engineerOf(SECOND_TASK));
export const OWN_FILE = 'lib/half-done.ts';
// Commits work that is not finished, and stays at work.
export const HALF_DONE = [writeFile(OWN_FILE, 'export const half = 1;'), commit(OWN_FILE), HANG];
export const HALF_DONE_IN_SHARED = [
  writeFile(TEST, 'throw new Error("not yet");'), writeFile(OWN_FILE, 'export const half = 1;'), commit(TEST, OWN_FILE), HANG,
];
// The report of a card without its second criterion.
export const TESTS_FIRST = session(report(
  0, ['result: fail', 'result: pass'], ['- C2 fail — a field with a comma splits into two columns\n', ''],
  ['screenshots:\n- .scratch/export-csv/qa/c2-split-column.png', 'screenshots: none'],
));

// A card in two pieces, KAN-2 (`first`) and KAN-3 (`second`), once this role is at work.
export async function splitCardAt(role, work) {
  const t = await building((rig) => ({ ...TWO_PIECES, ...(typeof work === 'function' ? work(rig) : work) }));
  await untilRole(t, role);
  const [first, second] = fake.state.tasks.filter(({ id }) => id !== t.tasks.s.id);
  Object.assign(t.tasks, { first, second });
  return t;
}

export async function halfDoneAt(role, work) {
  const t = await splitCardAt(role, work);
  await pollUntil(t, () => isInBranch(t, OWN_FILE), 'the unfinished work to be committed');
  return t;
}

export const isInBranch = (t, file) => inRepo(t, 'ls-files').split('\n').includes(file);
export const timesTakenOut = (t) => count(inRepo(t, 'log', '--format=%s'), 'take the unfinished work of KAN-2 out');
export const isUntouched = (t) => inRepo(t, 'status', '--porcelain') === '';

export async function polls(t, times = 3) {
  for (let n = 0; n < times; n += 1) await poll(t);
}

export async function moveAndPoll(t, key, column) {
  await t.move(key, column);
  await polls(t);
}

export const requestsAbout = ({ tasks }, key) => fake.requests.filter(({ url, path }) => String(url ?? path).includes(tasks[key].id)).length;
export const timesTooLate = (t) => count(statusOf(t), 'You brought KAN-3 back too late');

export function addOtherCard(t) {
  const { id: projectId } = t.kan.project;
  t.tasks.other = fake.state.addTask({
    projectId, title: 'Another card', column: 'Ready', labels: ['type:story'], description: DESCRIPTION,
  });
}
