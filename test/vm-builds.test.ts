import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  cardBuilds,
  encodeFolder,
  isCardRunning,
  isLocalRunning,
  localBuilds,
  recentBuilds,
  type Build,
} from '../lib/vm/builds.ts';
import { statePaths } from '../lib/paths.ts';
import { FIXTURE_FACTS, installFixture, type FixtureName } from './helpers/agent-tree-fixtures.ts';
import { tempDir } from './helpers/temp-dir.ts';

const MIN = 60_000;
const NOW = Date.parse('2026-12-19T12:00:00.000Z');

function setup() {
  const home = tempDir('temper-builds-');
  const configDir = join(home, '.claude');
  return { home, configDir, env: { CLAUDE_CONFIG_DIR: configDir } as NodeJS.ProcessEnv, state: statePaths(home) };
}

// Sets the mtime of a session log and every file under its session dir.
function touchAll(sessionFile: string, dir: string, at: number) {
  const date = new Date(at);
  utimesSync(sessionFile, date, date);
  const sub = join(dir, 'subagents');
  for (const name of readdirSync(sub)) utimesSync(join(sub, name), date, date);
}

function writeCard(state: ReturnType<typeof statePaths>, ticket: string, sessions: string[]) {
  mkdirSync(state.cards, { recursive: true });
  writeFileSync(join(state.cards, `${ticket}.json`), JSON.stringify({ sessions }));
}

const sessionId = (name: FixtureName) => FIXTURE_FACTS[name].session;

test('card builds come from card state, running from status and sessions.jsonl', () => {
  const { home, configDir, env, state } = setup();
  installFixture('older', { configDir });
  installFixture('running', { configDir });
  writeCard(state, 'TEMPER-1', [sessionId('older'), sessionId('running')]);
  writeCard(state, 'TEMPER-2', ['nope']);
  writeFileSync(join(state.cards, 'TEMPER-3.json'), 'not json');
  mkdirSync(state.state, { recursive: true });
  writeFileSync(state.status, JSON.stringify({ current: { ticket: 'TEMPER-1', phase: 'build', startedAt: 'x' } }));

  const builds = cardBuilds({ home, env });
  assert.deepEqual(builds.map((b) => [b.label, b.ticket, b.running]).sort(), [
    ['TEMPER-1', 'TEMPER-1', false],
    ['TEMPER-1', 'TEMPER-1', true],
  ]);
  const last = builds.find((b) => b.running)!;
  assert.ok(last.sessionFile.endsWith(`${sessionId('running')}.jsonl`));
  assert.ok(Number.isFinite(last.startedAt));

  // Once sessions.jsonl has a line for the id, it is no longer running.
  appendFileSync(
    state.sessions,
    `${JSON.stringify({ at: '2026-12-19T11:00:00.000Z', ticket: 'TEMPER-1', session: sessionId('running'), outcome: 'done', minutes: 3 })}\n`,
  );
  assert.ok(cardBuilds({ home, env }).every((b) => !b.running));
});

test('finished card read from the kept transcript', () => {
  const { home, env, state } = setup();
  const id = sessionId('nested');
  const kept = join(state.state, 'transcripts', 'TEMPER-4');
  mkdirSync(join(kept, id), { recursive: true });
  writeFileSync(
    join(kept, `${id}.jsonl`),
    JSON.stringify({ type: 'user', timestamp: '2026-12-16T10:00:00.000Z' }) + '\n',
  );
  writeCard(state, 'TEMPER-4', [id]);

  const builds = cardBuilds({ home, env });
  assert.equal(builds.length, 1);
  assert.equal(builds[0].sessionFile, join(kept, `${id}.jsonl`));
  assert.equal(builds[0].running, false);
  assert.equal(builds[0].startedAt, Date.parse('2026-12-16T10:00:00.000Z'));
});

test('a card session with no file anywhere is left out', () => {
  const { home, env, state } = setup();
  writeCard(state, 'TEMPER-5', ['gone']);
  assert.deepEqual(cardBuilds({ home, env }), []);
});

test('local builds are this repo and its worktrees only', () => {
  const { home, configDir, env } = setup();
  const repoTop = '/Users/x/Developer/temper';
  const enc = encodeFolder(repoTop);
  assert.equal(
    encodeFolder('/Users/x/Developer/temper/.claude/worktrees/agent-tree'),
    '-Users-x-Developer-temper--claude-worktrees-agent-tree',
  );
  installFixture('nested', { configDir, folder: enc });
  installFixture('older', { configDir, folder: `${enc}--claude-worktrees-agent-tree` });
  installFixture('failed', { configDir, folder: `${enc}-other` });
  installFixture('running', { configDir, folder: '-Users-x-Developer-else' });

  const builds = localBuilds({ home, env, repoTop, now: NOW });
  assert.deepEqual(
    builds.map((b) => b.sessionFile.split('/').pop()).sort(),
    [`${sessionId('nested')}.jsonl`, `${sessionId('older')}.jsonl`].sort(),
  );
  assert.ok(builds.every((b) => b.ticket === null && typeof b.label === 'string'));
});

