import { HostError } from '../../lib/githost/host-error.ts';
import { isByTemper, markIn } from '../../lib/team/core/pull-request/reply-mark.ts';
import { ROLE_SPECS } from '../../lib/team/core/role-table.ts';
import { HANG, report } from './build-rig.mjs';
import { finishedProject, inRemote, projectAtItsEnd, PROJECT, push } from './finished-project.mjs';
import { asksUser, session } from './fix-sessions.mjs';
import { headingsOf, passes, polls, pollThrough, script } from './qa-card.mjs';
import { pullRequests, rolesThatRan } from './team-watcher.mjs';
import { fake, sessionTickets } from './watch-setup.mjs';

// The ticket that is made of the first comment, after the Initiative, its first ticket and its last QA card.
export const TICKET = 'KAN-4';
export const LEAD = 'tech-lead card';
export const SMALL = 41;
export const LAST = 42;
export const [CHANGE, NOTHING] = ROLE_SPECS['tech-lead'].examples.flatMap(({ facts }, at) => (facts.cardType === 'comment' ? [at] : []));
export const WANTS = 'Please tell me which file it wrote.';
export const VAGUE = "This doesn't feel right.";
export const UNDERSTOOD = 'The message after an export must name the file that was written.';
const IN_REPO = ['lib/export/csv.ts:31', 'README.md:1'];

export const understands = (...edits) => session(report(CHANGE, IN_REPO, IN_REPO, IN_REPO, ...edits));
export const ofKind = (kind) => understands(['kind: improvement', `kind: ${kind}`]);
export const quoting = (quote) => understands(['"tell me which file it wrote"', `"${quote}"`]);
export const asksForNothing = session(report(NOTHING));
export const asks = (question = 'What should be different?') => session(asksUser('tech-lead', question));

const PEOPLE = { owner: 'admin', ana: 'write', reader: 'read' };
const smallOne = (over = {}) => ({ number: SMALL, head: 'feat/KAN-2-add-a-link', base: PROJECT, state: 'MERGED', checks: [], comments: [],
  url: `https://github.com/o/app/pull/${SMALL}`, updatedAt: 'when it was merged', ...over });

export const isReady = (t) => pullRequests(t).some(({ number, draft }) => number === LAST && !draft) && t.columnNow('init') === 'In Review';
function checksPass(t) {
  t.setGh({ prs: pullRequests(t).map((one) => ({ ...one, checks: ['pass'] })) });
}
export const untilReady = (t) => pollThrough(t, () => (checksPass(t), isReady(t)), 'the last pull request to be ready');

// `sessions`: what the roles do on the tickets that come.
export async function smallOnesMerged(sessions = {}, { small, ...options } = {}) {
  const t = await projectAtItsEnd(options);
  prepare(t, sessions, small);
  return t;
}

function prepare(t, sessions, small) {
  push(t, { 'clicks.txt': 'clicks: 1\n' }, PROJECT);
  inRemote(t, 'branch', smallOne().head, PROJECT);
  t.setGh({ permissions: PEOPLE, prs: [smallOne(small)] });
  script(t, { 'KAN-3 qa card': passes(t), [`${TICKET} architect card`]: [HANG], ...sessions });
}

// temper's own QA has passed on the last QA card, and the user can merge the last pull request.
export async function readyToMerge(sessions, options) {
  const t = await smallOnesMerged(sessions, options);
  await t.move('lastQa', 'Ready');
  await untilReady(t);
  return t;
}

// The user has moved the last QA card to Done.
export async function readyByHand(sessions = {}, options) {
  const t = await finishedProject(options);
  prepare(t, sessions);
  await untilReady(t);
  return t;
}

const changePullRequest = (t, number, change) =>
  t.setGh({ prs: pullRequests(t).map((one) => (one.number === number ? { ...one, ...change(one) } : one)) });
let changes = 0;
const changedNow = () => ({ updatedAt: `change ${(changes += 1)}` });

export function writes(t, id, body, { on = LAST, login = 'ana' } = {}) {
  const written = { id, body, created_at: new Date().toISOString().replace(/\.\d+/, ''), user: { login, type: 'User' } };
  changePullRequest(t, on, ({ comments = [] }) => ({ comments: [...comments, written], ...changedNow() }));
}
export const editsComment = (t, id, body, on = LAST) =>
  changePullRequest(t, on, ({ comments }) => ({ comments: comments.map((one) => (one.id === id ? { ...one, body } : one)), ...changedNow() }));
