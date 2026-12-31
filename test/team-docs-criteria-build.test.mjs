import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, test } from 'node:test';
import { planPath } from '../lib/team/core/card-files.ts';
import {
  bash, commit, DESCRIPTION, engineerOf, FAILS, HANG, planOf, report, TRIES_EXPORT, TWO_TASKS, writeFile,
} from './helpers/build-rig.mjs';
import { session } from './helpers/fix-sessions.mjs';
import {
  building, changeCriteria, inRepo, inReview, notesOf, promptOf, SLUG, temperStartsAgain, timesRan, untilBlocked, untilRole,
} from './helpers/full-memory.mjs';
import { pullRequests, rolesThatRan, stopWatchers, TEAM } from './helpers/team-watcher.mjs';
import { BOT_PASSWORD, fake } from './helpers/watch-setup.mjs';

const ANSWERS_C3 = 5;
const C3 = '- [ ] C3: the readme explains the export\n';
const CARD = { description: `${DESCRIPTION}${C3}` };
const TASK = { ...TWO_TASKS[0], criteria: 'C1, C2' };
const plansWith = (text) => session(writeFile(planPath(SLUG), text), commit(planPath(SLUG)), report());
const givesC3 = (what = 'explain the export') =>
  plansWith(`## For the Tech writer\n\n- C3 — README.md — ${what}\n\n${planOf(TASK)}`);
const DOCS_WRITTEN = session(writeFile('README.md', '# a repo\n\n## Export\n\nPress Export.'), commit('README.md'), report(ANSWERS_C3));
const READS_README = 'cat README.md';
const qaPasses = (...more) => session(...TRIES_EXPORT, bash(READS_README), report(0,
  ['result: fail', 'result: pass'], ['- C2 fail', '- C2 pass'], ['screenshots:\n- .scratch/export-csv/qa/c2-split-column.png', 'screenshots: none'],
  ['criteria:\n', ['criteria:', ...more, ''].join('\n')]));
const C3_FAILS = `C3 fail — ran \`${READS_README}\` — saw no word on where Export is`;
const SHOT_OF_C3 = `.scratch/${SLUG}/qa/c3-readme.png`;
const QA_FAILS_C3 = session(...TRIES_EXPORT, bash(READS_README), writeFile(SHOT_OF_C3, 'png'), report(0,
  ['- C2 fail', '- C2 pass'], ['criteria:\n', `criteria:\n- ${C3_FAILS}\n`], ['.scratch/export-csv/qa/c2-split-column.png', SHOT_OF_C3]));
const DOCS_FIXED = session(
  writeFile('README.md', '# a repo\n\n## Export\n\nPress Export, above the table.'), commit('README.md'), report(ANSWERS_C3),
);
const WITH_DOCS_CRITERION = {
  'tech-lead card': givesC3(), 'tech-writer card': DOCS_WRITTEN, 'qa card': qaPasses(`- C3 pass — ran \`${READS_README}\` — saw how to export`),
};
const ENGINEER_FAILS_FIRST = { 'engineer 1': [[FAILS], session(...engineerOf(TASK))] };
const TEAM_AFTER_FAILURE = TEAM.toSpliced(3, 0, 'engineer 1');

afterEach(stopWatchers);

// The same commits with another plan in each, as an older temper accepted what this one would refuse.
function rewritePlanOnBranch(t, change) {
  const file = planPath(SLUG);
  const renamed = new Map();
  let parent = inRepo(t, 'merge-base', 'origin/main', 'HEAD');
  for (const sha of inRepo(t, 'rev-list', '--reverse', `${parent}..HEAD`).split('\n')) {
    inRepo(t, 'read-tree', '-u', '--reset', sha);
    if (inRepo(t, 'ls-files', file) !== '') {
      const path = join(inRepo(t, 'rev-parse', '--show-toplevel'), file);
      writeFileSync(path, change(readFileSync(path, 'utf8')));
      inRepo(t, 'add', '-f', file);
    }
    parent = inRepo(t, 'commit-tree', '-p', parent, '-m', inRepo(t, 'log', '-1', '--format=%B', sha), inRepo(t, 'write-tree'));
    renamed.set(sha, parent);
  }
  inRepo(t, 'reset', '-q', '--hard', parent);
  inRepo(t, 'push', '-qf', t.repos['o/app'].remote, 'HEAD');
  return (text) => text.replace(/\b[\da-f]{7,40}\b/g, (short) => {
    const sha = [...renamed.keys()].find((old) => old.startsWith(short));
    return sha === undefined ? short : renamed.get(sha).slice(0, short.length);
  });
}

