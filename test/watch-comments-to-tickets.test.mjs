import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import { criteriaOf } from '../lib/team/core/criteria.ts';
import { commit, GATE, HANG, report, teamScript, writeFile } from './helpers/build-rig.mjs';
import { recordOf, setPullRequest } from './helpers/finished-project.mjs';
import { session } from './helpers/fix-sessions.mjs';
import * as onSmall from './helpers/pr-conversation.mjs';
import {
  askedIn, asksForNothing, isDraft, isReady, LAST, LEAD, doneByUser, momentsOn, nothingMoreHappens, ofKind,
  readyByHand, readyToMerge, repliesOn, replyAt, rolesOn, runsOfLastQa, said, SMALL, smallOnesMerged, TICKET,
  ticketsOf, understands, UNDERSTOOD, untilReady, untilSaid, WANTS, writes,
} from './helpers/project-comments.mjs';
import { killBeforeTheMove, passes, poll, polls, pollUntil, script } from './helpers/qa-card.mjs';
import { gate } from './helpers/role-rig.mjs';
import { pullRequests, stopWatchers } from './helpers/team-watcher.mjs';
import { NO_CHANGE, PLANS, recordOf as recordOfTicket } from './helpers/team-built-card.mjs';
import { BOT_PASSWORD, fake, lastQaCard, setup, story } from './helpers/watch-setup.mjs';

const INITIATIVE = { key: 'init', type: 'initiative', column: 'In Progress', title: 'Ship it', labels: ['designed'] };
const ONE_RUN = ['Run 1: passed'];
const TWO_RUNS = [...ONE_RUN, 'Run 2: passed'];
const DOCS_EXAMPLE = 3;
const WRITES_DOCS = session(writeFile('README.md', '# a repo\n\nIt names the file.'), commit('README.md'), report(DOCS_EXAMPLE));
const linkTo = (t, ticket, title) =>
  `[${ticket}: ${title}](${fake.url}/dashboard/workspace/ws1/project/${t.kan.project.id}/task/${t.tasks[ticket].id})`;

afterEach(stopWatchers);

