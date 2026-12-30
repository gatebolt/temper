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

function ticketOn(base, { onProject = {}, names = NAMES } = {}) {
  const { ctx, host, clone, pushFiles } = cardRepo();
  pushFiles({ 'project.txt': 'of the project\n', ...onProject }, PROJECT);
  const update = () => {
    host.fetch();
    host.fetchInto(clone);
  };
  update();
  const on = onBase(ctx, base);
  const worktree = makeWorktree(on, names);
  const pushToProject = (files) => {
    pushFiles(files, PROJECT);
    update();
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

describe("the Architect of a ticket and the project's design", () => {
  const PUT_BACK = {
    refused: `${DESIGN}: it changed, but a ticket leaves the project's design as it is: put it back, and commit that`,
  };

  function designedTicket(base = PROJECT) {
    const t = ticketOn(base, withDesign);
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
      const { read, worktree } = designedTicket();
      change(worktree.path);
      assert.deepEqual(read(), PUT_BACK);
      assert.deepEqual(read({ answer: 'Yes.' }), PUT_BACK, 'an answer alone too');
    });
  }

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
