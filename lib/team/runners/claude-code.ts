// The Claude Code runner: `claude -p` with contract 1's role prompt, read through its stream-json output.
import { parseStreamLine } from '../../relay.ts';
import { startSession } from '../../session.ts';
import type { ModelTiers } from '../../watch/settings.ts';
import type { RunEnd } from '../types.ts';
import type { AgentRunner, Run, RunEvent, RunExit, RunSpec } from '../runner.ts';

const LAST_LINES = 20;
const USAGE_LIMIT = /usage limit|rate limit|resets? at/i;
const OUTAGE = /overloaded|5\d\d|ECONNRESET|API Error/;

type Options = { claude: string; pluginDir: string; modelTiers: ModelTiers; now?: () => number; killGraceMs?: number };

// Only the user's settings and the generated ones: a project's .claude/settings.json or .mcp.json, which a landed card
// could have changed, would run its hooks and servers. A note goes as a path, never as free text in argv.
function args(o: Options, s: RunSpec) {
  const prompt = `/temper:role-${s.role} ${s.ticket} task=${s.task} round=${s.round} session=${s.sessionId} base=${s.base}`;
  return [
    '-p',
    s.note ? `${prompt} note=${s.note}` : prompt,
    '--model',
    o.modelTiers[s.tier],
    '--session-id',
    s.sessionId,
    ...(s.settings ? ['--settings', s.settings] : []),
    '--setting-sources',
    'user',
    '--strict-mcp-config',
    '--permission-mode',
    'bypassPermissions',
    '--output-format',
    'stream-json',
    '--verbose',
    '--plugin-dir',
    o.pluginDir,
  ];
}

const commandLine = (o: Options, spec: RunSpec) => ({ command: o.claude, args: args(o, spec) });

// The words a line carries: an assistant's text, a result's text, or the line itself when it is not JSON.
function wordsOf(line: string): string[] {
  let event: { type?: string; result?: unknown; message?: { content?: { type?: string; text?: unknown }[] } };
  try {
    event = JSON.parse(line);
  } catch {
    return [line];
  }
  if (event?.type === 'result' && typeof event.result === 'string') return [event.result];
  if (event?.type !== 'assistant') return [];
  return (event.message?.content ?? []).filter((c) => c?.type === 'text').map((c) => String(c.text));
}

function resultOf(line: string): unknown {
  try {
    const event = JSON.parse(line);
    return event?.type === 'result' ? event : undefined;
  } catch {
    return undefined;
  }
}

// An epoch after `|`, as Claude Code prints it, or the words after "resets".
function resetAt(text: string): string | undefined {
  const epoch = /\|(\d{10})\b/.exec(text);
  if (epoch) return new Date(Number(epoch[1]) * 1000).toISOString();
  return /\bresets?(?: at)? ([^\n]+)/i.exec(text)?.[1].trim();
}

export function classifyEnd(end: RunExit): RunEnd {
  const result = end.result as { is_error?: boolean } | undefined;
  if (end.code === 0 && result && !result.is_error) return { kind: 'ok' };
  const text = end.lastLines.join('\n');
  if (USAGE_LIMIT.test(text)) {
    const at = resetAt(text);
    return at ? { kind: 'usage-limit', resetAt: at } : { kind: 'usage-limit' };
  }
  if (OUTAGE.test(text)) return { kind: 'outage' };
  if ((end.code !== 0 || end.signal) && !result) return { kind: 'died' };
  return { kind: 'ok' };
}

function start(o: Options, spec: RunSpec, onEvent: (e: RunEvent) => void): Run {
  const now = o.now ?? Date.now;
  const lines: string[] = [];
  let result: unknown;
  const session = startSession({
    ...commandLine(o, spec),
    cwd: spec.cwd,
    env: spec.env,
    pidFile: spec.pidFile,
    stderrLog: spec.stderrLog,
    ...(o.killGraceMs ? { killGraceMs: o.killGraceMs } : {}),
    onLine: (text) => {
      lines.push(...wordsOf(text));
      lines.splice(0, Math.max(0, lines.length - LAST_LINES));
      result = resultOf(text) ?? result;
      const parsed = parseStreamLine(text, spec.ticket);
      if (parsed.activity) onEvent({ kind: 'activity', at: now() });
      for (const line of parsed.lines) onEvent({ kind: 'line', text: line });
      if (parsed.usage) onEvent({ kind: 'usage', usage: parsed.usage });
    },
  });
  let ended: RunExit | null = null;
  // The end is said only once whatever the session left running in its group is gone too.
  const reaped = session.exited.then(async (exit) => {
    await session.reap();
    const stderr = session.lastStderrLine();
    ended = { ...exit, lastLines: stderr ? [...lines, stderr] : [...lines], ...(result ? { result } : {}) };
  });
  return {
    ended: () => ended,
    async stop() {
      await session.stop();
      await reaped;
    },
  };
}

export function claudeCodeRunner(o: Options): AgentRunner {
  return {
    command: (spec) => commandLine(o, spec),
    start: (spec, onEvent) => start(o, spec, onEvent),
    classifyEnd,
  };
}
