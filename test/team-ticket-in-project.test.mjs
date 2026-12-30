import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { cardNames, makeWorktree } from '../lib/team/card-worktree.ts';
import { onBase } from '../lib/team/on-base.ts';
import { readPlanning } from '../lib/team/planning-files.ts';
import { projectDesignFor } from '../lib/team/project-design.ts';
import { cardRepo, commitFiles, git, write } from './helpers/card-repo.mjs';

const PROJECT = 'project/KAN-1-ship-it';
const DESIGN = '.scratch/kan-1-ship-it/design.md';
const DESIGN_TEXT = 'People are kept in one file.\n';
const NAMES = cardNames({ ticket: 'KAN-3', title: 'Export csv' });
const OWN_DESIGN = '.scratch/kan-3-export-csv/design.md';
const OWN_TEXT = '## Files\n\n- README.md — change — says how\n';

function update({ host, clone }) {
  host.fetch();
  host.fetchInto(clone);
}

function ticketOn(base, { onProject = {}, names = NAMES } = {}) {
  const { ctx, pushFiles } = cardRepo();
  pushFiles({ 'project.txt': 'of the project\n', ...onProject }, PROJECT);
  const on = onBase(ctx, base);
  update(on);
  const worktree = makeWorktree(on, names);
  const pushToProject = (files) => {
    pushFiles(files, PROJECT);
    update(on);
  };
  return { on, worktree, pushToProject };
}
const withDesign = { onProject: { [DESIGN]: DESIGN_TEXT } };

describe("a ticket's project has a design", () => {
  test('once that is in what the ticket has of the project branch', () => {
    const { on, worktree, pushToProject } = ticketOn(PROJECT);
    assert.equal(projectDesignFor(on, worktree), null);
    pushToProject({ [DESIGN]: DESIGN_TEXT });
    assert.equal(projectDesignFor(on, worktree), null, 'not merged in yet');
    worktree.mergeBase();
    assert.equal(projectDesignFor(on, worktree), DESIGN);
  });

  test('also when a role of the ticket has deleted it', () => {
    const { on, worktree } = ticketOn(PROJECT, withDesign);
    git(worktree.path, 'rm', '-q', DESIGN);
    git(worktree.path, 'commit', '-q', '-m', 'delete it');
    assert.equal(projectDesignFor(on, worktree), DESIGN);
  });

  test('not for a card on main, whatever main has in .scratch/', () => {
    const { on, worktree } = ticketOn('main');
    commitFiles(worktree.path, { '.scratch/main/design.md': 'of main\n' });
    git(on.clone, 'push', '-q', on.host.remote, `${worktree.branch}:main`);
    on.host.fetch();
    assert.ok(worktree.filesAt(worktree.baseInBranch()).has('.scratch/main/design.md'));
    assert.equal(projectDesignFor(on, worktree), null);
  });

  test("not for the project's own run, whose draft is at the same path", () => {
    const names = { ticket: 'KAN-1', slug: 'kan-1-ship-it', branch: 'run/KAN-1-ship-it' };
    const { on, worktree } = ticketOn(PROJECT, { ...withDesign, names });
    assert.equal(projectDesignFor(on, worktree), null);
  });
});

const CRLF = { '.gitattributes': '* text eol=crlf\n' };

// Two people each change another line, from the same commit, and one merges the other's work.
function mergeTwoEdits({ on }, lines) {
  const folder = join(on.clone, '..', 'two-edits');
  git(on.clone, 'worktree', 'add', '-q', '--detach', folder, `origin/${PROJECT}`);
  const start = git(folder, 'rev-parse', 'HEAD');
  const first = commitFiles(folder, { [DESIGN]: ['FIRST', ...lines.slice(1)].join('\n') });
  git(folder, 'checkout', '-q', start);
  commitFiles(folder, { [DESIGN]: [...lines.slice(0, 5), 'LAST', ''].join('\n') });
  git(folder, 'merge', '-q', '-m', 'merge the other edit', first);
  git(folder, 'push', '-q', on.host.remote, `HEAD:${PROJECT}`);
  update(on);
}

