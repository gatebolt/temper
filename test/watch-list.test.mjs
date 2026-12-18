import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWatchList, resolveWatchList, watchListText } from '../lib/watch-list.ts';

const seen = [
  { id: 'w1', name: 'GateBolt', projects: [
    { id: 'p1', name: 'temper', slug: 'TEMPER', workspaceId: 'w1', github: 'o/temper' },
    { id: 'p2', name: 'rowember', slug: 'row', workspaceId: 'w1', github: 'o/rowember' },
    { id: 'p3', name: 'notes', slug: 'NOTE', workspaceId: 'w1', github: null },
  ] },
  { id: 'w2', name: 'temper-rig', projects: [
    { id: 'p4', name: 'rig', slug: 'rig', workspaceId: 'w2', github: 'o/rig' },
    { id: 'p5', name: 'empty', slug: 'EMP', workspaceId: 'w2', github: null },
  ] },
];
const ids = (r) => r.boards.map((b) => b.id);

test('null list resolves to every linked board', () => {
  const r = resolveWatchList(null, seen);
  assert.deepEqual(ids(r), ['p1', 'p2', 'p4']);
  assert.deepEqual(r.problems, []);
});

test('entries are unioned and deduplicated', () => {
  const r = resolveWatchList(['GateBolt/*', '*/TEMPER', 'temper-rig/rig'], seen);
  assert.deepEqual(ids(r), ['p1', 'p2', 'p4']);
  assert.deepEqual(r.problems, []);
});

test('star on either side', () => {
  assert.deepEqual(ids(resolveWatchList(['GateBolt/*'], seen)), ['p1', 'p2']);
  assert.deepEqual(ids(resolveWatchList(['*/rig'], seen)), ['p4']);
  assert.deepEqual(ids(resolveWatchList(['*/*'], seen)), ['p1', 'p2', 'p4']);
});

test('matching is case-sensitive', () => {
  const a = resolveWatchList(['GateBolt/ROW'], seen);
  assert.deepEqual(a.boards, []);
  assert.deepEqual(a.problems, ['GateBolt/ROW: no board ROW in GateBolt (did you mean row?)']);
  const b = resolveWatchList(['gatebolt/*'], seen);
  assert.deepEqual(b.problems, ["gatebolt/*: the bot hasn't joined a workspace named gatebolt"]);
});

test('a star workspace says when the board exists but is not linked', () => {
  assert.deepEqual(resolveWatchList(['*/NOTE', '*/ROW'], seen).problems, [
    "*/NOTE: board NOTE isn't linked (no GitHub: line)",
    '*/ROW: no board ROW in any workspace the bot has joined (did you mean row?)',
  ]);
});

test('a board unlinked in one same-named workspace and missing in another is unlinked', () => {
  const twins = [
    { id: 'a', name: 'Twin', projects: [{ id: 'a1', name: 'n', slug: 'NOTE', workspaceId: 'a', github: null }] },
    { id: 'b', name: 'Twin', projects: [{ id: 'b1', name: 'o', slug: 'OTHER', workspaceId: 'b', github: 'o/o' }] },
  ];
  assert.deepEqual(resolveWatchList(['Twin/NOTE'], twins).problems, [
    "Twin/NOTE: board NOTE in Twin isn't linked (no GitHub: line)",
  ]);
});

test('each kind of bad entry has its own reason', () => {
  const r = resolveWatchList(['GateBolt/TEMPR', 'Nowhere/X', 'GateBolt/NOTE', '*/NOPE'], seen);
  assert.deepEqual(r.problems, [
    'GateBolt/TEMPR: no board TEMPR in GateBolt',
    "Nowhere/X: the bot hasn't joined a workspace named Nowhere",
    "GateBolt/NOTE: board NOTE in GateBolt isn't linked (no GitHub: line)",
    '*/NOPE: no board NOPE in any workspace the bot has joined',
  ]);
  const bare = seen.map((w) => ({ ...w, projects: w.projects.filter((p) => p.id !== 'p4') }));
  assert.deepEqual(resolveWatchList(['temper-rig/*'], bare).problems, ['temper-rig/*: no linked board in temper-rig']);
  assert.deepEqual(resolveWatchList(['*/*'], [{ id: 'w', name: 'W', projects: [] }]).problems,
    ['*/*: no linked board in any workspace the bot has joined']);
});

test('two workspaces with one name both match', () => {
  const twin = [...seen, { id: 'w3', name: 'GateBolt', projects: [
    { id: 'p6', name: 'gat', slug: 'GAT', workspaceId: 'w3', github: 'o/gat' }] }];
  assert.deepEqual(ids(resolveWatchList(['GateBolt/*'], twin)), ['p1', 'p2', 'p6']);
  const r = resolveWatchList(['GateBolt/GAT'], twin);
  assert.deepEqual(ids(r), ['p6']);
  assert.deepEqual(r.problems, []);
});

test('parseWatchList accepts good lists and refuses the rest', () => {
  assert.equal(parseWatchList(undefined), null);
  assert.deepEqual(parseWatchList(['GateBolt/*']), ['GateBolt/*']);
  assert.throws(() => parseWatchList([]), /watch must list at least one entry/);
  assert.throws(() => parseWatchList('*/*'), /watch must be a list/);
  assert.throws(() => parseWatchList({}), /watch must be a list/);
  assert.throws(() => parseWatchList([3]), /watch entries must be strings/);
  for (const bad of ['GateBolt', 'a/b/c', '/x', 'x/']) {
    assert.throws(() => parseWatchList([bad]), /watch entry ".*" must be <workspace>\/<board>/, bad);
  }
  assert.throws(() => parseWatchList(['Gate*/x']), /\* must be a whole side/);
  assert.throws(() => parseWatchList([]), /^Error: ~\/\.config\/temper\/watch\.json: watch/);
});

test('watchListText', () => {
  assert.equal(watchListText(null), 'all boards');
  assert.equal(watchListText(['GateBolt/*', 'temper-rig/rig']), 'GateBolt/*, temper-rig/rig');
});
