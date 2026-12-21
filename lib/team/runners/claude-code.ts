// The Claude Code runner: `claude -p` with contract 1's role prompt, read through its stream-json output.
import { redact } from '../../events.ts';
import { parseStreamLine } from '../../relay.ts';
import { startSession } from '../../session.ts';
import type { ModelTiers } from '../../watch/settings.ts';
import { clockReset } from '../pause-time.ts';
import type { RunEnd } from '../types.ts';
import type { AgentRunner, Run, RunEvent, RunExit, RunSpec } from '../runner.ts';

const LAST_LINES = 20;
const USAGE_LIMIT = /usage limit|rate limit|\blimit reached\b|\bresets? (?:at )?\d/i;
// A 5xx only with a status or an error beside it: a bare number such as TEMPER-512 is no outage.
const OUTAGE = /overloaded|ECONNRESET|API Error|\bstatus(?: code)?[: ]+5\d\d\b|\b5\d\d\b[^\n]*\b(?:error|status)\b/i;

type Options = { claude: string; pluginDir: string; modelTiers: ModelTiers; now?: () => number };

// Only the user's settings and the generated ones: a project's .claude/settings.json or .mcp.json, which a landed card
// could have changed, would run its hooks and servers. A note goes as a path, never as free text in argv.
function args(o: Options, s: RunSpec) {
  if (s.note && /\s/.test(s.note))
    throw new Error(`the note path ${s.note} has whitespace, which the role's prompt can't carry`);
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

type Event = {
  type?: string;
  is_error?: boolean;
  result?: unknown;
  message?: { content?: { type?: string; text?: unknown }[] };
};

// What a stdout line says: its text for display; whether that text is an error's, which alone can classify an end
// (an assistant writing "add a rate limit" is no limit); and the result event, when it is one.
function readLine(line: string): { words: string[]; error: boolean; result?: Event } {
  let event: Event;
  try {
    event = JSON.parse(line);
  } catch {
    return { words: [line], error: true };
  }
  if (event?.type === 'result') {
    return { words: typeof event.result === 'string' ? [event.result] : [], error: !!event.is_error, result: event };
  }
  if (event?.type !== 'assistant') return { words: [], error: false };
  const words = (event.message?.content ?? []).filter((c) => c?.type === 'text').map((c) => String(c.text));
  return { words, error: false };
}

// An epoch after `|`, as Claude Code prints it, or the words after "resets": a clock time as its next instant, other
// words as they are, for the Flow lead to fall back from.
function resetAt(text: string, now: number): string | undefined {
  const epoch = /\|(\d{10})\b/.exec(text);
  if (epoch) return new Date(Number(epoch[1]) * 1000).toISOString();
  const words = /\bresets?(?: at)? ([^\n]+)/i.exec(text)?.[1].trim();
  return words && (clockReset(words, now) ?? words);
}

// An error result's own words, which can name the limit or the outage.
const failedText = (result?: Event) => (result?.is_error && typeof result.result === 'string' ? [result.result] : []);

export function classifyEnd(end: RunExit, now = Date.now()): RunEnd {
  const result = end.result as Event | undefined;
  if (end.code === 0 && result && !result.is_error) return { kind: 'ok' };
  const text = [...end.errorLines, ...failedText(result)].join('\n');
  if (USAGE_LIMIT.test(text)) {
    const at = resetAt(text, now);
    return at ? { kind: 'usage-limit', resetAt: at } : { kind: 'usage-limit' };
  }
  if (OUTAGE.test(text)) return { kind: 'outage' };
  // Only a result that is no error is ok: an error result, or none, is a session that died.
  return result && !result.is_error ? { kind: 'ok' } : { kind: 'died' };
}

const keepLast = (lines: string[], more: string[]) =>
  lines.splice(0, Infinity, ...[...lines, ...more].slice(-LAST_LINES));

function start(o: Options, spec: RunSpec, onEvent: (e: RunEvent) => void): Run {
  const now = o.now ?? Date.now;
  const secrets = spec.secrets ?? (() => []);
  const lines: string[] = [];
  const errorLines: string[] = [];
  let result: Event | undefined;
  const session = startSession({
    ...commandLine(o, spec),
    cwd: spec.cwd,
    env: spec.env,
    pidFile: spec.pidFile,
    stderrLog: spec.stderrLog,
    secrets,
    ...(spec.killGraceMs ? { killGraceMs: spec.killGraceMs } : {}),
    onLine: (text) => {
      const read = readLine(text);
      const words = read.words.map((w) => redact(w, secrets()));
      keepLast(lines, words);
      if (read.error) keepLast(errorLines, words);
      result = read.result ?? result;
      const parsed = parseStreamLine(text, spec.ticket);
      if (parsed.activity) onEvent({ kind: 'activity', at: now() });
      for (const line of parsed.lines) onEvent({ kind: 'line', text: line });
      if (parsed.usage) onEvent({ kind: 'usage', usage: parsed.usage });
      if (parsed.versions) onEvent({ kind: 'versions', versions: parsed.versions });
    },
  });
  let ended: RunExit | null = null;
  // The end is said only once whatever the session left running in its group is gone too. The stderr line is
  // already redacted in its log.
  const reaped = session.exited.then(async (exit) => {
    await session.reap();
    const stderr = session.lastStderrLine();
    const more = stderr ? [stderr] : [];
    ended = {
      ...exit,
      lastLines: [...lines, ...more],
      errorLines: [...errorLines, ...more],
      ...(result ? { result } : {}),
    };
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
    model: (tier) => o.modelTiers[tier],
    start: (spec, onEvent) => start(o, spec, onEvent),
    classifyEnd: (end) => classifyEnd(end, (o.now ?? Date.now)()),
  };
}