function acceptedBeforeUpdate(t, change) {
  const withNewCommits = rewritePlanOnBranch(t, change);
  for (const comment of fake.state.comments) comment.content = withNewCommits(comment.content);
  const story = join(t.state, 'cards', 'KAN-1.story.json');
  writeFileSync(story, withNewCommits(readFileSync(story, 'utf8')));
}

describe('a card with a criterion that only docs can meet', { concurrency: 1 }, () => {
  test('gets it met by the Tech writer, and ends in one pull request', async () => {
    const t = await building(WITH_DOCS_CRITERION, { card: CARD });
    await inReview(t);
    assert.deepEqual(rolesThatRan(t), TEAM);
    assert.deepEqual([t.needsYou('s').length, pullRequests(t).length], [0, 1]);
    assert.match(promptOf(t, 'tech-writer card'), /The plan gives you these criteria: C3\./);
    const [note] = notesOf(t, 'tech-writer card');
    assert.match(note, /^Criteria for you:\n[^]*\ncriteria:\n- C3 — README\.md — explain the export\nwhat to do: /);
  });

  test('that fails QA goes back to the Tech writer alone, and ends in review', async () => {
    const t = await building({
      ...WITH_DOCS_CRITERION,
      'tech-writer card': [DOCS_WRITTEN, DOCS_FIXED],
      'qa card': [QA_FAILS_C3, WITH_DOCS_CRITERION['qa card']],
    }, { card: CARD });
    await inReview(t);
    assert.deepEqual(rolesThatRan(t), TEAM.toSpliced(-1, 0, 'tech-writer card', 'qa card'));
    assert.equal(timesRan(t, 'engineer 1'), 1);
    const [, afterQa] = notesOf(t, 'tech-writer card');
    assert.ok(afterQa.includes(C3_FAILS), afterQa);
    assert.equal(t.needsYou('s').length, 0);
  });

  test('has a secret in what the plan says of it redacted in the note', async () => {
    const t = await building(
      { ...WITH_DOCS_CRITERION, 'tech-lead card': givesC3(`explain ${BOT_PASSWORD}`), 'tech-writer card': [HANG] }, { card: CARD },
    );
    await untilRole(t, 'tech-writer card');
    const [note] = notesOf(t, 'tech-writer card');
    assert.match(note, /^- C3 — README\.md — explain \*\*\*$/m);
  });

  test('that the user deletes once it is planned still reaches review, with one round of the Tech writer', async () => {
    const t = await building({ ...WITH_DOCS_CRITERION, ...ENGINEER_FAILS_FIRST, 'qa card': qaPasses() }, { card: CARD });
    await untilBlocked(t);
    changeCriteria(t, (text) => text.replace(C3, ''));
    temperStartsAgain(t);
    await t.move('s', 'Ready');
    await inReview(t);
    assert.equal(timesRan(t, 'tech-writer card'), 1);
    assert.deepEqual(rolesThatRan(t), TEAM_AFTER_FAILURE);
    assert.equal(t.needsYou('s').length, 1);
  });
});

test('a card whose old plan has text like the section goes on after a restart, and reaches review', async () => {
  const t = await building({ ...ENGINEER_FAILS_FIRST });
  await untilBlocked(t);
  const lookalike = '\n\n### For the tech writer\n\n- C2 — README.md — mention the quotes\n';
  acceptedBeforeUpdate(t, (plan) => `${plan.trimEnd()}${lookalike}`);
  temperStartsAgain(t);
  await t.move('s', 'Ready');
  await inReview(t);
  assert.deepEqual(rolesThatRan(t), TEAM_AFTER_FAILURE);
  assert.doesNotMatch(promptOf(t, 'tech-writer card'), /gives you these criteria/);
  assert.equal(t.needsYou('s').length, 1);
});
