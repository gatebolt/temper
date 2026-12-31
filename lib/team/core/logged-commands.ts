import { backgroundEnds, type BackgroundEnd } from './background-ends.ts';

export type LoggedExit = 'passed' | 'failed' | 'timed-out' | 'background' | 'no-result';
export type LoggedCommand = {
  toolUseId: string;
  command: string;
  exit: LoggedExit;
  startedAt: number | null;
  backgroundEndedAt: number | null;
  wasRefused: boolean; // by a hook, before it started
};
export type SessionLog = { commands: LoggedCommand[]; skills: string[] };
export class NothingLogged extends Error {}

type Block = {
  type?: unknown;
  id?: unknown;
  name?: unknown;
  input?: unknown;
  tool_use_id?: unknown;
  is_error?: unknown;
  content?: unknown;
};
type Line = { type?: unknown; message?: { content?: unknown }; toolUseResult?: unknown; timestamp?: unknown };
type Call = { startedAt: number | null; name: unknown; input: Record<string, unknown> };
type Result = { isError: boolean; content: unknown; details: Record<string, unknown> | null };
type Calls = { uses: Map<string, Call>; results: Map<string, Result> };

const HOOK_REFUSAL = 'PreToolUse:Bash hook error:';
const EXIT_CODE = /^Exit code (\d+)/;
// 128 + SIGKILL and 128 + SIGTERM: a command killed part way, as a timeout kills it, neither passed nor failed.
const KILLED_CODES = new Set(['137', '143']);
// What GNU timeout exits with when the time ran out. It can show a hang, and never that something passed.
const TIMED_OUT_CODE = 124;

export function endedWithCode({ exit }: Pick<LoggedCommand, 'exit'>): boolean {
  return exit === 'passed' || exit === 'failed' || exit === 'timed-out';
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsed(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

// A dropped line could be a command or its result, so only a last line that is still being written is left out.
function linesOf(text: string, log: string): Line[] {
  const lines = text.split('\n');
  return lines.flatMap((line, index) => {
    if (line === '') return [];
    const value = parsed(line);
    if (isObject(value)) return [value];
    if (index === lines.length - 1) return [];
    throw new Error(`${log} has a line that is not a JSON object`);
  });
}

function timeOf({ timestamp }: Line): number | null {
  const time = Date.parse(String(timestamp));
  return Number.isNaN(time) ? null : time;
}

function addBlock({ uses, results }: Calls, block: Block, line: Line): void {
  const { type, id, tool_use_id: answered } = block;
  const { toolUseResult: details } = line;
  if (type === 'tool_use' && typeof id === 'string' && !uses.has(id)) {
    uses.set(id, { startedAt: timeOf(line), name: block.name, input: isObject(block.input) ? block.input : {} });
  } else if (type === 'tool_result' && typeof answered === 'string' && !results.has(answered)) {
    results.set(answered, {
      isError: block.is_error === true,
      content: block.content,
      details: isObject(details) ? details : null,
    });
  }
}

// Only these two hold what happened: other lines, such as copies of requests, repeat it.
function callsIn(lines: Line[]): Calls {
  const calls: Calls = { uses: new Map(), results: new Map() };
  for (const line of lines) {
    const { type, message } = line;
    if ((type !== 'assistant' && type !== 'user') || !Array.isArray(message?.content)) continue;
    for (const block of message.content.filter(isObject)) addBlock(calls, block, line);
  }
  return calls;
}

function exitOfError(content: unknown): LoggedExit {
  const code = typeof content === 'string' ? EXIT_CODE.exec(content)?.[1] : undefined;
  if (code === undefined || KILLED_CODES.has(code)) return 'no-result';
  return Number(code) === TIMED_OUT_CODE ? 'timed-out' : 'failed';
}

// A shell reports 128 plus the signal's number for a command that a signal stopped.
function exitOfEnd({ exitCode }: BackgroundEnd): LoggedExit {
  if (exitCode === null || exitCode > 128) return 'no-result';
  if (exitCode === TIMED_OUT_CODE) return 'timed-out';
  return exitCode === 0 ? 'passed' : 'failed';
}

function exitOfResult(result: Result | undefined): LoggedExit {
  if (!result) return 'no-result';
  const { isError, content, details } = result;
  if (isError) return exitOfError(content);
  // A helper's log can leave the details out, even for a command moved to the background: that proves no pass.
  if (!details || details.interrupted === true) return 'no-result';
  if (typeof details.backgroundTaskId === 'string') return 'background';
  // Claude Code reports some non-zero exits, such as grep finding nothing, as a result with a meaning.
  // Before 2.1.352 it writes that meaning in words only.
  const meaning = details.exitMeaning ?? details.returnCodeInterpretation;
  return typeof meaning === 'string' ? 'failed' : 'passed';
}

function isHookRefusal({ isError, content }: Result): boolean {
  return isError && typeof content === 'string' && content.startsWith(HOOK_REFUSAL);
}

function commandsIn({ uses, results }: Calls, ends: ReadonlyMap<string, BackgroundEnd>): LoggedCommand[] {
  return [...uses].flatMap(([toolUseId, { startedAt, name, input }]) => {
    if (name !== 'Bash' || typeof input.command !== 'string') return [];
    const end = ends.get(toolUseId);
    const result = results.get(toolUseId);
    // The result of a background command's call only says that it started.
    const exit = end ? exitOfEnd(end) : exitOfResult(result);
    const wasRefused = result !== undefined && isHookRefusal(result);
    return [{ toolUseId, command: input.command, exit, startedAt, backgroundEndedAt: end?.at ?? null, wasRefused }];
  });
}

function skillsIn({ uses, results }: Calls): string[] {
  return [...uses].flatMap(([id, { name, input }]) =>
    name === 'Skill' && typeof input.skill === 'string' && results.get(id)?.isError === false ? [input.skill] : [],
  );
}

export function readLoggedCommands(log: { session: string; helpers: readonly string[] }): SessionLog {
  const session = linesOf(log.session, "the session's log");
  const helpers = log.helpers.flatMap((helper) => linesOf(helper, "a helper's log"));
  if (!session.length) throw new NothingLogged("the session's log has no readable line");
  // The session's lines go first: a helper's log can repeat them, and the first line for an id wins.
  const lines = [...session, ...helpers];
  return {
    commands: commandsIn(callsIn(lines), backgroundEnds(lines)),
    skills: skillsIn(callsIn(session)),
  };
}