export const deletesComment = (t, id, on = LAST) =>
  changePullRequest(t, on, ({ comments }) => ({ comments: comments.filter((one) => one.id !== id), ...changedNow() }));

export const repliesOn = (t, number = LAST) =>
  (pullRequests(t).find((one) => one.number === number)?.comments ?? []).map(({ body }) => body).filter(isByTemper);
const momentOf = (text) => markIn(text).moment.replace(/^stopped-\d+$/, 'stopped');
export const momentsOn = (t, number) => repliesOn(t, number).map(momentOf);
export const replyAt = (t, moment, number) => repliesOn(t, number).findLast((text) => momentOf(text) === moment);
export async function untilSaid(t, moment, { times = 1, on = LAST } = {}) {
  const isSaid = () => momentsOn(t, on).filter((one) => one === moment).length >= times;
  await pollThrough(t, () => (checksPass(t), isSaid()), `${times} times "${moment}" on the pull request`);
  ticketsOf(t);
}

// Those made of comments, oldest first. A test can use the ticket of each as its key.
export function ticketsOf(t) {
  const made = fake.state.tasks.filter(({ description }) => description?.includes('Asked on: pull request '));
  return made.map((task) => {
    const ticket = `KAN-${task.number}`;
    t.tasks[ticket] = Object.assign(task, { projectId: t.kan.project.id });
    const parents = fake.state.relations.filter(({ relationType, targetTaskId }) => relationType === 'subtask' && targetTaskId === task.id);
    return { ticket, title: task.title, description: task.description, column: t.columnNow(ticket), labels: t.labelsNow(ticket).sort(),
      parents: parents.map(({ sourceTaskId }) => sourceTaskId) };
  });
}
export const runsOfLastQa = (t) => headingsOf(t, 'lastQa');

// The ticket has a small pull request.
export async function doneByUser(t, ticket, number, state = 'MERGED') {
  ticketsOf(t);
  const head = `feat/${ticket}-by-user`;
  inRemote(t, 'branch', head, PROJECT);
  const url = `https://github.com/o/app/pull/${number}`;
  t.setGh({ prs: [...pullRequests(t), smallOne({ number, url, head, state })] });
  const { description } = await t.card(ticket);
  await t.kan.board.updateCard(t.tasks[ticket].id, { description: `PR: ${url}\n\n${description}` });
  await t.move(ticket, 'Done');
}

export async function nothingMoreHappens(t, see) {
  const before = see();
  await polls(t, 4);
  return [before, see()];
}

const down = () => new HostError(new Error('HTTP 502: Bad Gateway'));

// Each different call to GitHub fails the first time. `isDone`: GitHub does it, and only its answer is lost.
export function failsOnceAtEachCall(t, { isDone }) {
  const host = t.hosts['o/app'];
  const failed = new Set();
  const failingOnce = (on, name, keyOf = (...args) => JSON.stringify(args)) => {
    const call = on[name];
    on[name] = (...args) => {
      const key = `${name} ${keyOf(...args)}`;
      if (failed.has(key)) return call(...args);
      failed.add(key);
      if (isDone) call(...args);
      throw down();
    };
  };
  for (const name of ['prState', 'markDraft', 'markReady', 'describePr']) failingOnce(host, name);
  for (const name of ['updatedAt', 'comments', 'mergedInto']) failingOnce(host.conversation, name);
  failingOnce(host.conversation, 'post', (number, text) => `${number} ${text.split('\n').at(-1)}`);
  return failed;
}

const ASKED_ON = /Asked on: pull request (\d+) \((.*)\)/;
export const askedIn = ({ description }) => ASKED_ON.exec(description).slice(1);
export const isDraft = (t) => pullRequests(t).find(({ number }) => number === LAST).draft;
export const rolesOn = (t, ticket = TICKET) => rolesThatRan(t).filter((_, i) => sessionTickets(t)[i] === ticket);
export const said = (t) => ({ tickets: ticketsOf(t).map(({ ticket }) => ticket), moments: momentsOn(t), onSmall: momentsOn(t, SMALL) });
