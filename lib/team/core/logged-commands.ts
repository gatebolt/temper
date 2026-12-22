export type LoggedExit = 'passed' | 'failed' | 'background' | 'no-result';
export type LoggedCommand = { toolUseId: string; command: string; exit: LoggedExit };
export type SessionLog = { commands: LoggedCommand[]; skills: string[] };

type Block = {
  type?: unknown;
  id?: unknown;
  name?: unknown;
  input?: unknown;
  tool_use_id?: unknown;
  is_error?: unknown;
  content?: unknown;
};
type Line = { type?: unknown; message?: { content?: unknown }; toolUseResult?: unknown };
type Call = { name: unknown; input: Record<string, unknown> };
type Result = { isError: boolean; content: unknown; details: Record<string, unknown> };
type Calls = { uses: Map<string, Call>; results: Map<string, Result> };

const EXIT_CODE = /^Exit code (\d+)/;
// 128 + SIGKILL and 128 + SIGTERM: a command killed part way, as a timeout kills it, neither passed nor failed.
const KILLED_CODES = new Set(['137', '143']);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// A last line still being written isn't JSON yet, so it is left out.
function readableLines(text: string): Line[] {
  return text.split('\n').flatMap((line) => {
    try {
      const value: unknown = JSON.parse(line);
      return isObject(value) ? [value] : [];
    } catch {
      return [];
    }
  });
}

function addBlock({ uses, results }: Calls, block: Block, details: unknown): void {
  const { type, id, tool_use_id: answered } = block;
  if (type === 'tool_use' && typeof id === 'string' && !uses.has(id)) {
    uses.set(id, { name: block.name, input: isObject(block.input) ? block.input : {} });
  } else if (type === 'tool_result' && typeof answered === 'string' && !results.has(answered)) {
    results.set(answered, {
      isError: block.is_error === true,
      content: block.content,
      details: isObject(details) ? details : {},
    });
  }
}

// Only these two hold what happened: other lines, such as copies of requests, repeat it.
function callsIn(lines: Line[]): Calls {
  const calls: Calls = { uses: new Map(), results: new Map() };
  for (const { type, message, toolUseResult } of lines) {
    if ((type !== 'assistant' && type !== 'user') || !Array.isArray(message?.content)) continue;
    for (const block of message.content.filter(isObject)) addBlock(calls, block, toolUseResult);
  }
  return calls;
}

function failedByItself(content: unknown): boolean {
  const code = typeof content === 'string' ? EXIT_CODE.exec(content)?.[1] : undefined;
  return code !== undefined && !KILLED_CODES.has(code);
}

function exitOf(result: Result | undefined): LoggedExit {
  if (!result) return 'no-result';
  const { isError, content, details } = result;
  if (isError) return failedByItself(content) ? 'failed' : 'no-result';
  if (details.interrupted === true) return 'no-result';
  if (typeof details.backgroundTaskId === 'string') return 'background';
  // Claude Code reports some non-zero exits, such as grep finding nothing, as a result with a meaning.
  return typeof details.exitMeaning === 'string' ? 'failed' : 'passed';
}

function commandsIn({ uses, results }: Calls): LoggedCommand[] {
  return [...uses].flatMap(([toolUseId, { name, input }]) =>
    name === 'Bash' && typeof input.command === 'string'
      ? [{ toolUseId, command: input.command, exit: exitOf(results.get(toolUseId)) }]
      : [],
  );
}

function skillsIn({ uses, results }: Calls): string[] {
  return [...uses].flatMap(([id, { name, input }]) =>
    name === 'Skill' && typeof input.skill === 'string' && results.get(id)?.isError === false ? [input.skill] : [],
  );
}

export function readLoggedCommands(log: { session: string; helpers: readonly string[] }): SessionLog {
  const session = readableLines(log.session);
  if (!session.length) throw new Error("the session's log has no readable line");
  // The session's lines go first: a helper's log can repeat them, and the first line for an id wins.
  return {
    commands: commandsIn(callsIn([...session, ...log.helpers.flatMap(readableLines)])),
    skills: skillsIn(callsIn(session)),
  };
}