test('a clear comment on the last pull request: a ticket, a draft, built, tested again, and ready again', async () => {
  const t = await readyToMerge({
    ...teamScript(TICKET), [`${TICKET} ${LEAD}`]: ofKind('docs'), [`${TICKET} tech-writer card`]: WRITES_DOCS,
  }, { gates: GATE });
  assert.deepEqual(runsOfLastQa(t), ONE_RUN);
  writes(t, 7, WANTS);
  await poll(t);
  const [made] = ticketsOf(t);
  assert.deepEqual([made.title, made.labels, made.parents, askedIn(made)],
    [`Your comment on pull request #${LAST}`, ['type:improvement'], [t.tasks.init.id], [String(LAST), 'comment-7']]);
  assert.ok(made.description.includes(`> ${WANTS}\n`), made.description);
  assert.deepEqual([isDraft(t), t.columnNow('init'), momentsOn(t)], [true, 'In Progress', ['made']]);
  assert.ok(replyAt(t, 'made').includes(`> ${WANTS}\n\n🔧 temper: I made ${linkTo(t, TICKET, `Your comment on pull request #${LAST}`)} of this.`), replyAt(t, 'made'));

  await untilSaid(t, 'read');
  assert.ok(replyAt(t, 'read').includes(`We understood: ${UNDERSTOOD} The team builds it on [${TICKET}: `), replyAt(t, 'read'));
  await pollUntil(t, () => t.columnNow('lastQa') === 'Ready', 'the last QA card to wait for the ticket');
  await untilSaid(t, 'ready');
  assert.match(replyAt(t, 'ready'), new RegExp(`\\[${TICKET}: [^\\n]* is in the project now\\. All e2e tests run again`));
  assert.equal(isDraft(t), true);
  await untilReady(t);
  assert.deepEqual([runsOfLastQa(t), t.columnNow('lastQa'), momentsOn(t)], [TWO_RUNS, 'Done', ['made', 'read', 'ready']]);
  assert.match(pullRequests(t).find(({ number }) => number === LAST).body, /Whole app tested: passed, /);
  const [before, after] = await nothingMoreHappens(t, () => said(t));
  assert.deepEqual(after, before);
});

test('three comments left together are one ticket, and one left while it is built is the next', async () => {
  const t = await readyByHand({ [`${TICKET} ${LEAD}`]: [[HANG]] });
  for (const id of [7, 8, 9]) writes(t, id, `${WANTS} ${id}`);
  await untilSaid(t, 'made');
  await pollUntil(t, () => rolesOn(t).length === 1, 'the Tech lead to start');
  writes(t, 10, 'And say how long it took.');
  await untilSaid(t, 'made', { times: 2 });
  await polls(t, 3);
  assert.deepEqual(ticketsOf(t).map(askedIn), [[String(LAST), 'comment-7, comment-8, comment-9'], [String(LAST), 'comment-10']]);
  assert.equal(ticketsOf(t)[0].title, `Your 3 comments on pull request #${LAST}`);
  assert.deepEqual(momentsOn(t), ['made', 'made']);
});

// `restarts`: temper is killed once the run is on the card, before it moves the card.
async function commentedDuringRun({ text, techLead }, { restarts = false } = {}) {
  const t = await readyToMerge({ [`${TICKET} ${LEAD}`]: understands() });
  writes(t, 7, WANTS);
  await untilSaid(t, 'read');
  const { closed, open } = gate(t);
  script(t, { 'KAN-3 qa card': [[], passes(t, { before: [closed] }), passes(t)], [`${TICKET} architect card`]: [HANG], [`KAN-5 ${LEAD}`]: techLead, 'KAN-5 architect card': [HANG] });
  await doneByUser(t, TICKET, 43);
  await pollUntil(t, () => rolesOn(t, 'KAN-3').length === 2, 'QA to start again');
  writes(t, 8, text);
  await untilSaid(t, 'made', { times: 2 });
  open();
  if (restarts) await killBeforeTheMove(t, 'lastQa', TWO_RUNS.length);
  return t;
}

describe('a comment that comes while the last QA card runs', { concurrency: 1 }, () => {
  for (const [when, restarts] of [['', false], [', also when temper is killed before the card moves', true]]) {
    test(`it asks for nothing: the tests do not run again${when}`, async () => {
      const t = await commentedDuringRun({ text: 'Thanks!', techLead: asksForNothing }, { restarts });
      await untilReady(t);
      assert.deepEqual([runsOfLastQa(t), ticketsOf(t).map(({ column }) => column)], [TWO_RUNS, ['Done', 'Done']]);
    });

    test(`it asks for a change: the tests run again after its ticket${when}`, async () => {
      const t = await commentedDuringRun({ text: WANTS, techLead: understands() }, { restarts });
      await untilSaid(t, 'read', { times: 2 });
      await pollUntil(t, () => t.columnNow('lastQa') === 'Ready', 'the last QA card to wait for the ticket');
      assert.deepEqual([isDraft(t), runsOfLastQa(t)], [true, TWO_RUNS]);
      await doneByUser(t, 'KAN-5', 44);
      await untilReady(t);
      assert.deepEqual(runsOfLastQa(t), [...TWO_RUNS, 'Run 3: passed']);
    });
  }
});

test('a secret in a comment is neither on its ticket nor in the reply', async () => {
  const t = await readyByHand({ [`${TICKET} ${LEAD}`]: [[HANG]] });
  writes(t, 7, `${WANTS} The password is ${BOT_PASSWORD}.`);
  await untilSaid(t, 'made');
  assert.match(ticketsOf(t)[0].description, /The password is \*\*\*/);
  assert.match(replyAt(t, 'made'), /The password is /);
  const written = JSON.stringify([fake.state.tasks, fake.state.comments, repliesOn(t)]);
  assert.ok(!written.includes(BOT_PASSWORD), written);
});

test('a comment by somebody without write access makes no ticket', async () => {
  const t = await readyByHand();
  writes(t, 7, WANTS, { login: 'reader' });
  writes(t, 8, WANTS, { login: 'stranger' });
  await polls(t, 3);
  assert.deepEqual([said(t), isReady(t)], [{ tickets: [], moments: [], onSmall: [] }, true]);
});

describe('small pull requests', { concurrency: 1 }, () => {
  test('a comment on a merged one makes a ticket under the Initiative, also before the last one is open, and the replies are there', async () => {
    const t = await smallOnesMerged({ [`${TICKET} ${LEAD}`]: understands() });
    writes(t, 7, WANTS, { on: SMALL });
    await untilSaid(t, 'read', { on: SMALL });
    const [made] = ticketsOf(t);
    assert.deepEqual([askedIn(made), made.parents, momentsOn(t, SMALL)], [[String(SMALL), 'comment-7'], [t.tasks.init.id], ['made', 'read']]);
    assert.deepEqual(criteriaOf(made.description), ['C1']);
    for (const moment of ['made', 'read']) assert.doesNotMatch(replyAt(t, moment, SMALL), /merge yet/);
  });

  test('a comment on an open one goes to its own ticket', async () => {
    const { t, pollUntil: untilHeld } = await onSmall.commentedCard({ inProject: true });
    onSmall.comments(t, 7, WANTS);
    await untilHeld(() => onSmall.seenOn(t).length === 1, 'the team to read it');
    assert.match(onSmall.seenOn(t)[0], /I have read this/);
    assert.deepEqual(ticketsOf(t), []);
  });

  // The team has finished the ticket, and the comment has come. `techLead`: what it does then.
  async function commentedTicket(techLead) {
    const t = await setup({
      cards: [story({ parent: 'init' }), INITIATIVE, lastQaCard(['s'], { column: 'Backlog' })],
      gates: GATE, mergesOnGithub: true, script: {
        ...teamScript('KAN-1', { work: { 'tech-lead card': [PLANS, techLead] } }), [`${TICKET} ${LEAD}`]: [HANG],
      },
    });
    t.setGh({ permissions: { ana: 'write' } });
    await pollUntil(t, () => recordOfTicket(t)?.phase === 'ci', 'the team to finish');
    return t;
  }
  async function mergedByTheUser(t) {
    setPullRequest(t, 1, { state: 'MERGED' });
    await pollUntil(t, () => t.columnNow('s') === 'Done', 'the ticket to be Done');
  }

  test('a comment that the team had answered before the merge makes no ticket, though the answer was lost', async () => {
    const t = await commentedTicket(NO_CHANGE);
    onSmall.failsAt(t, onSmall.POSTING);
    onSmall.comments(t, 7, WANTS);
    const answered = /comment-7\n(?:.*\n)*?- tech-lead, the whole card, round \d+: passed/;
    await pollUntil(t, () => answered.test(t.comment('s', 'PROGRESS')), 'the team to answer it');
    await mergedByTheUser(t);
    t.setGh({ fail: {} });
    await polls(t, 4);
    assert.deepEqual([ticketsOf(t), onSmall.repliesOn(t), onSmall.seenOn(t)], [[], [], []]);
    onSmall.comments(t, 8, 'And in blue.');
    await pollUntil(t, () => ticketsOf(t).length === 1, 'the ticket of the later comment');
    assert.deepEqual(ticketsOf(t).map(askedIn), [['1', 'comment-8']]);
  });

  test('a comment that the team had only read before the merge becomes a ticket', async () => {
    const t = await commentedTicket([HANG]);
    onSmall.comments(t, 7, WANTS);
    await pollUntil(t, () => onSmall.seenOn(t).length === 1 && t.comment('s', 'PROGRESS').includes('comment-7'), 'the team to read it');
    await mergedByTheUser(t);
    await untilSaid(t, 'made', { on: 1 });
    await polls(t, 3);
    assert.deepEqual([ticketsOf(t).map(askedIn), momentsOn(t, 1)], [[['1', 'comment-7']], ['seen', 'made']]);
  });

  test('GitHub fails on the last one: the comment on a merged one still becomes a ticket', async () => {
    const t = await readyByHand({ [`${TICKET} ${LEAD}`]: [[HANG]] });
    const { conversation } = t.hosts['o/app'];
    const { updatedAt } = conversation;
    conversation.updatedAt = (number) => {
      if (number === LAST) throw new Error('HTTP 502: Bad Gateway');
      return updatedAt(number);
    };
    writes(t, 7, WANTS);
    writes(t, 8, WANTS, { on: SMALL });
    await untilSaid(t, 'made', { on: SMALL });
    assert.deepEqual(ticketsOf(t).map(askedIn), [[String(SMALL), 'comment-8']]);
  });

  test('GitHub cannot list the merged ones: the comment on the last one still becomes a ticket', async () => {
    const t = await readyByHand({ [`${TICKET} ${LEAD}`]: [[HANG]] });
    t.hosts['o/app'].conversation.mergedInto = () => { throw new Error('HTTP 502: Bad Gateway'); };
    writes(t, 7, WANTS);
    await untilSaid(t, 'made');
    assert.deepEqual(ticketsOf(t).map(askedIn), [[String(LAST), 'comment-7']]);
  });
});

test('the user merges while a comment is unread: the Initiative is Done, and no ticket is made', async () => {
  const t = await readyByHand();
  writes(t, 7, WANTS);
  setPullRequest(t, LAST, { state: 'MERGED' });
  await polls(t, 3);
  assert.deepEqual([t.columnNow('init'), ticketsOf(t), repliesOn(t), recordOf(t)], ['Done', [], [], null]);
});
