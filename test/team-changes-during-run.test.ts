import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { before, test } from 'node:test';
import { changesDuringRun } from '../lib/team/changes-during-run.ts';
import type { ChangesDuringRun } from '../lib/team/core/check-proof.ts';
import { readSnapshots, saveSnapshot, type Snapshot } from '../lib/team/worktree-snapshots.ts';
// @ts-expect-error plain JavaScript
import { makeRepo } from './helpers/git-fixture.mjs';
// @ts-expect-error plain JavaScript
import { sealProcessEnv } from './helpers/hermetic.mjs';
import { tempDir } from './helpers/temp-dir.ts';

const RUN = { toolUseId: 'run', endedAt: 200 };
const RUN_STARTED_AT = 100;
const SAME = {};
const CHANGED = { 'lib/a.ts': 'changed\n' };
const PROBLEM = 'problem';
const COMMITTED = { 'lib/a.ts': 'a\n', 'lib/b.ts': 'b\n' };

type Files = Record<string, string>;
type Later = { at: number; files: Files | typeof PROBLEM };

let worktree: string;
before(() => {
  sealProcessEnv();
  worktree = makeRepo(join(tempDir('temper-changes-'), 'repo'), { files: COMMITTED });
});

function treeWith(files: Files): string {
  const file = join(tempDir('temper-snapshots-'), 'snapshots.jsonl');
  for (const [name, content] of Object.entries({ ...COMMITTED, ...files })) {
    mkdirSync(dirname(join(worktree, name)), { recursive: true });
    writeFileSync(join(worktree, name), content);
  }
  saveSnapshot({ worktree, file, toolUseId: 'saved', folder: worktree });
  for (const name of Object.keys(files)) if (!(name in COMMITTED)) rmSync(join(worktree, name));
  const saved = readSnapshots(file).get('saved');
  assert.ok(saved && 'tree' in saved, JSON.stringify(saved));
  return saved.tree;
}

function snapshotAt({ at, files }: Later): Snapshot {
  return files === PROBLEM
    ? { folder: worktree, at, problem: 'fatal: git broke' }
    : { folder: worktree, at, tree: treeWith(files) };
}

function changesWith(others: readonly Later[], own: Later['files'] = SAME): ChangesDuringRun {
  const snapshots = new Map([[RUN.toolUseId, snapshotAt({ at: RUN_STARTED_AT, files: own })]]);
  others.forEach((other, index) => snapshots.set(`other-${index}`, snapshotAt(other)));
  return changesDuringRun(worktree, RUN, snapshots);
}

const NOTHING_CHANGED = { changed: [] };
const CASES: [string, Later[], ChangesDuringRun][] = [
  [
    'nothing changed',
    [
      { at: 150, files: SAME },
      { at: 250, files: SAME },
    ],
    NOTHING_CHANGED,
  ],
  [
    'a file was changed and put back during the run',
    [
      { at: 150, files: CHANGED },
      { at: 250, files: SAME },
    ],
    { changed: ['lib/a.ts'] },
  ],
  ['an edit began before the end', [{ at: 250, files: CHANGED }], { changed: ['lib/a.ts'] }],
  [
    'an edit began after the end',
    [
      { at: 250, files: SAME },
      { at: 260, files: CHANGED },
    ],
    NOTHING_CHANGED,
  ],
  [
    'only .scratch/ changed',
    [
      { at: 150, files: { '.scratch/note.md': 'a note\n' } },
      { at: 250, files: SAME },
    ],
    NOTHING_CHANGED,
  ],
  ['no snapshot follows the end', [{ at: 150, files: SAME }], 'unknown'],
  [
    'a snapshot during the run failed',
    [
      { at: 150, files: PROBLEM },
      { at: 250, files: SAME },
    ],
    'unknown',
  ],
  [
    'the first snapshot after the end failed',
    [
      { at: 250, files: PROBLEM },
      { at: 260, files: SAME },
    ],
    'unknown',
  ],
  [
    'a file changed back before the run',
    [
      { at: 50, files: CHANGED },
      { at: 250, files: SAME },
    ],
    NOTHING_CHANGED,
  ],
  [
    'the snapshots are not saved in the order of their times',
    [
      { at: 260, files: CHANGED },
      { at: 250, files: SAME },
    ],
    NOTHING_CHANGED,
  ],
  [
    'several files changed, one of them twice',
    [
      { at: 150, files: { 'lib/b.ts': 'changed\n' } },
      { at: 160, files: { 'lib/b.ts': 'again\n', 'lib/a.ts': 'changed\n' } },
      { at: 250, files: SAME },
    ],
    { changed: ['lib/a.ts', 'lib/b.ts'] },
  ],
];
for (const [what, others, expected] of CASES) {
  test(`${what}: ${JSON.stringify(expected)}`, () => {
    assert.deepEqual(changesWith(others), expected);
  });
}

test("the run's own snapshot failed: unknown", () => {
  assert.equal(changesWith([{ at: 250, files: SAME }], PROBLEM), 'unknown');
});

test('nothing was saved for the run: unknown', () => {
  assert.equal(changesDuringRun(worktree, RUN, new Map()), 'unknown');
});
