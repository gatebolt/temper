import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import {
  FIXTURE_FACTS,
  addDepth3,
  appendHalfLine,
  breakLineMidFile,
  dropMetaKey,
  installFixture,
  type FixtureName,
} from './helpers/agent-tree-fixtures.ts';
import { tempDir } from './helpers/temp-dir.ts';

const ROOT = join(import.meta.dirname, 'fixtures', 'agent-tree');
const NAMES: FixtureName[] = ['nested', 'older', 'failed', 'running'];

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

const fixtureFiles = filesUnder(ROOT).filter((file) => !file.endsWith('facts.json'));

test('every case has files', () => {
  for (const name of NAMES) {
    const own = fixtureFiles.filter((file) => relative(ROOT, file).startsWith(`${name}/`));
    assert.ok(
      own.some((file) => file.endsWith('.jsonl')),
      `${name} has no logs`,
    );
    assert.ok(
      own.some((file) => file.endsWith('.meta.json')),
      `${name} has no metas`,
    );
  }
});

test('every fixture file parses', () => {
  for (const file of fixtureFiles) {
    const text = readFileSync(file, 'utf8');
    if (file.endsWith('.jsonl')) {
      for (const line of text.split('\n').filter(Boolean)) JSON.parse(line);
    } else {
      JSON.parse(text);
    }
  }
});

test('no fixture holds a private path, name, address or secret', () => {
  const secret = /\bsk-|ghp_|github_pat_|Bearer /;
  const email = /[\w.+-]+@[\w-]+\.[\w.-]+/;
  for (const file of fixtureFiles) {
    const text = readFileSync(file, 'utf8');
    for (const bad of ['/Users/', 'agent-zayaan', '/private/', '/tmp/', '/var/folders']) {
      assert.ok(!text.includes(bad), `${file} holds ${bad}`);
    }
    assert.ok(!secret.test(text), `${file} matches a secret pattern`);
    assert.ok(!email.test(text), `${file} holds an email address`);
    if (!file.endsWith('.jsonl')) continue;
    for (const line of text.split('\n').filter(Boolean)) {
      for (const block of JSON.parse(line).message?.content ?? []) {
        if (block.type === 'tool_use' && typeof block.input?.command === 'string') {
          assert.ok(!block.input.command.includes('toolu_'), `${file} has an id in a command`);
        }
      }
    }
  }
});

test('every meta carries toolUseId, description and spawnDepth', () => {
  const metas = fixtureFiles.filter((file) => file.endsWith('.meta.json'));
  assert.ok(metas.length > 0);
  for (const file of metas) {
    const meta = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(typeof meta.toolUseId, 'string', file);
    assert.equal(typeof meta.description, 'string', file);
    assert.equal(typeof meta.spawnDepth, 'number', file);
  }
});

test('only message lines and task notifications carry text, and it is blanked', () => {
  for (const file of fixtureFiles.filter((f) => f.endsWith('.jsonl'))) {
    for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
      const { message } = JSON.parse(line);
      for (const block of Array.isArray(message?.content) ? message.content : []) {
        if (block.type === 'text') assert.match(block.text, /^…$|^<task-notification>/, file);
      }
    }
  }
});

test('installFixture copies a case under projects/<folder>', () => {
  const configDir = tempDir('temper-fixture-');
  const { sessionFile, dir } = installFixture('nested', { configDir });
  assert.ok(sessionFile.startsWith(join(configDir, 'projects')));
  assert.ok(existsSync(sessionFile));
  assert.ok(readdirSync(join(dir, 'subagents')).some((name) => name.endsWith('.meta.json')));
  const other = installFixture('nested', { configDir, folder: '-home-u-other' });
  assert.ok(other.sessionFile.includes('-home-u-other'));
});

test('FIXTURE_FACTS describes every case, and the nested one holds a depth-2 agent', () => {
  for (const name of NAMES) {
    const facts = FIXTURE_FACTS[name];
    assert.ok(facts.agents.length > 0, name);
    for (const agent of facts.agents) {
      assert.ok(['done', 'running', 'failed'].includes(agent.status), `${name} ${agent.id}`);
      assert.ok(!Number.isNaN(Date.parse(agent.startedAt)), `${name} ${agent.id}`);
      assert.ok(agent.calls > 0, `${name} ${agent.id}`);
    }
  }
  assert.ok(FIXTURE_FACTS.nested.agents.some((agent) => agent.depth === 2));
  assert.ok(FIXTURE_FACTS.nested.agents.some((agent) => agent.requestShape === 'foreground'));
  assert.ok(FIXTURE_FACTS.nested.agents.some((agent) => agent.requestShape === 'background'));
  assert.ok(FIXTURE_FACTS.older.agents.some((agent) => agent.model === null));
  assert.ok(FIXTURE_FACTS.failed.agents.some((agent) => agent.status === 'failed'));
  assert.ok(FIXTURE_FACTS.running.agents.some((agent) => agent.status === 'running' && agent.now));
});

test('mutations change an installed copy', () => {
  const configDir = tempDir('temper-fixture-');
  const { sessionFile, dir } = installFixture('nested', { configDir });
  const before = readFileSync(sessionFile, 'utf8');

  appendHalfLine(sessionFile);
  const after = readFileSync(sessionFile, 'utf8');
  assert.ok(after.startsWith(before));
  assert.ok(!after.endsWith('\n'));
  assert.throws(() => JSON.parse(after.slice(before.length)));

  breakLineMidFile(sessionFile, 1);
  assert.throws(() => JSON.parse(readFileSync(sessionFile, 'utf8').split('\n')[1]));

  const metaFile = join(
    dir,
    'subagents',
    readdirSync(join(dir, 'subagents')).find((n) => n.endsWith('.meta.json'))!,
  );
  dropMetaKey(metaFile, 'toolUseId');
  assert.ok(!('toolUseId' in JSON.parse(readFileSync(metaFile, 'utf8'))));

  const fresh = installFixture('nested', { configDir, folder: '-home-u-deep' });
  const made = addDepth3(fresh.dir);
  const meta = JSON.parse(readFileSync(made.metaFile, 'utf8'));
  assert.equal(meta.spawnDepth, 3);
  assert.equal(typeof meta.parentAgentId, 'string');
  const parentLog = readFileSync(join(fresh.dir, 'subagents', `agent-${meta.parentAgentId}.jsonl`), 'utf8');
  assert.ok(parentLog.includes(meta.toolUseId));
});