test('local build label is the last gitBranch, else ?', () => {
  const { home, configDir, env } = setup();
  const repoTop = '/r';
  const { sessionFile } = installFixture('nested', { configDir, folder: encodeFolder(repoTop) });
  writeFileSync(
    sessionFile,
    [{ gitBranch: 'a', timestamp: '2026-12-16T10:00:00.000Z' }, { gitBranch: 'b' }, { type: 'user' }]
      .map((l) => JSON.stringify(l))
      .join('\n') + '\n',
  );
  const [build] = localBuilds({ home, env, repoTop, now: NOW });
  assert.equal(build.label, 'b');
  assert.equal(build.startedAt, Date.parse('2026-12-16T10:00:00.000Z'));
  writeFileSync(sessionFile, `${JSON.stringify({ type: 'user' })}\n`);
  assert.equal(localBuilds({ home, env, repoTop, now: NOW })[0].label, '?');
});

test('local build running by recent write', () => {
  const { home, configDir, env } = setup();
  const repoTop = '/r';
  const { sessionFile, dir } = installFixture('nested', { configDir, folder: encodeFolder(repoTop) });
  touchAll(sessionFile, dir, NOW - 14 * MIN);
  assert.equal(localBuilds({ home, env, repoTop, now: NOW })[0].running, true);
  touchAll(sessionFile, dir, NOW - 16 * MIN);
  assert.equal(localBuilds({ home, env, repoTop, now: NOW })[0].running, false);
  // A subagent file written recently counts too.
  const sub = join(dir, 'subagents');
  const file = readdirSync(sub).find((n) => n.endsWith('.jsonl'))!;
  const recent = new Date(NOW - 5 * MIN);
  utimesSync(join(sub, file), recent, recent);
  assert.equal(localBuilds({ home, env, repoTop, now: NOW })[0].running, true);
});

test('local build running by an open tool call within a day', () => {
  const { home, configDir, env } = setup();
  const repoTop = '/r';
  const { sessionFile, dir } = installFixture('running', { configDir, folder: encodeFolder(repoTop) });
  touchAll(sessionFile, dir, NOW - 2 * 60 * MIN);
  assert.equal(localBuilds({ home, env, repoTop, now: NOW })[0].running, true);
  touchAll(sessionFile, dir, NOW - 25 * 60 * MIN);
  assert.equal(localBuilds({ home, env, repoTop, now: NOW })[0].running, false);
});

test('recent builds are the 20 newest first', () => {
  const builds: Build[] = Array.from({ length: 25 }, (_, i) => ({
    label: `b${i}`,
    ticket: null,
    sessionFile: `/f${i}`,
    startedAt: i * 1000,
    running: false,
  }));
  const recent = recentBuilds(builds);
  assert.equal(recent.length, 20);
  assert.equal(recent[0].label, 'b24');
  assert.equal(recent[19].label, 'b5');
});

test('isLocalRunning matches the listing for one session', () => {
  const { home, configDir, env } = setup();
  const repoTop = '/r';
  const nested = installFixture('nested', { configDir, folder: encodeFolder(repoTop) });
  const open = installFixture('running', { configDir, folder: encodeFolder(repoTop) });
  const check = () =>
    localBuilds({ home, env, repoTop, now: NOW }).every(
      (b) => isLocalRunning({ sessionFile: b.sessionFile, now: NOW }) === b.running,
    );
  touchAll(nested.sessionFile, nested.dir, NOW - 14 * MIN);
  touchAll(open.sessionFile, open.dir, NOW - 2 * 60 * MIN);
  assert.equal(isLocalRunning({ sessionFile: nested.sessionFile, now: NOW }), true);
  assert.equal(isLocalRunning({ sessionFile: open.sessionFile, now: NOW }), true);
  assert.ok(check());
  touchAll(nested.sessionFile, nested.dir, NOW - 16 * MIN);
  touchAll(open.sessionFile, open.dir, NOW - 25 * 60 * MIN);
  assert.equal(isLocalRunning({ sessionFile: nested.sessionFile, now: NOW }), false);
  assert.equal(isLocalRunning({ sessionFile: open.sessionFile, now: NOW }), false);
  assert.ok(check());
});

test('isCardRunning turns false once sessions.jsonl has the session line', () => {
  const { home, state } = setup();
  writeCard(state, 'TEMPER-1', ['s1', 's2']);
  mkdirSync(state.state, { recursive: true });
  writeFileSync(state.status, JSON.stringify({ current: { ticket: 'TEMPER-1', phase: 'build', startedAt: 'x' } }));
  assert.equal(isCardRunning({ home, ticket: 'TEMPER-1', session: 's2' }), true);
  assert.equal(isCardRunning({ home, ticket: 'TEMPER-1', session: 's1' }), false);
  assert.equal(isCardRunning({ home, ticket: 'TEMPER-9', session: 's2' }), false);
  appendFileSync(
    state.sessions,
    `${JSON.stringify({ at: '2026-12-19T11:00:00.000Z', ticket: 'TEMPER-1', session: 's2', outcome: 'done', minutes: 3 })}\n`,
  );
  assert.equal(isCardRunning({ home, ticket: 'TEMPER-1', session: 's2' }), false);
});