describe("the Architect of a ticket and the project's design", () => {
  const putBack = ({ worktree }) => ({
    refused: `${DESIGN}: it changed, but a ticket leaves the project's design as it is: ` +
      `put back the text it has at commit ${worktree.baseInBranch().slice(0, 12)}, and commit that`,
  });

  function designedTicket(base = PROJECT, onProject = {}) {
    const t = ticketOn(base, { onProject: { ...withDesign.onProject, ...onProject } });
    const mainAtStart = t.worktree.baseInBranch();
    commitFiles(t.worktree.path, { [OWN_DESIGN]: OWN_TEXT });
    const card = { slug: NAMES.slug, projectDesign: projectDesignFor(t.on, t.worktree) };
    const read = (fields = { design: OWN_DESIGN }, role = 'architect') =>
      readPlanning(card, { step: { note: null }, mainAtStart }, { role, fields }, { plan: null, events: [] }, t.worktree);
    return { ...t, read };
  }

  test('a report beside the unchanged design is accepted', () => {
    assert.deepEqual(designedTicket().read(), { designFiles: ['README.md'] });
  });

  for (const [what, change] of [
    ['committed a change of it', (folder) => commitFiles(folder, { [DESIGN]: 'mine\n' })],
    ['committed a change of it, and put it back on disk alone', (folder) => {
      commitFiles(folder, { [DESIGN]: 'mine\n' });
      write(folder, { [DESIGN]: DESIGN_TEXT });
    }],
    ['changed it on disk alone', (folder) => write(folder, { [DESIGN]: 'mine\n' })],
    ['deleted it on disk alone', (folder) => rmSync(join(folder, DESIGN))],
  ]) {
    test(`a report of one who ${what} is refused`, () => {
      const t = designedTicket();
      change(t.worktree.path);
      assert.deepEqual(t.read(), putBack(t));
      assert.deepEqual(t.read({ answer: 'Yes.' }), putBack(t), 'an answer alone too');
    });

    test(`and is refused where a checkout changes the ends of lines: ${what}`, () => {
      const t = designedTicket(PROJECT, CRLF);
      change(t.worktree.path);
      assert.deepEqual(t.read(), putBack(t));
    });
  }

  test('a checkout that changes the ends of lines is no change', () => {
    const { read, worktree } = designedTicket(PROJECT, CRLF);
    assert.equal(worktree.readOnDisk(DESIGN), DESIGN_TEXT.replace('\n', '\r\n'));
    assert.deepEqual(read(), { designFiles: ['README.md'] });
  });

  test('two edits of the design that git merged on the project branch are no change', () => {
    const lines = ['first', '2', '3', '4', '5', 'last', ''];
    const t = designedTicket(PROJECT, { [DESIGN]: lines.join('\n') });
    mergeTwoEdits(t, lines);
    t.worktree.mergeBase();
    assert.equal(t.worktree.read(DESIGN), ['FIRST', ...lines.slice(1, 5), 'LAST', ''].join('\n'));
    assert.deepEqual(t.read(), { designFiles: ['README.md'] });
  });

  test('the text that the refusal names puts it right, also once the project has a newer design', () => {
    const { read, worktree, pushToProject } = designedTicket();
    commitFiles(worktree.path, { [DESIGN]: 'mine\n' });
    pushToProject({ [DESIGN]: 'A newer design.\n' });
    const [, commit] = /at commit ([0-9a-f]+)/.exec(read().refused);
    git(worktree.path, 'checkout', '-q', commit, '--', DESIGN);
    git(worktree.path, 'commit', '-q', '-m', 'put it back');
    assert.deepEqual(read(), { designFiles: ['README.md'] });
  });

  test('a change that came in from the project branch in the round is no change of the Architect', () => {
    const { read, worktree, pushToProject } = designedTicket();
    pushToProject({ [DESIGN]: 'A new design.\n' });
    worktree.mergeBase();
    assert.deepEqual(read(), { designFiles: ['README.md'] });
  });

  test('the report of another role is not refused for it, as temper puts it back before the Check', () => {
    const { read, worktree } = designedTicket();
    commitFiles(worktree.path, { [DESIGN]: 'mine\n' });
    assert.deepEqual(read({}, 'engineer'), {});
  });

  test('a card outside a project may have a file at that path', () => {
    const { read, worktree } = designedTicket('main');
    commitFiles(worktree.path, { [DESIGN]: 'mine\n' });
    assert.deepEqual(read(), { designFiles: ['README.md'] });
  });
});
