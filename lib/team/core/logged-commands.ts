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
  text?: unknown;
};
type Line = { type?: unknown; message?: { content?: unknown }; toolUseResult?: unknown };
type Call = { id: string; name: unknown; input: Record<string, unknown> };
type Result = { isError: boolean; text: string; details: unknown };
type Calls = { uses: Map<string, Call>; results: Map<string, Result> };

const EXIT_CODE = /^Exit code (\d+)/;
// 128 + SIGKILL and 128 + SIGTERM: a command killed part way, as a timeout kills it, neither passed nor failed.
const KILLED_CODES = new Set(['137', '143']);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// A last line still being written isn't JSON yet, so it is left out with any other line that isn't an object.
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

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(isObject)
    .map((block) => (typeof block.text === 'string' ? block.text : ''))
    .join('');
}

// The first of each wins: a helper's log can replay its parent's lines, and the session's own are read first.
function addBlock(calls: Calls, block: Block, details: unknown): void {
  const { type, id, tool_use_id: answered } = block;
  if (type === 'tool_use' && typeof id === 'string' && !calls.uses.has(id)) {
    calls.uses.set(id, { id, name: block.name, input: isObject(block.input) ? block.input : {} });
  } else if (type === 'tool_result' && typeof answered === 'string' && !calls.results.has(answered)) {
    calls.results.set(answered, { isError: block.is_error === true, text: resultText(block.content), details });
  }
}

function addLine(calls: Calls, line: Line): void {
  const content = line.message?.content;
  if ((line.type !== 'assistant' && line.type !== 'user') || !Array.isArray(content)) return;
  for (const block of content.filter(isObject)) addBlock(calls, block, line.toolUseResult);
}

function failedByItself(text: string): boolean {
  const code = EXIT_CODE.exec(text)?.[1];
  return code !== undefined && !KILLED_CODES.has(code);
}

function exitOf(result: Result | undefined): LoggedExit {
  if (!result) return 'no-result';
  const { isError, text, details } = result;
  if (isError) return failedByItself(text) ? 'failed' : 'no-result';
  if (!isObject(details)) return 'no-result';
  if (typeof details.backgroundTaskId === 'string') return 'background';
  if (details.interrupted === true) return 'no-result';
  if (typeof details.exitMeaning === 'string') return 'failed';
  // Claude Code before 2.1.352 reads a non-zero exit in words only, which doesn't say that it was one.
  return details.returnCodeInterpretation === undefined ? 'passed' : 'no-result';
}

function commandsIn({ uses, results }: Calls): LoggedCommand[] {
  return [...uses.values()].flatMap(({ id, name, input }) =>
    name === 'Bash' && typeof input.command === 'string'
      ? [{ toolUseId: id, command: input.command, exit: exitOf(results.get(id)) }]
      : [],
  );
}

function skillsIn({ uses, results }: Calls): string[] {
  return [...uses.values()].flatMap(({ id, name, input }) =>
    name === 'Skill' && typeof input.skill === 'string' && results.get(id)?.isError === false ? [input.skill] : [],
  );
}

function callsIn(logs: Line[][]): Calls {
  const calls: Calls = { uses: new Map(), results: new Map() };
  for (const line of logs.flat()) addLine(calls, line);
  return calls;
}

export function readLoggedCommands(log: {
  session: string;
  helpers: readonly string[];
}): SessionLog | { unreadable: string } {
  const session = readableLines(log.session);
  if (!session.length) return { unreadable: "the session's log has no readable line" };
  const helpers = log.helpers.map((text) => ({ text, lines: readableLines(text) }));
  if (helpers.some(({ text, lines }) => text.trim() !== '' && !lines.length)) {
    return { unreadable: "a helper agent's log has no readable line" };
  }
  return {
    commands: commandsIn(callsIn([session, ...helpers.map(({ lines }) => lines)])),
    skills: skillsIn(callsIn([session])),
  };
}
