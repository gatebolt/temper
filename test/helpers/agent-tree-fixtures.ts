import { appendFileSync, cpSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type FixtureName = 'nested' | 'older' | 'failed' | 'running';

export type FactsNow = { call: string; since: string };
export type AgentFacts = {
  id: string;
  name: string;
  depth: number;
  parentId: string; // 'session' for a depth-1 agent, else the parent agent's file id
  requestShape: 'foreground' | 'background' | null;
  status: 'done' | 'running' | 'failed';
  stoppedByUser: boolean;
  forked: boolean; // its log replays lines from its parent's log
  model: string | null; // meta.model
  calls: number; // distinct tool_use ids in its own log
  startedAt: string; // ISO: the parent's Agent call
  openedAt: string | null; // ISO: the first stamped line of its own log (never its start)
  now: FactsNow | null; // its last tool_use with no tool_result in its own log
};
export type CaseFacts = {
  session: string;
  root: { calls: number; model: string | null; startedAt: string; now: FactsNow | null };
  agents: AgentFacts[]; // ordered by startedAt
};

const ROOT = join(import.meta.dirname, '..', 'fixtures', 'agent-tree');

// Computed from the real files by .scratch/agent-tree/trim-fixtures.mjs, which wrote this JSON beside the fixtures.
export const FIXTURE_FACTS = JSON.parse(readFileSync(join(ROOT, 'facts.json'), 'utf8')) as Record<
  FixtureName,
  CaseFacts
>;

// Copies a case into <configDir>/projects/<folder>/. `folder` is the encoded project folder name.
export function installFixture(
  name: FixtureName,
  { configDir, folder = `-home-u-repo-${name}` }: { configDir: string; folder?: string },
): { sessionFile: string; dir: string } {
  const target = join(configDir, 'projects', folder);
  mkdirSync(target, { recursive: true });
  cpSync(join(ROOT, name), target, { recursive: true });
  const session = FIXTURE_FACTS[name].session;
  return { sessionFile: join(target, `${session}.jsonl`), dir: join(target, session) };
}

// Appends a JSON line cut in half, with no newline: a log still being written.
export function appendHalfLine(file: string): void {
  const line = JSON.stringify({
    type: 'assistant',
    timestamp: '2026-12-16T12:09:00.000Z',
    message: { role: 'assistant' },
  });
  appendFileSync(file, line.slice(0, Math.floor(line.length / 2)));
}

// Cuts the line at `lineIndex` (0-based) in half, so the file holds a line that isn't JSON before its last one.
export function breakLineMidFile(file: string, lineIndex: number): void {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines[lineIndex] = lines[lineIndex].slice(0, Math.floor(lines[lineIndex].length / 2));
  writeFileSync(file, lines.join('\n'));
}

export function touchAll(sessionFile: string, dir: string, at: number): void {
  const date = new Date(at);
  utimesSync(sessionFile, date, date);
  const sub = join(dir, 'subagents');
  for (const name of readdirSync(sub)) utimesSync(join(sub, name), date, date);
}

export function dropMetaKey(metaFile: string, key: string): void {
  const meta = JSON.parse(readFileSync(metaFile, 'utf8'));
  delete meta[key];
  writeFileSync(metaFile, `${JSON.stringify(meta)}\n`);
}

// Adds a made-up foreground agent started by a depth-2 agent: an Agent call and its result in that agent's log,
// and a meta with spawnDepth 3 and parentAgentId. `dir` is the session dir that holds subagents/.
export function addDepth3(dir: string): {
  agentId: string;
  parentId: string;
  name: string;
  startedAt: string;
  metaFile: string;
  logFile: string;
} {
  const subagents = join(dir, 'subagents');
  const parentMeta = readdirSync(subagents)
    .filter((file) => file.endsWith('.meta.json'))
    .find((file) => JSON.parse(readFileSync(join(subagents, file), 'utf8')).spawnDepth === 2);
  if (!parentMeta) throw new Error(`${dir} has no depth-2 agent`);
  const parentId = parentMeta.slice('agent-'.length, -'.meta.json'.length);
  const parentLog = join(subagents, `agent-${parentId}.jsonl`);
  const stamps = readFileSync(parentLog, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line).timestamp as string | undefined)
    .filter((stamp): stamp is string => Boolean(stamp));
  const last = Date.parse(stamps[stamps.length - 1]);
  const at = (offset: number) => new Date(last + offset).toISOString();

  const agentId = 'a3333333333333333';
  const toolUseId = 'toolu_01DEPTH3DEPTH3DEPTH3DEPTH';
  const name = 'Made-up depth 3';
  const line = (fields: object) => `${JSON.stringify({ isSidechain: true, agentId: parentId, ...fields })}\n`;
  appendFileSync(
    parentLog,
    line({
      type: 'assistant',
      timestamp: at(1000),
      uuid: 'dddd0000-0000-4000-8000-000000000001',
      message: {
        id: 'msg_depth3',
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: toolUseId,
            name: 'Agent',
            input: { description: name, subagent_type: 'general-purpose' },
          },
        ],
      },
    }) +
      line({
        type: 'user',
        timestamp: at(9000),
        uuid: 'dddd0000-0000-4000-8000-000000000002',
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: '…' }] },
      }),
  );

  const logFile = join(subagents, `agent-${agentId}.jsonl`);
  writeFileSync(
    logFile,
    `${JSON.stringify({ type: 'user', timestamp: at(1007), isSidechain: true, agentId, uuid: 'dddd0000-0000-4000-8000-000000000003', message: { role: 'user', content: '…' } })}\n` +
      `${JSON.stringify({ type: 'assistant', timestamp: at(8000), isSidechain: true, agentId, uuid: 'dddd0000-0000-4000-8000-000000000004', message: { id: 'msg_depth3_end', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: '…' }] } })}\n`,
  );
  const metaFile = join(subagents, `agent-${agentId}.meta.json`);
  writeFileSync(
    metaFile,
    `${JSON.stringify({
      agentType: 'general-purpose',
      description: name,
      toolUseId,
      parentAgentId: parentId,
      spawnDepth: 3,
      requestShape: 'foreground',
      model: 'claude-opus-5-5',
      finished: true,
    })}\n`,
  );
  return { agentId, parentId, name, startedAt: at(1000), metaFile, logFile };
}
